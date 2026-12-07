import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { minorToKwachaString, startOfBusinessDay } from '@kumvwa/core';

import { normalizeZmPhone } from '../../common/utils/phone.util';
import { ENV, type Env } from '../../config/env';
import { PrismaService } from '../../infra/prisma.module';

type Tx = Prisma.TransactionClient;

/** A movement to post against a wallet. */
export interface WalletMovement {
  type: string;
  direction: 'credit' | 'debit';
  amountMinor: bigint;
  /** Unique per movement: a replayed webhook or a retried settle is a no-op. */
  idempotencyKey: string;
  intentId?: string | null;
  payoutId?: string | null;
  reference?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Lender wallets.
 *
 * The rules this class exists to keep:
 *
 *  - `balanceMinor` is a cache of the append-only `WalletEntry` sum. Every
 *    write happens inside a transaction that holds the wallet row lock, so two
 *    concurrent payouts cannot both read the same balance and spend it.
 *  - Money may only leave to the tenant's verified withdrawal number. The
 *    caller never supplies a destination; `settlementNumber()` resolves it from
 *    the owner's account row, the same way `resolveRail` treats a payer.
 *  - `available = balance - open holds`. Lending and withdrawal read available,
 *    never balance, so a payout that is in flight cannot be spent twice.
 */
@Injectable()
export class WalletService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** The tenant's wallet, created on first use. One per tenant, enforced by a
   * unique index, this can never mint a second one. */
  async ensure(tenantId: string) {
    return this.prisma.wallet.upsert({
      where: { tenantId },
      update: {},
      create: { tenantId },
    });
  }

  /**
   * Row-lock the wallet for the rest of a transaction. Everything that moves
   * money must call this first: the lock is what makes the balance check and
   * the write atomic with respect to another payout.
   */
  async lock(tx: Tx, tenantId: string) {
    const wallet = await tx.wallet.upsert({
      where: { tenantId },
      update: {},
      create: { tenantId },
    });
    await tx.$queryRaw`SELECT id FROM "Wallet" WHERE id = ${wallet.id} FOR UPDATE`;
    return tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
  }

  /** The client to use: the caller's transaction when there is one. */
  private db(tx?: Tx): Tx {
    return tx ?? this.prisma;
  }

  /** Sum of holds that have not been released or captured. */
  async heldMinor(walletId: string, tx?: Tx) {
    const held = await this.db(tx).walletHold.aggregate({
      where: { walletId, status: 'open' },
      _sum: { amountMinor: true },
    });
    return held._sum.amountMinor ?? 0n;
  }

  async availableMinor(tenantId: string): Promise<bigint> {
    const wallet = await this.ensure(tenantId);
    return wallet.balanceMinor - (await this.heldMinor(wallet.id));
  }

  /**
   * Whether this lender can fund a payout of `amountMinor` right now. Reads
   * available, so money already reserved for another payout does not count.
   */
  async canFund(tenantId: string, amountMinor: bigint): Promise<boolean> {
    return (await this.availableMinor(tenantId)) >= amountMinor;
  }

  /**
   * Reserve funds for a payout. Creates an `open` hold that `availableMinor`
   * subtracts, so the same ngwee cannot back two payouts. Released on failure,
   * captured on success.
   */
  async hold(
    tx: Tx,
    args: {
      walletId: string;
      amountMinor: bigint;
      reason: 'loan_disbursement' | 'wallet_withdrawal';
      intentId?: string | null;
      payoutId?: string | null;
      /** Wording for this specific action; the borrower wording is the default. */
      insufficientMessage?: string;
    },
  ) {
    if (args.amountMinor <= 0n) {
      throw new BadRequestException('Amount must be greater than zero');
    }
    const held = await this.heldMinor(args.walletId, tx);
    const wallet = await tx.wallet.findUniqueOrThrow({
      where: { id: args.walletId },
    });
    if (wallet.balanceMinor - held < args.amountMinor) {
      throw new BadRequestException(
        args.insufficientMessage ??
          'This loan can’t be processed right now. Please try again later.',
      );
    }
    return tx.walletHold.create({
      data: {
        walletId: args.walletId,
        amountMinor: args.amountMinor,
        reason: args.reason,
        intentId: args.intentId ?? null,
        payoutId: args.payoutId ?? null,
      },
    });
  }

  /** Give reserved funds back (payout failed, expired or was never sent). */
  async releaseForPayout(payoutId: string): Promise<void> {
    await this.prisma.walletHold.updateMany({
      where: { payoutId, status: 'open' },
      data: { status: 'released', settledAt: new Date() },
    });
  }

  async releaseForIntent(intentId: string): Promise<void> {
    await this.prisma.walletHold.updateMany({
      where: { intentId, status: 'open' },
      data: { status: 'released', settledAt: new Date() },
    });
  }

