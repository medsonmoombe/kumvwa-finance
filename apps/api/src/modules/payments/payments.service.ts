import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { LedgerAccount, PaymentIntent, Prisma } from '@prisma/client';
import {
  isWalletPurpose,
  kwachaToMinor,
  minorToKwacha,
  minorToKwachaString,
  railFeeMinor,
  type PaymentProvider,
  type RailFeeTable,
} from '@kumvwa/core';

import { ENV, type Env } from '../../config/env';
import type { TokenClaims } from '../../common/crypto/token.service';
import { normalizeZmPhone } from '../../common/utils/phone.util';
import { PrismaService } from '../../infra/prisma.module';
import { AuditService } from '../audit/audit.service';
import { AuditTrailService } from '../audit-trail/audit-trail.service';
import { BillingService } from '../billing/billing.service';
import { LoansService } from '../loans/loans.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { CreateIntentDto, DisburseDto } from './dto/payments.dto';
import { LedgerService, type LedgerEntry } from './ledger.service';
import { WalletService } from './wallet.service';
import { LipilaProvider } from './providers/lipila.provider';
import type { ProviderResult, WebhookVerdict } from './providers/provider.interface';
import { PaymentProviderRegistry } from './providers/provider.registry';

/** Object-level scope of a caller: borrowers own payments, lenders book them. */
export type PaymentScope = { tenantId?: string; clientId?: string };

/**
 * How many times a charge may be re-asked of the provider before it is left
 * alone. A charge that never resolves is a reconciliation case for a human, not
 * something to poll every 30s forever — and it is never force-failed.
 */
export const MAX_RECONCILE_ATTEMPTS = 10;

