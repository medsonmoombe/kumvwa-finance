import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Post,
  Query,
} from '@nestjs/common';

import type { TokenClaims } from '../../common/crypto/token.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/guards/roles.decorator';
import { RequirePermissions } from '../../common/guards/permissions.decorator';
import { RecordRepaymentDto, RolloverDto } from './dto/loans.dto';
import { LoansService } from './loans.service';

/**
 * Lender portfolio view + the two money-mutating routes.
 *
 * SECURITY (v1): a borrower may NEVER post a repayment or an extension. Those
 * routes record money as received, so a self-service caller could clear a debt
 * without paying anything — the old `LoanPaymentsController` granted exactly
 * that by putting `client` in the role list and the permissions guard waved the
 * money permissions through for it. They are lender-only now; a borrower pays
 * by raising a PaymentIntent (`POST /payments/intents`), which settles the loan
 * only after the provider confirms the charge.
 *
 * The client-facing read (repayment history) stays here with a method-level
 * role override, because Nest's `getAllAndOverride(handler, class)` lets a
 * handler narrow the controller's default.
 */
@Roles('tenant_owner', 'tenant_staff')
@RequirePermissions('loans.read')
@Controller('loans')
export class LoansController {
  constructor(private readonly loans: LoansService) {}

  @Get()
  list(@CurrentUser() u: TokenClaims, @Query('status') status?: string, @Query('q') q?: string) {
    return this.loans.listForTenant(u.tenantId!, status, q);
  }

  @Get(':id')
  detail(@CurrentUser() u: TokenClaims, @Param('id') id: string) {
    return this.loans.getForTenant(u.tenantId!, id);
  }

  /** Read-only: the borrower app shows its own receipts from this route. */
  @Get(':id/repayments')
  @Roles('tenant_owner', 'tenant_staff', 'client')
  // An empty permission set overrides the controller's `loans.read`: a
  // borrower may read their own receipts without holding a lender permission.
  @RequirePermissions()
  history(@CurrentUser() u: TokenClaims, @Param('id') id: string) {
    return this.loans.repaymentsForTenant(scopeOf(u), id);
  }

  /** Lender records money it actually received (cash / bank / MoMo alert). */
  @Post(':id/repayments')
  @RequirePermissions('loans.repayment')
  record(
    @CurrentUser() u: TokenClaims,
    @Param('id') id: string,
    @Body() dto: RecordRepaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    if (u.role === 'client') {
      // Defence in depth: the role check above already refuses this, but the
      // money path must never depend on a decorator alone.
      throw new ForbiddenException(
        'Borrowers pay through a payment request, not by recording a repayment',
      );
    }
    return this.loans.recordRepayment(scopeOf(u), u.sub, id, dto, idempotencyKey);
  }

  /**
   * "Pay interest & extend" on a customer's behalf. A borrower's own extension
   * goes through `POST /payments/intents` with purpose `loan_rollover`, so the
   * fee is actually collected before the due dates move.
   */
  @Post(':id/rollover')
  @RequirePermissions('loans.rollover')
  rollover(
    @CurrentUser() u: TokenClaims,
    @Param('id') id: string,
    @Body() dto: RolloverDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    if (u.role === 'client') {
      throw new ForbiddenException(
        'Borrowers extend a loan by paying the extension fee, not by recording it',
      );
    }
    return this.loans.rollover(u.sub, id, scopeOf(u), dto, idempotencyKey);
  }
}

/** Object-level scope of the caller: borrowers own loans, lenders book them. */
function scopeOf(u: TokenClaims): { tenantId?: string; clientId?: string } {
  return u.role === 'client'
    ? { clientId: u.clientId ?? undefined }
    : { tenantId: u.tenantId ?? undefined };
}