  /**
   * Post one movement. Callers MUST hold the wallet row lock (`lock()`) or be
   * inside a transaction that does; the version guard below then makes an
   * accidental unserialised write fail loudly instead of silently losing money.
   */
  async post(tx: Tx, walletId: string, movement: WalletMovement): Promise<bigint> {
    if (movement.amountMinor <= 0n) {
      throw new BadRequestException('Amount must be greater than zero');
    }

    // Idempotency is a database fact, not an in-memory set: a replayed webhook
    // and a retried settle both land here, and the second one must do nothing.
    const seen = await tx.walletEntry.findUnique({
      where: { idempotencyKey: movement.idempotencyKey },
    });
    if (seen) {
      const wallet = await tx.wallet.findUniqueOrThrow({ where: { id: walletId } });
      return wallet.balanceMinor;
    }

    const wallet = await tx.wallet.findUniqueOrThrow({ where: { id: walletId } });
    const delta = movement.direction === 'credit' ? movement.amountMinor : -movement.amountMinor;
    const next = wallet.balanceMinor + delta;
    if (next < 0n) {
      throw new BadRequestException(
        'This loan can’t be processed right now. Please try again later.',
      );
    }

    const updated = await tx.wallet.updateMany({
      where: { id: walletId, version: wallet.version },
      data: { balanceMinor: next, version: { increment: 1 } },
    });
    if (updated.count === 0) {
      throw new ConflictException('Wallet was updated concurrently; retry the request');
    }

    await tx.walletEntry.create({
      data: {
        walletId,
        type: movement.type,
        direction: movement.direction,
        amountMinor: movement.amountMinor,
        balanceAfterMinor: next,
        intentId: movement.intentId ?? null,
        payoutId: movement.payoutId ?? null,
        reference: movement.reference ?? null,
        idempotencyKey: movement.idempotencyKey,
        metadata: (movement.metadata ?? {}) as Prisma.InputJsonObject,
      },
    });

    return next;
  }

  /**
   * Debit the wallet for a settled payout and capture its hold, in one
   * transaction. The debit is the movement; the hold is only a reservation, so
   * capturing it changes `available`, not `balance`.
   */
  async settlePayout(payout: {
    id: string;
    walletId: string | null;
    amountMinor: bigint;
    feeMinor: bigint;
  }): Promise<void> {
    if (!payout.walletId) return;
    await this.prisma.$transaction(async (tx) => {
      const wallet = await this.lock(
        tx,
        (await tx.wallet.findUniqueOrThrow({ where: { id: payout.walletId! } })).tenantId,
      );

      // The fee is the rail's, passed through at cost: it leaves the lender's
      // wallet with the amount, and is booked as its own movement so the fee
      // total is reportable and reconciles against the provider's statement.
      if (payout.feeMinor > 0n) {
        await this.post(tx, wallet.id, {
          type: 'rail_fee',
          direction: 'debit',
          amountMinor: payout.feeMinor,
          idempotencyKey: `payout:${payout.id}:fee`,
          payoutId: payout.id,
        });
      }
      await this.post(tx, wallet.id, {
        type: payout.walletId ? 'wallet_withdrawal' : 'loan_disbursement',
        direction: 'debit',
        amountMinor: payout.amountMinor,
        idempotencyKey: `payout:${payout.id}`,
        payoutId: payout.id,
      });
      await tx.walletHold.updateMany({
        where: { payoutId: payout.id, status: 'open' },
        data: { status: 'captured', settledAt: new Date() },
      });
    });
  }

  /** Credit a settled top-up. Net of the rail fee, which the lender bears. */
  async creditTopUp(intent: {
    id: string;
    walletId: string | null;
    amountMinor: bigint;
    feeMinor: bigint;
    reference: string;
  }): Promise<void> {
    if (!intent.walletId) return;
    const net = intent.amountMinor - intent.feeMinor;
    if (net <= 0n) {
      throw new BadRequestException('Top-up is fully consumed by the rail fee');
    }
    await this.prisma.$transaction(async (tx) => {
      const w = await tx.wallet.findUniqueOrThrow({ where: { id: intent.walletId! } });
      const wallet = await this.lock(tx, w.tenantId);
      await this.post(tx, wallet.id, {
        type: 'topup',
        direction: 'credit',
        amountMinor: net,
        idempotencyKey: `intent:${intent.id}:credit`,
        intentId: intent.id,
        reference: intent.reference,
        metadata: {
          grossMinor: intent.amountMinor.toString(),
          feeMinor: intent.feeMinor.toString(),
        },
      });
    });
  }

  /**
   * Where lender money may be paid out: the owner's own registered number.
   *
   * Read from the account row at call time — never from a request body, never
   * from a cached value. An unparseable stored number refuses the withdrawal
   * instead of guessing a destination.
   */
  async settlementNumber(tenantId: string): Promise<string> {
    const owner = await this.prisma.user.findFirst({
      where: { tenantId, role: 'tenant_owner' },
      select: { phone: true },
    });
    const phone = owner?.phone ? normalizeZmPhone(owner.phone) : null;
    if (!phone) {
      throw new BadRequestException(
        'Add a valid Zambian mobile number to the owner account before withdrawing. Money can only be paid out to that number.',
      );
    }
    return phone;
  }

