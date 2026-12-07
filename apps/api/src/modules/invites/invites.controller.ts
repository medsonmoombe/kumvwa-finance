import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/guards/public.decorator';
import { RequirePermissions } from '../../common/guards/permissions.decorator';
import { Roles } from '../../common/guards/roles.decorator';
import type { TokenClaims } from '../../common/crypto/token.service';
import { AcceptInviteDto, CompleteInviteDto, CreateInviteDto } from './dto/invites.dto';
import { InvitesService } from './invites.service';

@Controller('invites')
export class InvitesController {
  constructor(private readonly invites: InvitesService) {}

  @Roles('tenant_owner', 'tenant_staff')
  @RequirePermissions('clients.invite')
  @Post()
  create(@CurrentUser() u: TokenClaims, @Body() dto: CreateInviteDto) {
    return this.invites.create(u.tenantId!, u.sub, dto);
  }

  @Roles('tenant_owner', 'tenant_staff')
  @RequirePermissions('clients.read')
  @Get()
  list(@CurrentUser() u: TokenClaims, @Query('status') status?: string) {
    return this.invites.listForTenant(u.tenantId!, status);
  }

  @Roles('tenant_owner', 'tenant_staff')
  @RequirePermissions('clients.invite')
  @Post(':id/resend')
  resend(@CurrentUser() u: TokenClaims, @Param('id') id: string) {
    return this.invites.resend(u.tenantId!, u.sub, id);
  }

  /**
   * A signed-in borrower's pending invites from lenders they are not linked
   * to. Declared before the public `:code` lookup so `me` is never a code.
   */
  @Roles('client')
  @Get('me/pending')
  pendingForClient(@CurrentUser() u: TokenClaims) {
    return this.invites.listForClient(u.clientId!);
  }

  /**
   * Accept an invite while signed in: the session proves who they are, so no
   * second password is needed (the public complete route still requires one).
   */
  @Roles('client')
  @Post('me/accept')
  acceptForClient(
    @CurrentUser() u: TokenClaims,
    @Body() dto: AcceptInviteDto,
    @Req() req: Request,
  ) {
    return this.invites.acceptForClient(u.clientId!, u.sub, dto.code, req);
  }

  /** The invited client has no account yet — this route must be open. */
  @Public()
  @Get(':code')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  lookup(@Param('code') code: string) {
    return this.invites.lookup(code);
  }

  @Public()
  @Post(':code/complete')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  complete(@Param('code') code: string, @Body() dto: CompleteInviteDto, @Req() req: Request) {
    return this.invites.complete(code, dto, req);
  }
}
