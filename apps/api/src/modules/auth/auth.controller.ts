import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Patch,
  Post,
  Param,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';

import { ENV, type Env } from '../../config/env';
import {
  DEVICE_COOKIE,
  REFRESH_COOKIE,
  clearDeviceCookie,
  clearRefreshCookie,
  deviceCookie,
  isConsoleClient,
  assertTrustedOrigin,
  readCookie,
  refreshCookie,
} from '../../common/http/auth-cookies';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/guards/public.decorator';
import { AllowUnverifiedTenant } from '../../common/guards/unverified-tenant.decorator';
import { Roles } from '../../common/guards/roles.decorator';
import { AuthService } from './auth.service';
import {
  Set2faDto,
  ChangePasswordDto,
  ClientSocialDto,
  ConsoleLoginDto,
  ConsoleVerifyDto,
  ForgotPasswordDto,
  LoginDto,
  LogoutDto,
  OtpRequestDto,
  OtpVerifyDto,
  RefreshDto,
  RegisterTenantDto,
  RedeemMobileAccessCodeDto,
  ResetPasswordDto,
} from './dto/auth.dto';

@Controller('auth')
@AllowUnverifiedTenant()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Console responses carry the long-lived tokens in httpOnly cookies, never in
   * the JSON body. Mobile clients have no cookie jar, so they still receive
   * them in the body.
   */
  private withConsoleCookies(req: Request, res: Response, payload: unknown) {
    if (!payload || typeof payload !== 'object') return payload;
    const out: Record<string, unknown> = { ...(payload as Record<string, unknown>) };
    if (typeof out.refreshToken === 'string') {
      res.append('Set-Cookie', refreshCookie(this.env, out.refreshToken));
      if (isConsoleClient(req)) delete out.refreshToken;
    }
    if (typeof out.deviceToken === 'string') {
      res.append('Set-Cookie', deviceCookie(this.env, out.deviceToken));
      if (isConsoleClient(req)) delete out.deviceToken;
    }
    return out;
  }

  @Public() // the global JwtAuthGuard is deny-by-default; these routes predate any token
  @Post('otp/request')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  requestOtp(@Body() dto: OtpRequestDto) {
    return this.auth.requestOtp(dto);
  }

  @Public()
  @Post('otp/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  verifyOtp(@Body() dto: OtpVerifyDto) {
    return this.auth.verifyOtp(dto);
  }

  @Public()
  @Post('register/tenant')
  registerTenant(@Body() dto: RegisterTenantDto, @Req() req: Request) {
    return this.auth.registerTenant(dto, req);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.auth.login(dto, req);
  }

  /** Invited borrower signing up with Google/Apple (invite code required). */
  @Public()
  @Post('client/social')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  clientSocial(@Body() dto: ClientSocialDto, @Req() req: Request) {
    return this.auth.clientSocialLogin(dto, req);
  }

  @Public()
  @Get('console/config')
  consoleConfig() {
    return this.auth.consoleOtpFlow();
  }

  @Public()
  @Post('console/login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async consoleLogin(
    @Body() dto: ConsoleLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const device =
      (req.headers['x-device-token'] as string | undefined) ?? readCookie(req, DEVICE_COOKIE);
    const result = await this.auth.consoleLogin(dto, req, device);
    return this.withConsoleCookies(req, res, result);
  }

  @Public()
  @Post('console/verify-2fa')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async consoleVerify2fa(
    @Body() dto: ConsoleVerifyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.consoleVerify2fa(dto, req);
    return this.withConsoleCookies(req, res, result);
  }

  @Public()
  @Post('mobile/lender/login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  lenderMobileLogin(@Body() dto: ConsoleLoginDto, @Req() req: Request) {
    return this.auth.lenderMobileLogin(
      dto,
      req,
      req.headers['x-device-token'] as string | undefined,
    );
  }

  @Public()
  @Post('mobile/lender/verify-2fa')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  lenderMobileVerify2fa(@Body() dto: ConsoleVerifyDto, @Req() req: Request) {
    return this.auth.lenderMobileVerify2fa(dto, req);
  }

  @Post('mobile/lender/access-code')
  @Roles('tenant_owner')
  createLenderMobileAccessCode(@CurrentUser() user: { sub: string }) {
    return this.auth.createOwnLenderMobileAccessCode(user.sub);
  }

  @Public()
  @Post('mobile/lender/access-code/redeem')
  @HttpCode(200)
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  redeemLenderMobileAccessCode(@Body() dto: RedeemMobileAccessCodeDto, @Req() req: Request) {
    return this.auth.redeemLenderMobileAccessCode(dto, req);
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Body() dto: RefreshDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    // The refresh cookie may be SameSite=None (console and API on different
    // sites), so only the console's own origin may rotate a stored session.
    assertTrustedOrigin(req, this.env.CORS_ORIGINS);
    const token = dto.refreshToken?.trim() || readCookie(req, REFRESH_COOKIE);
    if (!token) {
      res.append('Set-Cookie', clearRefreshCookie(this.env));
      throw new UnauthorizedException('No session to refresh');
    }
    const result = await this.auth.refresh(token, req);
    return this.withConsoleCookies(req, res, result);
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(
    @Body() dto: LogoutDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertTrustedOrigin(req, this.env.CORS_ORIGINS);
    const token = dto.refreshToken?.trim() || readCookie(req, REFRESH_COOKIE);
    res.append('Set-Cookie', clearRefreshCookie(this.env));
    res.append('Set-Cookie', clearDeviceCookie(this.env));
    if (!token) return { ok: true };
    return this.auth.logout(token, req);
  }

  @Get('me')
  me(@CurrentUser() user: { sub: string }) {
    return this.auth.me(user.sub);
  }

  @Get('2fa')
  get2fa(@CurrentUser() user: { sub: string }) {
    return this.auth.get2faStatus(user.sub);
  }

  @Patch('2fa')
  @HttpCode(200)
  set2fa(@Body() dto: Set2faDto, @Req() req: Request, @CurrentUser() user: { sub: string }) {
    return this.auth.set2fa(user.sub, dto.enabled, dto.password, req);
  }

  @Get('devices')
  devices(@CurrentUser() user: { sub: string }) {
    return this.auth.devices(user.sub);
  }

  @Delete('devices/:id')
  revokeDevice(@Param('id') id: string, @Req() req: Request, @CurrentUser() user: { sub: string }) {
    return this.auth.revokeDevice(user.sub, id, req);
  }

  @Public()
  @Post('password/forgot')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.auth.forgotPassword(dto);
  }

  @Public()
  @Post('password/reset')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  resetPassword(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    return this.auth.resetPassword(dto, req);
  }

  @Post('password/change')
  changePassword(
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
    @CurrentUser() user: { sub: string },
  ) {
    return this.auth.changePassword(dto, user.sub, req);
  }
}
