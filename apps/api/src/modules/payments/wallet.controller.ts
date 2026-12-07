import { Body, Controller, Get, Headers, Post, Query } from '@nestjs/common';

import type { TokenClaims } from '../../common/crypto/token.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/guards/permissions.decorator';
import { Roles } from '../../common/guards/roles.decorator';
import { WalletAmountDto } from './dto/wallet.dto';
import { PaymentsService } from './payments.service';
import { WalletService } from './wallet.service';

/**
 * The lender's own wallet. Every route derives the tenant from the token,
 * there is no tenant id in any request, so one lender cannot read or spend
 * another's money.
 */
@Roles('tenant_owner', 'tenant_staff')
@Controller('wallet')
export class WalletController {
  constructor(
    private readonly wallet: WalletService,
    private readonly payments: PaymentsService,
  ) {}

  @Get()
  summary(@CurrentUser() u: TokenClaims) {
    return this.wallet.summary(u);
  }

  @Get('entries')
  entries(@CurrentUser() u: TokenClaims, @Query('limit') limit?: string) {
    const take = limit ? Number.parseInt(limit, 10) : 50;
    return this.wallet.entries(u.tenantId ?? '', Number.isFinite(take) ? take : 50);
  }

  /**
   * Fund the wallet. The mobile-money prompt goes to the signed-in user's own
   * registered number, a body `phone` can never name a different payer.
   */
  @Post('topups')
  @RequirePermissions('payments.charge')
  topUp(
    @CurrentUser() u: TokenClaims,
    @Body() dto: WalletAmountDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.payments.createIntent(
      u,
      { purpose: 'wallet_topup', amount: dto.amount },
      idempotencyKey,
    );
  }

  /**
   * Withdraw to the owner's verified number. Owner-only, and the body carries
   * no destination at all.
   */
  @Post('withdrawals')
  @RequirePermissions('payments.disburse')
  withdraw(
    @CurrentUser() u: TokenClaims,
    @Body() dto: WalletAmountDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.payments.withdraw(u, dto.amount, idempotencyKey);
  }
}