  /** Wallet view. Scope comes from the token; there is no tenant id argument. */
  async summary(u: { role?: string | null; tenantId?: string | null }) {
    if (u.role !== 'tenant_owner' && u.role !== 'tenant_staff') {
      throw new ForbiddenException('Only a lender has a wallet');
    }
    if (!u.tenantId) throw new BadRequestException('No business on this account');

    const wallet = await this.ensure(u.tenantId);
    const held = await this.heldMinor(wallet.id);
    const available = wallet.balanceMinor - held;
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: u.tenantId },
      select: { settlementPhone: true, settlementPhoneVerifiedAt: true },
    });

    return {
      currency: wallet.currency,
      balanceMinor: wallet.balanceMinor.toString(),
      balance: minorToKwachaString(wallet.balanceMinor),
      heldMinor: held.toString(),
      held: minorToKwachaString(held),
      availableMinor: available.toString(),
      available: minorToKwachaString(available),
      canLend: available > 0n,
      settlementPhone: tenant?.settlementPhone ?? null,
      settlementVerified: Boolean(tenant?.settlementPhoneVerifiedAt),
      limits: {
        topUpMin: minorToKwachaString(this.topUpMin()),
        topUpMax: minorToKwachaString(this.topUpMax()),
        topUpDaily: minorToKwachaString(this.topUpDaily()),
        withdrawMin: minorToKwachaString(this.withdrawMin()),
        withdrawMax: minorToKwachaString(this.withdrawMax()),
        withdrawDaily: minorToKwachaString(this.withdrawDaily()),
      },
      asOf: new Date(),
    };
  }

  async entries(tenantId: string, limit = 50) {
    if (!tenantId) throw new BadRequestException('No business on this account');
    const wallet = await this.ensure(tenantId);
    const take = Math.min(Math.max(limit, 1), 200);
    const rows = await this.prisma.walletEntry.findMany({
      where: { walletId: wallet.id },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return {
      items: rows.map((e) => ({
        id: e.id,
        type: e.type,
        direction: e.direction,
        amountMinor: e.amountMinor.toString(),
        amount: minorToKwachaString(e.amountMinor),
        balanceAfterMinor: e.balanceAfterMinor.toString(),
        balanceAfter: minorToKwachaString(e.balanceAfterMinor),
        reference: e.reference,
        createdAt: e.createdAt,
      })),
    };
  }

  // ── limits (config, not constants) ──

  topUpMin(): bigint {
    return BigInt(Math.round(this.env.WALLET_TOPUP_MIN_KWACHA * 100));
  }
  topUpMax(): bigint {
    return BigInt(Math.round(this.env.WALLET_TOPUP_MAX_KWACHA * 100));
  }
  topUpDaily(): bigint {
    return BigInt(Math.round(this.env.WALLET_TOPUP_DAILY_KWACHA * 100));
  }
  withdrawMin(): bigint {
    return BigInt(Math.round(this.env.WALLET_WITHDRAW_MIN_KWACHA * 100));
  }
  withdrawMax(): bigint {
    return BigInt(Math.round(this.env.WALLET_WITHDRAW_MAX_KWACHA * 100));
  }
  withdrawDaily(): bigint {
    return BigInt(Math.round(this.env.WALLET_WITHDRAW_DAILY_KWACHA * 100));
  }

  /**
   * How much this tenant has already moved today, so a daily ceiling actually
   * holds. `pending` intents count too: otherwise firing ten withdrawals at
   * once slips past a cap that only looks at settled money.
   */
  async movedTodayMinor(
    tenantId: string,
    purpose: 'wallet_topup' | 'wallet_withdrawal',
  ): Promise<bigint> {
    const from = startOfBusinessDay(new Date());
    const rows = await this.prisma.paymentIntent.aggregate({
      where: {
        tenantId,
        purpose,
        createdAt: { gte: from },
        status: { in: ['requires_action', 'processing', 'succeeded'] },
      },
      _sum: { amountMinor: true },
    });
    const payouts = await this.prisma.payout.aggregate({
      where: {
        tenantId,
        kind: 'wallet_withdrawal',
        createdAt: { gte: from },
        status: { in: ['requires_action', 'processing', 'succeeded'] },
      },
      _sum: { amountMinor: true },
    });
    return (rows._sum.amountMinor ?? 0n) + (payouts._sum.amountMinor ?? 0n);
  }

  /** Wallet for a tenant, or a 404. Lets other modules assert ownership. */
  async findByTenant(tenantId: string) {
    const wallet = await this.prisma.wallet.findUnique({ where: { tenantId } });
    if (!wallet) throw new NotFoundException('Wallet not found');
    return wallet;
  }
}
