import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';

import type { TokenClaims } from '../../common/crypto/token.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/guards/permissions.decorator';
import { Roles } from '../../common/guards/roles.decorator';
import { BillingService } from './billing.service';
import {
  CreatePlanDto,
  IssueInvoiceDto,
  SetSubscriptionDto,
  UpdatePlanDto,
} from './dto/billing.dto';

/**
 * Lender-facing billing: current plan, client usage and pass purchases. Buying
 * the monthly client pass runs through the payments engine (a `client_slots`
 * intent — the name predates the pass rule), so this controller only reads and
 * quotes.
 */
@Roles('tenant_owner', 'tenant_staff')
@Controller('billing')
export class TenantBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('me')
  @RequirePermissions('billing.read')
  me(@CurrentUser() u: TokenClaims) {
    return this.billing.me(u.tenantId!);
  }

  /** Price of one monthly client pass before starting a payment. */
  @Post('pass/quote')
  @RequirePermissions('billing.read')
  quote(@CurrentUser() u: TokenClaims) {
    return this.billing.quote(u.tenantId!);
  }

  /** The lender's own pass purchases, newest first. */
  @Get('pass')
  @RequirePermissions('billing.read')
  purchases(@CurrentUser() u: TokenClaims) {
    return this.billing.purchasesFor(u.tenantId!);
  }

  /** The lender's own platform invoices, newest period first. */
  @Get('invoices')
  @RequirePermissions('billing.read')
  invoices(@CurrentUser() u: TokenClaims) {
    return this.billing.listInvoices({ tenantId: u.tenantId!, limit: 24 });
  }
}

/**
 * Platform-admin control: manage plans/pricing, assign or customise a
 * lender's plan (promotions), suspend, and read the billing overview.
 */
@Roles('platform_admin')
@Controller('admin/billing')
export class AdminBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('overview')
  overview() {
    return this.billing.overview();
  }

  @Get('plans')
  listPlans() {
    return this.billing.listPlans();
  }

  @Post('plans')
  createPlan(@CurrentUser() u: TokenClaims, @Body() dto: CreatePlanDto) {
    return this.billing.createPlan(u.sub, dto);
  }

  @Patch('plans/:id')
  updatePlan(@CurrentUser() u: TokenClaims, @Param('id') id: string, @Body() dto: UpdatePlanDto) {
    return this.billing.updatePlan(u.sub, id, dto);
  }

  @Get('subscriptions')
  subscriptions(@Query('q') q?: string) {
    return this.billing.listSubscriptions(q);
  }

  /** Monthly platform bills, newest period first. */
  @Get('invoices')
  @RequirePermissions('revenue.read')
  invoices(
    @Query('status') status?: string,
    @Query('tenantId') tenantId?: string,
    @Query('limit') limit?: string,
  ) {
    const take = limit ? Number.parseInt(limit, 10) : 100;
    return this.billing.listInvoices({
      status: status?.trim() || undefined,
      tenantId: tenantId?.trim() || undefined,
      limit: Number.isFinite(take) ? take : 100,
    });
  }

  /** Issue one lender's monthly invoice by hand (backfill / corrected period). */
  @Post('invoices')
  @RequirePermissions('revenue.manage')
  issueInvoice(@CurrentUser() u: TokenClaims, @Body() dto: IssueInvoiceDto) {
    return this.billing.issueInvoice(u.sub, dto);
  }

  @Post('invoices/:id/void')
  @RequirePermissions('revenue.manage')
  voidInvoice(@CurrentUser() u: TokenClaims, @Param('id') id: string, @Body('note') note?: string) {
    return this.billing.voidInvoice(u.sub, id, note);
  }

  @Post('invoices/:id/mark-paid')
  @RequirePermissions('revenue.manage')
  markPaid(@CurrentUser() u: TokenClaims, @Param('id') id: string, @Body('note') note?: string) {
    return this.billing.markInvoicePaid(u.sub, id, note);
  }

  @Patch('subscriptions/:tenantId')
  setSubscription(
    @CurrentUser() u: TokenClaims,
    @Param('tenantId') tenantId: string,
    @Body() dto: SetSubscriptionDto,
  ) {
    return this.billing.setSubscription(u.sub, tenantId, dto);
  }
}