/**
 * The unified money engine. Every movement on the platform — loan
 * repayments, loan disbursements, client-slot purchases — is a PaymentIntent
 * driven through a provider adapter, settled idempotently, and posted to the
 * ledger. The API is the single source of truth: amounts are validated here
 * (never trusted from the client), transitions are guarded by the shared
 * state machine, and effects are applied exactly once via a status claim.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly trail: AuditTrailService,
    private readonly notify: NotificationsService,
    private readonly billing: BillingService,
    private readonly loans: LoansService,
    private readonly ledger: LedgerService,
    private readonly registry: PaymentProviderRegistry,
    private readonly wallet: WalletService,
    private readonly lipila: LipilaProvider,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ─────────────── helpers ───────────────

  private scopeOf(u: TokenClaims): PaymentScope {
    return u.role === 'client'
      ? { clientId: u.clientId ?? undefined }
      : { tenantId: u.tenantId ?? undefined };
  }

  private inScope(i: PaymentIntent, s: PaymentScope): boolean {
    if (s.clientId !== undefined) return i.clientId === s.clientId;
    if (s.tenantId !== undefined) return i.tenantId === s.tenantId;
    return false;
  }

  /**
   * Cash a lender must have on hand to release a loan of this size: the payout
   * plus the rail's fee, since Kumvwa absorbs neither.
   */
  fundingRequirementMinor(amountMinor: bigint): bigint {
    const fee =
      this.env.PAYMENTS_DRIVER === 'live'
        ? railFeeMinor(amountMinor, this.railFees().disbursement)
        : 0n;
    return amountMinor + fee;
  }

  /**
   * Whether a lender can afford to release this loan. Callers must NOT say why
   * when this is false, see LoanRequestsService.
   */
  async canFundLoan(tenantId: string, amountMinor: bigint): Promise<boolean> {
    return this.wallet.canFund(tenantId, this.fundingRequirementMinor(amountMinor));
  }

  /** The configured rail tariff, per direction. Never hard-coded at a call site. */
  private railFees(): RailFeeTable {
    return {
      collection: {
        bps: this.env.LIPILA_FEE_COLLECTION_BPS,
        fixedMinor: BigInt(this.env.LIPILA_FEE_COLLECTION_FIXED_MINOR),
      },
      disbursement: {
        bps: this.env.LIPILA_FEE_DISBURSEMENT_BPS,
        fixedMinor: BigInt(this.env.LIPILA_FEE_DISBURSEMENT_FIXED_MINOR),
      },
    };
  }

  private maskPhone(phone: string | null): string | null {
    if (!phone) return null;
    const digits = phone.replace(/\D/g, '');
    return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : phone;
  }

  /** Human reference `PAY-YYYY-NNNNN`, collision-safe under retry. */
  private async nextReference(): Promise<string> {
    const year = new Date().getFullYear();
    for (let i = 0; i < 6; i++) {
      const count = await this.prisma.paymentIntent.count({
        where: { reference: { startsWith: `PAY-${year}-` } },
      });
      const candidate = `PAY-${year}-${String(count + 1 + i).padStart(5, '0')}`;
      const clash = await this.prisma.paymentIntent.findUnique({
        where: { reference: candidate },
        select: { id: true },
      });
      if (!clash) return candidate;
    }
    return `PAY-${year}-${Date.now().toString().slice(-6)}`;
  }

  /**
   * The one number money may move to or from for this account, normalised.
   *
   * Deliberately reads only the account row: a request body can never name a
   * different wallet. Without that lock a stolen session could push a prompt to
   * the attacker's number (and spend the victim's PIN), or send a disbursement
   * to a stranger. An unparseable stored number is an error rather than a
   * fallback, because guessing at a wallet is guessing where money goes.
   */
  private registeredMobile(raw: string | null | undefined, who: string): string {
    const phone = raw ? normalizeZmPhone(raw) : null;
    if (!phone) {
      throw new BadRequestException(
        `Add a valid Zambian mobile number to ${who} before paying or receiving money.`,
      );
    }
    return phone;
  }

  /** The signed-in user's own registered number (their account, not a client's). */
  private async actorPhone(userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { phone: true },
    });
    return user?.phone ?? null;
  }

  /**
   * Resolve the rail + method. The phone is always the registered one; a number
   * in the body is only tolerated when it IS that number.
   */
  private resolveRail(
    dto: { provider?: PaymentProvider; method?: string; phone?: string },
    registered: string | null | undefined,
  ): { provider: PaymentProvider; method: 'mobile_money' | 'card'; phone: string } {
    const phone = this.registeredMobile(registered, 'your account');
    if (dto.phone && normalizeZmPhone(dto.phone) !== phone) {
      throw new BadRequestException(
        'Money can only move to or from the mobile number registered on this account. Remove the phone number from this request, or update the registered number first.',
      );
    }
    const provider = this.registry.resolve(
      dto.provider ?? (dto.method === 'card' ? 'card_psp' : undefined),
      phone,
    );
    const method = provider === 'card_psp' ? 'card' : 'mobile_money';
    return { provider, method, phone };
  }

  private toJson(i: PaymentIntent) {
    return {
      id: i.id,
      reference: i.reference,
      purpose: i.purpose,
      status: i.status,
      amountMinor: i.amountMinor.toString(),
      amount: minorToKwachaString(i.amountMinor),
      // The rail's fee, passed through at cost, and what actually lands. Shown
      // to the lender and the borrower rather than discovered after the fact.
      feeMinor: i.feeMinor.toString(),
      fee: minorToKwachaString(i.feeMinor),
      netMinor: (i.amountMinor - i.feeMinor).toString(),
      net: minorToKwachaString(i.amountMinor - i.feeMinor),
      currency: i.currency,
      method: i.method,
      provider: i.provider,
      payerPhone: this.maskPhone(i.payerPhone),
      loanId: i.loanId,
      clientId: i.clientId,
      tenantId: i.tenantId,
      providerRef: i.providerRef,
      // Never a provider's own wording: it leaks the partner, and phrases like
      // "the number is not correct" mean nothing to a borrower. The raw string
      // stays in the row and the audit trail for us.
      failureReason: this.publicFailureReason(i.failureReason),
      metadata: i.metadata,
      expiresAt: i.expiresAt,
      createdAt: i.createdAt,
      updatedAt: i.updatedAt,
    };
  }

  // ─────────────── reads ───────────────

  async getIntentFor(u: TokenClaims, id: string) {
    const intent = await this.prisma.paymentIntent.findUnique({ where: { id } });
    if (!intent || !this.inScope(intent, this.scopeOf(u))) {
      throw new NotFoundException('Payment not found');
    }
    if (intent.status === 'requires_action' || intent.status === 'processing') {
      const synced = await this.syncIntent(intent.id);
      if (synced) return this.toJson(synced);
    }
    return this.toJson(intent);
  }

  async list(u: TokenClaims, filters: { purpose?: string; status?: string; limit?: number }) {
    const s = this.scopeOf(u);
    const take = Math.min(Math.max(filters.limit ?? 50, 1), 200);
    const rows = await this.prisma.paymentIntent.findMany({
      where: {
        ...(s.clientId ? { clientId: s.clientId } : {}),
        ...(s.tenantId ? { tenantId: s.tenantId } : {}),
        ...(filters.purpose ? { purpose: filters.purpose as never } : {}),
        ...(filters.status ? { status: filters.status as never } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return { items: rows.map((r) => this.toJson(r)) };
  }

  async cancel(u: TokenClaims, id: string) {
    const intent = await this.prisma.paymentIntent.findUnique({ where: { id } });
    if (!intent || !this.inScope(intent, this.scopeOf(u))) {
      throw new NotFoundException('Payment not found');
    }
    // Only a charge the payer has not approved yet can be cancelled. A
    // `processing` charge may already be sitting on the provider's side, so
    // marking it cancelled here would let the money land while the ledger says
    // it never will. It is left to settle or to the reconciler.
    if (intent.status !== 'requires_action') {
      throw new BadRequestException(
        'This payment can no longer be cancelled. It is already with your provider and will settle or expire on its own',
      );
    }
    const claimed = await this.prisma.paymentIntent.updateMany({
      where: { id, status: 'requires_action' },
      data: { status: 'cancelled' },
    });
    if (claimed.count === 0) {
      throw new BadRequestException('This payment can no longer be cancelled');
    }
    const updated = await this.prisma.paymentIntent.findUniqueOrThrow({
      where: { id },
    });
    await this.audit.record({
      actorId: u.sub,
      action: 'payment.cancel',
      entity: 'PaymentIntent',
      entityId: id,
      tenantId: intent.tenantId ?? undefined,
      diff: { reference: intent.reference },
    });
    return this.toJson(updated);
  }

  // ─────────────── create a charge ───────────────

  /**
   * Creates (or replays) a payment intent and starts the charge. The amount is
   * validated here — for `client_slots` it is COMPUTED from the plan, never
   * taken from the body, so a client cannot buy slots for less than K100 each.
   */
  async createIntent(u: TokenClaims, dto: CreateIntentDto, idempotencyKey?: string) {
    const key = idempotencyKey?.trim() || randomUUID();
    const replay = await this.prisma.paymentIntent.findUnique({
      where: { idempotencyKey: key },
    });
    if (replay) {
      if (!this.inScope(replay, this.scopeOf(u))) {
        throw new ConflictException('Idempotency key reused for another payment');
      }
      return this.toJson(replay);
    }

    let tenantId: string | null = null;
    let clientId: string | null = null;
    let loanId: string | null = null;
    let fallbackPhone: string | null = null;
    let metadata: Record<string, unknown> = { ...(dto.metadata ?? {}) };
    let amountMinor: bigint;
    /// Rail fee for this movement (0 unless the rail charges one).
    let feeMinor = 0n;
    /// The lender wallet this intent credits (top-up) or debits (payout leg).
    let walletId: string | null = null;

    if (dto.purpose === 'client_slots') {
      // The intent name is historical: one `client_slots` intent buys ONE
      // monthly client pass (unlimited clients for a month), never N slots.
      if (!u.tenantId) {
        throw new BadRequestException('Only a lender can buy the client pass');
      }
      tenantId = u.tenantId;
      // Server-authoritative price — the body's amount is ignored.
      const q = await this.billing.quote(u.tenantId);
      amountMinor = BigInt(q.priceMinor);
      metadata = { ...metadata, pass: true, priceMinor: q.priceMinor };
      // The lender pays from the number on their own account.
      fallbackPhone = this.registeredMobile(await this.actorPhone(u.sub), 'your account');
    } else if (dto.purpose === 'loan_repayment') {
      if (!dto.loanId) throw new BadRequestException('loanId is required');
      const loan = await this.prisma.loan.findUnique({
        where: { id: dto.loanId },
        include: { client: { select: { phone: true } } },
      });
      // Deny-list: a client may only pay their OWN loan; a lender its book only.
      if (
        !loan ||
        (u.role === 'client' && loan.clientId !== u.clientId) ||
        (u.role !== 'client' && loan.tenantId !== u.tenantId)
      ) {
        throw new NotFoundException('Loan not found');
      }
      loanId = loan.id;
      clientId = loan.clientId;
      tenantId = loan.tenantId;
      // A borrower pays from their own registered number; a lender paying on
      // that loan pays from THEIR number, never the borrower's.
      fallbackPhone = this.registeredMobile(
        u.role === 'client' ? loan.client.phone : await this.actorPhone(u.sub),
        'your account',
      );
      if (dto.amount === undefined) {
        throw new BadRequestException('amount is required');
      }
      if (!loan.disbursedAt) {
        throw new BadRequestException(
          'This loan has not been released yet: there is nothing to repay.',
        );
      }
      amountMinor = kwachaToMinor(dto.amount);
      if (amountMinor <= 0n) {
        throw new BadRequestException('Amount must be greater than zero');
      }
    } else if (dto.purpose === 'loan_rollover') {
      // "Pay interest & extend": the fee is priced by the loans service from
      // the loan's own schedule. The body never supplies an amount, so a
      // borrower cannot buy an extension at a price they chose.
      if (!dto.loanId) throw new BadRequestException('loanId is required');
      const quote = await this.loans.quoteRollover(dto.loanId, this.scopeOf(u));
      const loan = await this.prisma.loan.findUnique({
        where: { id: quote.loanId },
        include: { client: { select: { phone: true } } },
      });
      if (!loan) throw new NotFoundException('Loan not found');
      loanId = loan.id;
      clientId = loan.clientId;
      tenantId = loan.tenantId;
      fallbackPhone = this.registeredMobile(
        u.role === 'client' ? loan.client.phone : await this.actorPhone(u.sub),
        'your account',
      );
      amountMinor = quote.feeMinor;
      metadata = {
        ...metadata,
        extensionFeeMinor: quote.feeMinor.toString(),
      };
    } else if (dto.purpose === 'invoice') {
      // Paying a platform invoice. The amount is the invoice's own total — the
      // body cannot name a price, and the invoice must belong to the caller's
      // lender and still be open.
      if (u.role !== 'tenant_owner' && u.role !== 'tenant_staff') {
        throw new ForbiddenException('Only a lender can pay a platform invoice');
      }
      if (!u.tenantId) {
        throw new BadRequestException('No business on this account');
      }
      const rawInvoiceId = (dto.metadata ?? {})['invoiceId'];
      const invoiceId = typeof rawInvoiceId === 'string' ? rawInvoiceId.trim() : '';
      if (!invoiceId) throw new BadRequestException('metadata.invoiceId is required');
      const invoice = await this.prisma.subscriptionInvoice.findUnique({
        where: { id: invoiceId },
      });
      if (!invoice || invoice.tenantId !== u.tenantId) {
        throw new NotFoundException('Invoice not found');
      }
      if (invoice.status === 'paid') throw new ConflictException('Invoice already paid');
      if (invoice.status === 'void') throw new BadRequestException('Invoice was voided');
      if (invoice.totalMinor <= 0n) throw new BadRequestException('Nothing to pay on this invoice');
      tenantId = invoice.tenantId;
      amountMinor = invoice.totalMinor;
      metadata = { ...metadata, invoiceId: invoice.id, invoiceNumber: invoice.number };
      fallbackPhone = this.registeredMobile(await this.actorPhone(u.sub), 'your account');
    } else if (dto.purpose === 'wallet_topup') {
      // A lender funding their own book. The push goes to the number on THEIR
      // account, so the money is provably theirs and every deposit traces to a
      // real person.
      if (u.role !== 'tenant_owner' && u.role !== 'tenant_staff') {
        throw new ForbiddenException('Only a lender can fund a wallet');
      }
      if (!u.tenantId) {
        throw new BadRequestException('No business on this account');
      }
      if (dto.amount === undefined) {
        throw new BadRequestException('amount is required');
      }
      tenantId = u.tenantId;
      amountMinor = kwachaToMinor(dto.amount);
      if (amountMinor < this.wallet.topUpMin()) {
        throw new BadRequestException(
          `Minimum top-up is K${minorToKwachaString(this.wallet.topUpMin())}`,
        );
      }
      if (amountMinor > this.wallet.topUpMax()) {
        throw new BadRequestException(
          `Maximum top-up is K${minorToKwachaString(this.wallet.topUpMax())}`,
        );
      }
      const movedToday = await this.wallet.movedTodayMinor(u.tenantId, 'wallet_topup');
      if (movedToday + amountMinor > this.wallet.topUpDaily()) {
        throw new BadRequestException(
          `Daily top-up limit is K${minorToKwachaString(this.wallet.topUpDaily())}`,
        );
      }
      const w = await this.wallet.ensure(u.tenantId);
      walletId = w.id;
      metadata = { ...metadata, walletId: w.id, kind: 'wallet_topup' };
      fallbackPhone = this.registeredMobile(await this.actorPhone(u.sub), 'your account');
    } else if (dto.purpose === 'wallet_withdrawal') {
      throw new BadRequestException('Use POST wallet withdrawals to withdraw from a wallet');
    } else if (dto.purpose === 'loan_disbursement') {
      throw new BadRequestException('Use POST payments disbursements for disbursements');
    } else {
      throw new BadRequestException('Unsupported payment purpose');
    }

    const { provider, method, phone } = this.resolveRail(dto, fallbackPhone);

    // The rail's own fee, passed through AT COST — Kumvwa takes no margin. Only
    // an aggregator rail charges one; the sandbox must not, or every dev
    // top-up would look short against the amount that was pushed.
    if (provider === 'lipila' && isWalletPurpose(dto.purpose)) {
      feeMinor = railFeeMinor(amountMinor, this.railFees().collection);
      if (amountMinor - feeMinor <= 0n) {
        throw new BadRequestException('This amount is too small to cover the rail fee');
      }
      metadata = { ...metadata, feeMinor: feeMinor.toString() };
    }

    const intent = await this.prisma.paymentIntent.create({
      data: {
        reference: await this.nextReference(),
        purpose: dto.purpose,
        tenantId,
        payerUserId: u.sub,
        clientId,
        loanId,
        amountMinor,
        feeMinor,
        walletId,
        currency: 'ZMW',
        method,
        provider,
        payerPhone: phone,
        status: 'requires_action',
        idempotencyKey: key,
        metadata: metadata as Prisma.InputJsonObject,
        expiresAt: new Date(Date.now() + this.env.PAYMENTS_INTENT_TTL_MIN * 60_000),
      },
    });

    const adapter = this.registry.get(provider);
    try {
      const result = await adapter.initiateCharge({
        intentId: intent.id,
        reference: intent.reference,
        amountMinor,
        currency: 'ZMW',
        phone,
        metadata,
      });
      await this.applyProviderResult(intent.id, result, u.sub);
    } catch (e) {
      const fresh = await this.prisma.paymentIntent.findUniqueOrThrow({
        where: { id: intent.id },
      });
      await this.fail(fresh, e instanceof Error ? e.message : 'Could not start the payment', u.sub);
    }

    return this.getIntentFor(u, intent.id);
  }

  // ─────────────── disbursement ───────────────

  /** Lender disburses an approved loan to the borrower's number. */
  async disburse(u: TokenClaims, dto: DisburseDto, idempotencyKey?: string) {
    if (!u.tenantId) throw new BadRequestException('Lender account required');
    const loan = await this.prisma.loan.findUnique({
      where: { id: dto.loanId },
      include: { client: { select: { id: true, phone: true } } },
    });
    if (!loan || loan.tenantId !== u.tenantId) {
      throw new NotFoundException('Loan not found');
    }
    if (loan.disbursedAt) {
      throw new BadRequestException('This loan has already been disbursed');
    }
    if (loan.status !== 'active') {
      throw new BadRequestException('Only an approved, active loan can be disbursed');
    }
    // One live payout per loan. The unique `activeKey` below is the hard
    // guarantee against two concurrent clicks paying the borrower twice; this
    // check turns the common case into a clear message.
    const livePayout = await this.prisma.payout.findFirst({
      where: {
        loanId: loan.id,
        status: { in: ['requires_action', 'processing', 'succeeded'] },
      },
      select: { id: true },
    });
    if (livePayout) {
      throw new ConflictException('A payout for this loan is already in progress or completed');
    }

    const amountMinor = loan.disbursementMinor > 0n ? loan.disbursementMinor : loan.principal;
    // Fund-before-release. A payout comes out of the LENDER's wallet, never the
    // platform's float: without this one lender's approval could spend another
    // lender's money, and an empty book could still pay borrowers.
    const wallet = await this.wallet.ensure(u.tenantId);
    // The borrower is paid at the number registered to them, never one the
    // lender typed: a typo there sends money to a stranger, and a payout cannot
    // be recalled. The lender's own number is never a valid payout destination.
    const resolved = this.resolveRail(dto, loan.client.phone);
    // Disbursements are payouts over the mobile rails (card payout later).
    const provider: PaymentProvider =
      resolved.provider === 'card_psp'
        ? this.registry.resolve(undefined, resolved.phone)
        : resolved.provider;
    const phone = resolved.phone;
    const feeMinor =
      provider === 'lipila' ? railFeeMinor(amountMinor, this.railFees().disbursement) : 0n;

    const key = idempotencyKey?.trim() || randomUUID();
    const replay = await this.prisma.paymentIntent.findUnique({
      where: { idempotencyKey: key },
    });
    if (replay) return this.toJson(replay);

    const intent = await this.prisma.paymentIntent.create({
      data: {
        reference: await this.nextReference(),
        purpose: 'loan_disbursement',
        tenantId: u.tenantId,
        payerUserId: u.sub,
        clientId: loan.clientId,
        loanId: loan.id,
        amountMinor,
        feeMinor,
        walletId: wallet.id,
        currency: 'ZMW',
        method: 'mobile_money',
        provider,
        payerPhone: phone,
        status: 'requires_action',
        idempotencyKey: key,
        metadata: (dto.metadata ?? {}) as Prisma.InputJsonObject,
        expiresAt: new Date(Date.now() + this.env.PAYMENTS_INTENT_TTL_MIN * 60_000),
      },
    });

    try {
      await this.prisma.payout.create({
        data: {
          intentId: intent.id,
          // Unique while the payout is live, cleared on failure so a retry can
          // create a fresh one. Multiple NULLs are allowed by Postgres.
          activeKey: loan.id,
          tenantId: u.tenantId,
          clientId: loan.clientId,
          loanId: loan.id,
          walletId: wallet.id,
          kind: 'loan_disbursement',
          amountMinor,
          feeMinor,
          provider,
          phone: phone ?? '',
          status: 'requires_action',
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException('A payout for this loan is already in progress or completed');
      }
      throw error;
    }

    // Reserve the money BEFORE the rail is called. The hold is what makes
    // "funded" true at the instant of payout: two concurrent approvals cannot
    // both pass a balance check that is only taken once.
    const tenantId = u.tenantId;
    try {
      await this.prisma.$transaction(async (tx) => {
        const locked = await this.wallet.lock(tx, tenantId);
        await this.wallet.hold(tx, {
          walletId: locked.id,
          amountMinor: amountMinor + feeMinor,
          reason: 'loan_disbursement',
          intentId: intent.id,
        });
      });
    } catch (error) {
      // Never leave a payout guard held by a payment that will not be sent.
      await this.prisma.payout.updateMany({
        where: { intentId: intent.id },
        data: { status: 'failed', activeKey: null },
      });
      await this.prisma.paymentIntent.updateMany({
        where: { id: intent.id, status: 'requires_action' },
        data: {
          status: 'cancelled',
          failureReason: 'Wallet could not fund this disbursement',
        },
      });
      throw error;
    }

    try {
      const result = await this.registry.get(provider).initiatePayout({
        intentId: intent.id,
        reference: intent.reference,
        amountMinor,
        currency: 'ZMW',
        phone: phone ?? '',
        metadata: dto.metadata,
      });
      await this.prisma.payout.updateMany({
        where: { intentId: intent.id },
        data: {
          providerRef: result.providerRef ?? undefined,
          status: result.status === 'succeeded' ? 'succeeded' : 'processing',
        },
      });
      await this.applyProviderResult(intent.id, result, u.sub);
    } catch (e) {
      const fresh = await this.prisma.paymentIntent.findUniqueOrThrow({
        where: { id: intent.id },
      });
      await this.fail(fresh, e instanceof Error ? e.message : 'Disbursement failed', u.sub);
    }

    return this.getIntentFor(u, intent.id);
  }

  // ─────────────── wallet withdrawal ───────────────

  /**
   * A lender withdrawing their own wallet funds.
   *
   * The destination is resolved from the owner's account row and the request
   * carries no phone at all, so a hijacked console session cannot redirect a
   * payout to itself. Funds are reserved inside the same transaction that
   * creates the payout: either the money is provably held, or nothing exists.
   */
  async withdraw(u: TokenClaims, amount: number, idempotencyKey?: string) {
    if (u.role !== 'tenant_owner') {
      throw new ForbiddenException('Only the business owner can withdraw from the wallet');
    }
    if (!u.tenantId) throw new BadRequestException('No business on this account');
    const tenantId = u.tenantId;

    const amountMinor = kwachaToMinor(amount);
    if (amountMinor < this.wallet.withdrawMin() || amountMinor > this.wallet.withdrawMax()) {
      throw new BadRequestException(
        `Withdrawals must be between K${minorToKwachaString(this.wallet.withdrawMin())} and K${minorToKwachaString(this.wallet.withdrawMax())}`,
      );
    }
    const movedToday = await this.wallet.movedTodayMinor(tenantId, 'wallet_withdrawal');
    if (movedToday + amountMinor > this.wallet.withdrawDaily()) {
      throw new BadRequestException(
        `Daily withdrawal limit is K${minorToKwachaString(this.wallet.withdrawDaily())}`,
      );
    }

    const phone = await this.wallet.settlementNumber(tenantId);
    const provider = this.registry.resolve(undefined, phone);
    const feeMinor =
      provider === 'lipila' ? railFeeMinor(amountMinor, this.railFees().disbursement) : 0n;

    // Nothing to withdraw is refused here, before any row is written. The
    // check is against AVAILABLE (balance less payouts already in flight), so a
    // request cannot reserve money that is already committed elsewhere.
    const availableMinor = await this.wallet.availableMinor(tenantId);
    if (availableMinor <= 0n) {
      throw new BadRequestException('There is no available balance to withdraw.');
    }
    if (amountMinor + feeMinor > availableMinor) {
      throw new BadRequestException(
        `You do not have enough available balance to withdraw K${minorToKwachaString(amountMinor)}. Available: K${minorToKwachaString(availableMinor)}.`,
      );
    }

    const key = idempotencyKey?.trim() || randomUUID();
    const replay = await this.prisma.paymentIntent.findUnique({
      where: { idempotencyKey: key },
    });
    if (replay) {
      if (!this.inScope(replay, this.scopeOf(u))) {
        throw new ConflictException('Idempotency key reused for another payment');
      }
      return this.toJson(replay);
    }

    let intentId: string;
    try {
      intentId = await this.prisma.$transaction(async (tx) => {
        const locked = await this.wallet.lock(tx, tenantId);
        const intent = await tx.paymentIntent.create({
          data: {
            reference: await this.nextReference(),
            purpose: 'wallet_withdrawal',
            tenantId,
            payerUserId: u.sub,
            amountMinor,
            feeMinor,
            walletId: locked.id,
            currency: 'ZMW',
            method: provider === 'card_psp' ? 'card' : 'mobile_money',
            provider,
            payerPhone: phone,
            status: 'requires_action',
            idempotencyKey: key,
            metadata: { kind: 'wallet_withdrawal' },
            expiresAt: new Date(Date.now() + this.env.PAYMENTS_INTENT_TTL_MIN * 60_000),
          },
        });
        // Reserve first: a withdrawal may never be sent against money that is
        // already spoken for by another payout.
        const hold = await this.wallet.hold(tx, {
          walletId: locked.id,
          amountMinor: amountMinor + feeMinor,
          reason: 'wallet_withdrawal',
          intentId: intent.id,
          insufficientMessage: 'You do not have enough available balance to withdraw that amount.',
        });
        const payout = await tx.payout.create({
          data: {
            intentId: intent.id,
            // One live withdrawal per tenant. Cleared by any terminal state,
            // so a failed attempt never blocks the next one.
            activeKey: `wallet:${tenantId}`,
            tenantId,
            walletId: locked.id,
            kind: 'wallet_withdrawal',
            amountMinor,
            feeMinor,
            provider,
            phone,
            status: 'requires_action',
          },
        });
        await tx.walletHold.update({
          where: { id: hold.id },
          data: { payoutId: payout.id },
        });
        return intent.id;
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException('A withdrawal from this wallet is already in progress');
      }
      throw error;
    }

    // Audited the moment money is committed, not only when it settles: a
    // withdrawal that fails at the rail is still an action the owner took, and
    // an auditor asks who attempted it.
    await this.audit.record({
      actorId: u.sub,
      action: 'wallet.withdrawal_requested',
      entity: 'PaymentIntent',
      entityId: intentId,
      tenantId,
      description: `Withdrawal of K${minorToKwachaString(amountMinor)} requested to the owner's registered number`,
      diff: {
        amountMinor: amountMinor.toString(),
        feeMinor: feeMinor.toString(),
        phone: this.maskPhone(phone),
      },
    });

    try {
      const fresh = await this.prisma.paymentIntent.findUniqueOrThrow({
        where: { id: intentId },
      });
      const result = await this.registry.get(provider).initiatePayout({
        intentId,
        reference: fresh.reference,
        amountMinor,
        currency: 'ZMW',
        phone,
        metadata: { kind: 'wallet_withdrawal' },
      });
      await this.prisma.payout.updateMany({
        where: { intentId },
        data: {
          providerRef: result.providerRef ?? undefined,
          status: result.status === 'succeeded' ? 'succeeded' : 'processing',
        },
      });
      await this.applyProviderResult(intentId, result, u.sub);
    } catch (e) {
      const failed = await this.prisma.paymentIntent.findUniqueOrThrow({
        where: { id: intentId },
      });
      await this.fail(failed, e instanceof Error ? e.message : 'Withdrawal failed', u.sub);
    }

    return this.getIntentFor(u, intentId);
  }

  // ─────────────── provider result handling ───────────────

  private async applyProviderResult(
    intentId: string,
    result: ProviderResult,
    actorId: string,
  ): Promise<void> {
    const intent = await this.prisma.paymentIntent.findUnique({
      where: { id: intentId },
    });
    if (!intent) return;
    if (
      intent.status === 'succeeded' ||
      intent.status === 'failed' ||
      intent.status === 'cancelled' ||
      intent.status === 'expired' ||
      intent.status === 'refunded'
    ) {
      return;
    }
    if (result.status === 'succeeded') {
      await this.settle(intent, result, actorId);
      return;
    }
    if (result.status === 'failed') {
      await this.fail(
        intent,
        result.failureReason ?? 'Payment failed',
        actorId,
        result.providerRef,
      );
      return;
    }
    await this.prisma.paymentIntent.updateMany({
      where: { id: intent.id, status: { in: ['requires_action', 'processing'] } },
      data: {
        status: result.status,
        ...(result.providerRef ? { providerRef: result.providerRef } : {}),
      },
    });
  }

  private async fail(
    intent: PaymentIntent,
    reason: string,
    actorId: string,
    providerRef?: string,
  ): Promise<void> {
    const claimed = await this.prisma.paymentIntent.updateMany({
      where: { id: intent.id, status: { in: ['requires_action', 'processing'] } },
      data: {
        status: 'failed',
        failureReason: reason.slice(0, 500),
        ...(providerRef ? { providerRef } : {}),
      },
    });
    if (claimed.count === 0) return;
    // Reserved money that will never move goes straight back to available.
    await this.prisma.walletHold.updateMany({
      where: { intentId: intent.id, status: 'open' },
      data: { status: 'released', settledAt: new Date() },
    });
    // Free the loan's payout guard so a failed disbursement can be retried.
    await this.prisma.payout.updateMany({
      where: { intentId: intent.id },
      data: { status: 'failed', activeKey: null },
    });
    await this.audit.record({
      actorId,
      action: 'payment.failed',
      entity: 'PaymentIntent',
      entityId: intent.id,
      tenantId: intent.tenantId ?? undefined,
      diff: { reference: intent.reference, reason },
    });
  }

  /** Poll the provider and advance an in-flight intent. Safe to call anytime. */
  async syncIntent(intentId: string): Promise<PaymentIntent | null> {
    const intent = await this.prisma.paymentIntent.findUnique({
      where: { id: intentId },
    });
    if (!intent) return null;
    if (intent.status !== 'requires_action' && intent.status !== 'processing') {
      return intent;
    }
    if (!intent.providerRef) return intent;
    try {
      const result = await this.registry.get(intent.provider).queryStatus(intent.providerRef);
      await this.applyProviderResult(intent.id, result, intent.payerUserId ?? 'system');
    } catch {
      // Provider unreachable, leave it in flight; the reconciler retries.
    }
    return this.prisma.paymentIntent.findUnique({ where: { id: intentId } });
  }

  // ─────────────── settlement ───────────────

  /**
   * Settles a succeeded intent EXACTLY ONCE. The domain effect runs first
   * (each is itself idempotent), then a conditional status flip claims the
   * transition for the winner, only the winner writes the ledger and fires
   * notifications. A lost race is a silent no-op.
   */
  private async settle(
    intent: PaymentIntent,
    result: ProviderResult,
    actorId: string,
  ): Promise<void> {
    // Claim the transition FIRST. Applying the domain effect before claiming
    // let two racing callbacks (webhook + poll) both credit the loan, both post
    // ledger lines and both notify. The loser of this update now does nothing.
    const claimed = await this.prisma.paymentIntent.updateMany({
      where: { id: intent.id, status: { in: ['requires_action', 'processing'] } },
      data: {
        status: 'succeeded',
        failureReason: null,
        ...(result.providerRef ? { providerRef: result.providerRef } : {}),
      },
    });
    if (claimed.count === 0) return;

    try {
      await this.applyEffect(intent, actorId);
      await this.ledger.post(intent.id, this.ledgerEntriesFor(intent, result));
      await this.afterSettled(intent, actorId);
    } catch (error) {
      // The money DID move at the provider. Releasing the claim lets the
      // reconciler retry the (idempotent) domain effect; leaving a half-applied
      // success silently would be worse than retrying.
      await this.prisma.paymentIntent.updateMany({
        where: { id: intent.id, status: 'succeeded' },
        data: {
          status: 'processing',
          failureReason: 'Settlement effect incomplete: retrying',
        },
      });
      throw error;
    }
  }

  /** The domain effect for a settled intent. Idempotent by construction. */
  private async applyEffect(intent: PaymentIntent, actorId: string): Promise<void> {
    switch (intent.purpose) {
      case 'loan_repayment': {
        if (!intent.loanId) return;
        const loan = await this.prisma.loan.findUnique({
          where: { id: intent.loanId },
        });
        if (!loan) return;
        // Route through the one repayment path so allocation stays in one place.
        await this.loans.recordRepayment(
          { tenantId: loan.tenantId, clientId: loan.clientId },
          intent.payerUserId ?? actorId,
          loan.id,
          {
            amount: minorToKwacha(intent.amountMinor),
            method: intent.method === 'card' ? 'in_app' : 'mobile_money',
            reference: intent.reference,
          },
          `intent:${intent.id}`,
          { paymentIntentId: intent.id },
        );
        return;
      }
      case 'client_slots': {
        if (!intent.tenantId) return;
        // One settled intent = one monthly pass; its amount IS the pass price.
        await this.billing.activateClientPass({
          tenantId: intent.tenantId,
          unitPriceMinor: intent.amountMinor,
          amountMinor: intent.amountMinor,
          paymentIntentId: intent.id,
          actorId: intent.payerUserId ?? actorId,
        });
        return;
      }
      case 'loan_rollover': {
        if (!intent.loanId) return;
        const loan = await this.prisma.loan.findUnique({
          where: { id: intent.loanId },
          select: { id: true, tenantId: true, clientId: true },
        });
        if (!loan) return;
        // The fee has actually been collected by this intent, so the extension
        // can be booked. `intent:<id>` keeps the effect idempotent on retry.
        await this.loans.rollover(
          intent.payerUserId ?? actorId,
          loan.id,
          { tenantId: loan.tenantId, clientId: loan.clientId },
          {
            method: intent.method === 'card' ? 'in_app' : 'mobile_money',
            reference: intent.reference,
          },
          `intent:${intent.id}`,
          { paymentIntentId: intent.id },
        );
        return;
      }
      case 'invoice': {
        const rawInvoiceId = (intent.metadata as Record<string, unknown> | null)?.['invoiceId'];
        const invoiceId = typeof rawInvoiceId === 'string' ? rawInvoiceId.trim() : '';
        if (!invoiceId) return;
        await this.prisma.$transaction(async (tx) => {
          const claimed = await tx.subscriptionInvoice.updateMany({
            where: { id: invoiceId, status: { in: ['open', 'past_due'] } },
            data: { status: 'paid', paidAt: new Date(), paymentIntentId: intent.id },
          });
          if (claimed.count === 0) return;
          await tx.billingEvent.create({
            data: {
              tenantId: intent.tenantId ?? undefined,
              type: 'invoice_paid',
              fromValue: { status: 'open' },
              toValue: { status: 'paid', intentId: intent.id },
              note: `Paid via ${intent.provider}`,
            },
          });
        });
        return;
      }
      case 'wallet_topup': {
        // Credit only on a signature-verified settlement, and only the net of
        // the rail fee the lender bears. `intent:<id>` makes a replay a no-op.
        await this.wallet.creditTopUp({
          id: intent.id,
          walletId: intent.walletId,
          amountMinor: intent.amountMinor,
          feeMinor: intent.feeMinor,
          reference: intent.reference,
        });
        return;
      }
      case 'wallet_withdrawal': {
        const payout = await this.prisma.payout.findUnique({
          where: { intentId: intent.id },
        });
        if (!payout) return;
        await this.prisma.payout.updateMany({
          where: { intentId: intent.id },
          data: { status: 'succeeded' },
        });
        await this.wallet.settlePayout(payout);
        return;
      }
      case 'loan_disbursement': {
        const loanId = intent.loanId;
        if (!loanId) return;
        await this.prisma.$transaction(async (tx) => {
          // Stamping `disbursedAt` is the claim: only the first settle writes
          // the trail entry, so a retried effect cannot duplicate it.
          const settledAt = new Date();
          const claimed = await tx.loan.updateMany({
            where: { id: loanId, disbursedAt: null },
            data: { disbursedAt: settledAt },
          });
          await tx.payout.updateMany({
            where: { intentId: intent.id },
            data: { status: 'succeeded' },
          });
          if (claimed.count === 0) return;

          const loan = await tx.loan.findUnique({
            where: { id: loanId },
            select: { tenantId: true },
          });
          if (!loan) return;

          // The payout is the moment the borrower's money leaves. It belongs
          // in the loan's stream, in the same transaction as the stamp.
          await this.trail.recordInTx(tx, {
            tenantId: loan.tenantId,
            streamType: 'loan',
            streamId: loanId,
            action: 'loan.disbursed',
            actorType: intent.payerUserId ? 'user' : 'system',
            actorId: intent.payerUserId ?? actorId,
            before: { disbursedAt: null },
            after: { disbursedAt: settledAt.toISOString(), status: 'active' },
            amountMinor: intent.amountMinor,
            currency: intent.currency,
            refs: {
              paymentIntentId: intent.id,
              provider: intent.provider,
              providerRef: intent.providerRef ?? null,
              payoutStatus: 'succeeded',
              method: intent.method,
            },
            idempotencyKey: `disburse:${intent.id}`,
          });
        });
        return;
      }
      default:
        return;
    }
  }

  /** Balanced double-entry lines for a settled intent. */
  private ledgerEntriesFor(intent: PaymentIntent, result: ProviderResult): LedgerEntry[] {
    const amt = intent.amountMinor;
    const ref = result.providerRef ?? intent.providerRef;
    const raw = result.raw;

    if (intent.purpose === 'loan_disbursement' || intent.purpose === 'wallet_withdrawal') {
      // Money left a lender wallet: the payable is debited, the rail credited.
      // The rail fee is its own line so it reconciles against the provider's
      // statement and never reads as platform revenue.
      const lines: LedgerEntry[] = [
        {
          entryType: 'disbursement',
          account: 'tenant_payable',
          direction: 'debit',
          amountMinor: amt,
          providerRef: ref,
          rawPayload: raw,
        },
        {
          entryType: 'disbursement',
          account: 'external_provider',
          direction: 'credit',
          amountMinor: amt,
          providerRef: ref,
          rawPayload: raw,
        },
      ];
      if (intent.feeMinor > 0n) {
        lines.push(
          {
            entryType: 'fee',
            account: 'tenant_payable',
            direction: 'debit',
            amountMinor: intent.feeMinor,
            providerRef: ref,
            rawPayload: raw,
          },
          {
            entryType: 'fee',
            account: 'external_provider',
            direction: 'credit',
            amountMinor: intent.feeMinor,
            providerRef: ref,
            rawPayload: raw,
          },
        );
      }
      return lines;
    }

    if (intent.purpose === 'wallet_topup') {
      // The payer was charged the gross; the lender is credited the net, and
      // the rail keeps its fee. Kumvwa's own accounts net to zero here.
      const net = amt - intent.feeMinor;
      const lines: LedgerEntry[] = [
        {
          entryType: 'charge',
          account: 'external_provider',
          direction: 'debit',
          amountMinor: amt,
          providerRef: ref,
          rawPayload: raw,
        },
        {
          entryType: 'charge',
          account: 'tenant_payable',
          direction: 'credit',
          amountMinor: net,
          providerRef: ref,
          rawPayload: raw,
        },
      ];
      if (intent.feeMinor > 0n) {
        lines.push({
          entryType: 'fee',
          account: 'external_provider',
          direction: 'credit',
          amountMinor: intent.feeMinor,
          providerRef: ref,
          rawPayload: raw,
        });
      }
      return lines;
    }

    const credit: LedgerAccount =
      intent.purpose === 'client_slots'
        ? 'platform_slot_revenue'
        : intent.purpose === 'loan_repayment'
          ? 'loan_receivable'
          : 'tenant_payable';

    return [
      {
        entryType: 'charge',
        account: 'external_provider',
        direction: 'debit',
        amountMinor: amt,
        providerRef: ref,
        rawPayload: raw,
      },
      {
        entryType: 'charge',
        account: credit,
        direction: 'credit',
        amountMinor: amt,
        providerRef: ref,
        rawPayload: raw,
      },
    ];
  }

  /** Post-settlement fan-out: notify the borrower, write the audit entry. */
  /**
   * Borrowers get one of a handful of actionable sentences. Anything we cannot
   * classify becomes a plain failure, never a raw provider string, which may
   * name the partner or describe their internal validation.
   */
  private publicFailureReason(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const r = raw.toLowerCase();
    if (r.includes('insufficient') || r.includes('balance')) {
      return 'There was not enough money on that number to complete the payment.';
    }
    if (r.includes('pin') || r.includes('authenticat')) {
      return 'The PIN was not accepted. Nothing was charged.';
    }
    if (r.includes('declin') || r.includes('cancel') || r.includes('reject')) {
      return 'The payment was declined. Nothing was charged.';
    }
    if (r.includes('timeout') || r.includes('timed out')) {
      return 'We did not get an answer in time. Check your receipts before trying again.';
    }
    return 'The payment could not be completed. Check your receipts before trying again.';
  }

  private async afterSettled(intent: PaymentIntent, actorId: string): Promise<void> {
    if (intent.clientId && intent.purpose === 'loan_repayment') {
      const clientUser = await this.prisma.user.findFirst({
        where: { clientId: intent.clientId, role: 'client' },
        select: { id: true },
      });
      if (clientUser) {
        await this.notify.create(
          clientUser.id,
          'payment_received',
          'Payment received',
          `We received your K${minorToKwachaString(intent.amountMinor)} payment (${intent.reference}).`,
          { paymentIntentId: intent.id, loanId: intent.loanId },
        );
      }
    }

    await this.audit.record({
      actorId,
      action: 'payment.succeeded',
      trail: false, // the intent stream entry follows below
      description: `${intent.purpose} ${intent.reference} settled via ${intent.provider}`,
      entity: 'PaymentIntent',
      entityId: intent.id,
      tenantId: intent.tenantId ?? undefined,
      diff: {
        amountMinor: intent.amountMinor.toString(),
        purpose: intent.purpose,
        provider: intent.provider,
      },
    });

    // The intent's own stream records the settlement itself; the loan stream
    // records what it did to the loan (above, in applyEffect).
    await this.trail.record({
      tenantId: intent.tenantId ?? null,
      streamType: 'payment_intent',
      streamId: intent.id,
      action: 'payment.settled',
      actorType: intent.payerUserId ? 'user' : 'system',
      actorId: intent.payerUserId ?? actorId,
      after: {
        status: 'succeeded',
        purpose: intent.purpose,
        provider: intent.provider,
        reference: intent.reference,
      },
      amountMinor: intent.amountMinor,
      currency: intent.currency,
      refs: {
        providerRef: intent.providerRef ?? null,
        loanId: intent.loanId,
        clientId: intent.clientId,
        method: intent.method,
      },
      idempotencyKey: `settle:${intent.id}`,
    });
  }

  // ─────────────── webhooks + reconciliation ───────────────

  private async resolveWebhookIntent(verdict: WebhookVerdict) {
    if (verdict.reference) {
      const byRef = await this.prisma.paymentIntent.findUnique({
        where: { reference: verdict.reference },
      });
      if (byRef) return byRef;
    }
    if (verdict.providerRef) {
      return this.prisma.paymentIntent.findFirst({
        where: { providerRef: verdict.providerRef },
      });
    }
    return null;
  }

  /**
   * Ingests a provider webhook: verifies the signature, dedupes on the
   * provider event id, then settles/fails the referenced intent. Safe to
   * replay — a duplicate event is acknowledged without re-processing.
   */
  async handleWebhook(
    provider: PaymentProvider,
    raw: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ) {
    const verdict = this.registry.get(provider).verifyWebhook(raw, headers);

    const existing = await this.prisma.paymentWebhookEvent.findUnique({
      where: { provider_eventId: { provider, eventId: verdict.eventId } },
    });
    if (existing) return { received: true, duplicate: true };

    const event = await this.prisma.paymentWebhookEvent.create({
      data: {
        provider,
        eventId: verdict.eventId,
        signatureOk: verdict.ok,
        payload: verdict.raw ?? {},
        status: verdict.ok ? 'received' : 'ignored',
      },
    });

    if (!verdict.ok) {
      await this.prisma.paymentWebhookEvent.update({
        where: { id: event.id },
        data: { status: 'ignored', error: 'invalid signature', processedAt: new Date() },
      });
      return { received: true, verified: false };
    }

    const intent = await this.resolveWebhookIntent(verdict);
    if (!intent) {
      await this.prisma.paymentWebhookEvent.update({
        where: { id: event.id },
        data: { status: 'failed', error: 'intent not found', processedAt: new Date() },
      });
      return { received: true, verified: true };
    }

    // A disbursement callback must not settle a collection (or the reverse):
    // both legs use our reference, so the direction is the only thing that
    // distinguishes "the borrower paid" from "the borrower was paid".
    const intendsDisbursement = intent.purpose === 'loan_disbursement';
    if (
      verdict.railKind !== undefined &&
      (verdict.railKind === 'disbursement') !== intendsDisbursement
    ) {
      await this.prisma.paymentWebhookEvent.update({
        where: { id: event.id },
        data: {
          status: 'failed',
          error: `${verdict.railKind} callback for a ${intent.purpose} intent`,
          processedAt: new Date(),
        },
      });
      return { received: true, verified: false };
    }

    // The callback must be for the rail that owns this intent. A valid MTN
    // signature on a message naming an Airtel charge is a cross-rail replay.
    if (intent.provider !== provider) {
      await this.prisma.paymentWebhookEvent.update({
        where: { id: event.id },
        data: {
          status: 'failed',
          error: `intent belongs to ${intent.provider}, not ${provider}`,
          processedAt: new Date(),
        },
      });
      return { received: true, verified: false };
    }
    // And the amount must match the intent. A "succeeded" callback for K1 when
    // the borrower owes K500 settles nothing and must not clear the loan.
    if (verdict.amountMinor !== undefined && verdict.amountMinor !== intent.amountMinor) {
      await this.prisma.paymentWebhookEvent.update({
        where: { id: event.id },
        data: {
          status: 'failed',
          error: `amount mismatch: callback ${verdict.amountMinor} vs intent ${intent.amountMinor}`,
          processedAt: new Date(),
        },
      });
      return { received: true, verified: false };
    }

    if (verdict.status === 'refunded') {
      await this.prisma.paymentIntent.updateMany({
        where: { id: intent.id, status: 'succeeded' },
        data: { status: 'refunded' },
      });
    } else {
      await this.applyProviderResult(
        intent.id,
        {
          status: verdict.status,
          providerRef: verdict.providerRef ?? intent.providerRef ?? undefined,
          raw: verdict.raw,
        },
        'webhook',
      );
    }

    await this.prisma.paymentWebhookEvent.update({
      where: { id: event.id },
      data: { status: 'processed', processedAt: new Date() },
    });
    return { received: true, verified: true, intentId: intent.id };
  }

  /**
   * Sweep in-flight intents and advance them via the provider. Called by the
   * worker's reconciler job and safe to run on a schedule.
   */
  async reconcileInFlight(
    limit = 50,
  ): Promise<{ checked: number; settled: number; abandoned: number }> {
    const rows = await this.prisma.paymentIntent.findMany({
      where: {
        status: { in: ['requires_action', 'processing'] },
        providerRef: { not: null },
        // Bounds retries: a charge the provider cannot answer about is left for
        // a human rather than polled on every tick forever.
        reconcileAttempts: { lt: MAX_RECONCILE_ATTEMPTS },
      },
      orderBy: { createdAt: 'asc' },
      take: Math.min(Math.max(limit, 1), 200),
    });
    let settled = 0;
    let abandoned = 0;
    for (const row of rows) {
      const before = row.status;
      // Count the attempt first, so a provider that keeps erroring is retried a
      // bounded number of times and then left for manual review.
      await this.prisma.paymentIntent.update({
        where: { id: row.id },
        data: { reconcileAttempts: { increment: 1 } },
      });
      const after = await this.syncIntent(row.id);
      if (
        after &&
        after.status !== before &&
        (after.status === 'succeeded' || after.status === 'failed')
      ) {
        settled += 1;
      }
    }
    // Anything that ran out of attempts stays as-is: a real charge is never
    // force-failed, only reported.
    abandoned = await this.prisma.paymentIntent.count({
      where: {
        status: 'processing',
        reconcileAttempts: { gte: MAX_RECONCILE_ATTEMPTS },
      },
    });
    return { checked: rows.length, settled, abandoned };
  }

  /**
   * Move stale, never-approved intents to `expired`. Housekeeping for the sweep
   * in `main.ts`.
   *
   * Only `requires_action` is expired. A `processing` charge is NOT expired
   * here even when its TTL has passed: the money may genuinely be in flight, so
   * it is left for `reconcileInFlight` to ask the provider. Expiring it would
   * either lose a real payment or mark a live one as lapsed.
   */
  async expireStaleIntents(): Promise<number> {
    const stale = await this.prisma.paymentIntent.findMany({
      where: { status: 'requires_action', expiresAt: { lt: new Date() } },
      select: { id: true },
    });
    if (stale.length === 0) return 0;
    const ids = stale.map((i) => i.id);
    const res = await this.prisma.paymentIntent.updateMany({
      where: { id: { in: ids }, status: 'requires_action' },
      data: { status: 'expired', failureReason: 'Expired before confirmation' },
    });
    // An expired payout never moved money, release its guard so the lender
    // can start a fresh disbursement.
    await this.prisma.payout.updateMany({
      where: { intentId: { in: ids }, status: { in: ['requires_action', 'processing'] } },
      data: { status: 'expired', activeKey: null },
    });
    // Expired means nothing moved, so any reservation goes back to available.
    await this.prisma.walletHold.updateMany({
      where: { intentId: { in: ids }, status: 'open' },
      data: { status: 'released', settledAt: new Date() },
    });
    return res.count;
  }

  /**
   * Platform-admin ledger view across every tenant, the console's
   * Transactions tab. No scope filter: platform_admin sees all.
   */
  async listAll(filters: { purpose?: string; status?: string; tenantId?: string; limit?: number }) {
    const take = Math.min(Math.max(filters.limit ?? 100, 1), 500);
    const rows = await this.prisma.paymentIntent.findMany({
      where: {
        ...(filters.purpose ? { purpose: filters.purpose as never } : {}),
        ...(filters.status ? { status: filters.status as never } : {}),
        ...(filters.tenantId ? { tenantId: filters.tenantId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return { items: rows.map((r) => this.toJson(r)) };
  }

  // ─────────────── balance ───────────────

  /**
   * The caller's own balance, and only ever their own. The scope comes from the
   * token, there is no tenant or lender id in the request, so a lender can
   * never read another lender's float and an admin never sees a lender's screen
   * as that lender would.
   */
  async balance(u: TokenClaims) {
    if (u.role === 'platform_admin') return this.platformBalance();
    if (u.role !== 'tenant_owner' && u.role !== 'tenant_staff') {
      throw new ForbiddenException('Only a lender or a platform admin can view a balance');
    }
    if (!u.tenantId) {
      throw new BadRequestException('No business on this account');
    }
    return this.tenantBalance(u.tenantId);
  }

  /**
   * A lender's float with the platform: what their borrowers have actually paid
   * in, minus what has actually been paid out to them. Computed from settled
   * intents and settled payouts rather than from a stored running total, so it
   * cannot drift from the ledger.
   */
  private async tenantBalance(tenantId: string) {
    const [inflow, outflow] = await Promise.all([
      this.prisma.paymentIntent.aggregate({
        where: {
          tenantId,
          status: 'succeeded',
          purpose: { in: ['loan_repayment', 'loan_rollover'] },
        },
        _sum: { amountMinor: true },
      }),
      this.prisma.payout.aggregate({
        where: { tenantId, status: 'succeeded' },
        _sum: { amountMinor: true },
      }),
    ]);
    const collectedMinor = inflow._sum.amountMinor ?? 0n;
    const paidOutMinor = outflow._sum.amountMinor ?? 0n;
    const balanceMinor = collectedMinor - paidOutMinor;

    return {
      scope: 'tenant' as const,
      currency: 'ZMW',
      balanceMinor: balanceMinor.toString(),
      balance: minorToKwachaString(balanceMinor),
      collectedMinor: collectedMinor.toString(),
      collected: minorToKwachaString(collectedMinor),
      paidOutMinor: paidOutMinor.toString(),
      paidOut: minorToKwachaString(paidOutMinor),
      asOf: new Date(),
    };
  }

  /**
   * Kumvwa's own balance: net platform revenue from the append-only ledger,
   * plus the lender float the platform is holding (a liability, named as such)
   * and, when the Lipila rail is live, the float actually sitting at the rail.
   */
  private async platformBalance() {
    const [ledger, collected, paidOut] = await Promise.all([
      this.prisma.paymentTransaction.groupBy({
        by: ['direction'],
        where: { account: { in: ['platform_slot_revenue', 'platform_fee'] } },
        _sum: { amountMinor: true },
      }),
      this.prisma.paymentIntent.aggregate({
        where: {
          status: 'succeeded',
          purpose: { in: ['loan_repayment', 'loan_rollover'] },
        },
        _sum: { amountMinor: true },
      }),
      this.prisma.payout.aggregate({
        where: { status: 'succeeded' },
        _sum: { amountMinor: true },
      }),
    ]);

    const credited = ledger.find((row) => row.direction === 'credit')?._sum.amountMinor ?? 0n;
    const debited = ledger.find((row) => row.direction === 'debit')?._sum.amountMinor ?? 0n;
    const balanceMinor = credited - debited;
    const tenantFloatMinor = (collected._sum.amountMinor ?? 0n) - (paidOut._sum.amountMinor ?? 0n);

    return {
      scope: 'platform' as const,
      currency: 'ZMW',
      balanceMinor: balanceMinor.toString(),
      balance: minorToKwachaString(balanceMinor),
      collectedMinor: credited.toString(),
      refundedMinor: debited.toString(),
      tenantFloatMinor: tenantFloatMinor.toString(),
      tenantFloat: minorToKwachaString(tenantFloatMinor),
      provider: await this.lipilaMerchantBalance(),
      asOf: new Date(),
    };
  }

  /** The rail's own merchant float. Best-effort: never fails the balance view. */
  private async lipilaMerchantBalance() {
    if (this.env.PAYMENTS_DRIVER !== 'live' || !this.lipila.isConfigured()) {
      return null;
    }
    try {
      const { availableMinor, currency } = await this.lipila.getBalance();
      return {
        name: 'lipila' as const,
        currency,
        availableMinor: availableMinor === null ? null : availableMinor.toString(),
        available: availableMinor === null ? null : minorToKwachaString(availableMinor),
      };
    } catch {
      // A slow or unreachable rail is reported as unavailable, not as zero: a
      // zero balance would read as "the account is empty".
      return {
        name: 'lipila' as const,
        currency: 'ZMW',
        availableMinor: null,
        available: null,
        unavailable: true,
      };
    }
  }
}
