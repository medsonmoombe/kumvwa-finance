import { Injectable } from '@nestjs/common';
import { minorToKwachaString } from '@kumvwa/core';

import { PrismaService } from '../../infra/prisma.module';
import { AuditService } from '../audit/audit.service';

/**
 * Platform revenue reporting.
 *
 * Three different numbers get called "revenue" in SaaS dashboards, so this
 * service keeps them apart and labels them explicitly:
 *
 *  - COLLECTED — cash that actually arrived. Read from the append-only ledger
 *    (`PaymentTransaction` credits on the platform accounts) minus refunds.
 *    This is the only number that is real money.
 *  - BILLED — invoices issued for a period. A promise to pay, not cash.
 *  - MRR — the recurring value of what is live *right now* (plan base fee +
 *    live client passes). A snapshot used for forecasting, never for cash.
 *
 * Every query is scoped to platform accounts and parameterised; no request
 * input reaches the SQL string.
 */

type MonthRow = { month: string; collected: bigint | null; refunded: bigint | null };
type InvoiceMonthRow = {
  month: string;
  issued: bigint | null;
  paid: bigint | null;
  paid_count: bigint | null;
};
type SlotMonthRow = {
  month: string;
  sold: bigint | null;
  amount: bigint | null;
  expired_count: bigint | null;
};
type LenderRow = {
  tenantId: string;
  collected: bigint | null;
  last_paid_at: Date | null;
  payments: bigint | null;
};

function monthKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthStartUtc(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

function addMonths(d: Date, n: number): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
}

/** Last `n` month keys, oldest first, ending with the current month. */
function monthKeys(n: number, now = new Date()): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i -= 1) out.push(monthKey(addMonths(now, -i)));
  return out;
}

function money(minor: bigint): { minor: string; amount: string } {
  return { minor: minor.toString(), amount: minorToKwachaString(minor) };
}

function pct(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

@Injectable()
export class RevenueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ─────────────── ledger reads ───────────────

  /** Cash collected (credits) and refunded (debits) for a UTC window. */
  private async ledgerTotals(
    from?: Date,
    to?: Date,
  ): Promise<{ collected: bigint; refunded: bigint }> {
    const rows = await this.prisma.$queryRaw<
      Array<{ collected: bigint | null; refunded: bigint | null }>
    >`
      SELECT
        COALESCE(SUM(CASE WHEN pt."direction" = 'credit' THEN pt."amountMinor" ELSE 0 END), 0)::bigint AS collected,
        COALESCE(SUM(CASE WHEN pt."direction" = 'debit'  THEN pt."amountMinor" ELSE 0 END), 0)::bigint AS refunded
      FROM "PaymentTransaction" pt
      WHERE pt."account"::text IN ('platform_slot_revenue', 'platform_fee')
        AND (${from ?? null}::timestamptz IS NULL OR pt."createdAt" >= ${from ?? null}::timestamptz)
        AND (${to ?? null}::timestamptz IS NULL OR pt."createdAt" < ${to ?? null}::timestamptz)
    `;
    return { collected: rows[0]?.collected ?? 0n, refunded: rows[0]?.refunded ?? 0n };
  }

  private async ledgerByMonth(
    months: number,
  ): Promise<Map<string, { collected: bigint; refunded: bigint }>> {
    const start = addMonths(monthStartUtc(new Date()), -(months - 1));
    const rows = await this.prisma.$queryRaw<MonthRow[]>`
      SELECT
        to_char(date_trunc('month', pt."createdAt"), 'YYYY-MM') AS month,
        COALESCE(SUM(CASE WHEN pt."direction" = 'credit' THEN pt."amountMinor" ELSE 0 END), 0)::bigint AS collected,
        COALESCE(SUM(CASE WHEN pt."direction" = 'debit'  THEN pt."amountMinor" ELSE 0 END), 0)::bigint AS refunded
      FROM "PaymentTransaction" pt
      WHERE pt."account"::text IN ('platform_slot_revenue', 'platform_fee')
        AND pt."createdAt" >= ${start}
      GROUP BY 1
    `;
    return new Map(
      rows.map((r) => [r.month, { collected: r.collected ?? 0n, refunded: r.refunded ?? 0n }]),
    );
  }

  private async invoicesByMonth(months: number): Promise<Map<string, InvoiceMonthRow>> {
    const start = addMonths(monthStartUtc(new Date()), -(months - 1));
    const rows = await this.prisma.$queryRaw<InvoiceMonthRow[]>`
      SELECT
        to_char(date_trunc('month', i."periodStart"), 'YYYY-MM') AS month,
        COALESCE(SUM(i."totalMinor"), 0)::bigint AS issued,
        COALESCE(SUM(CASE WHEN i."status" = 'paid' THEN i."totalMinor" ELSE 0 END), 0)::bigint AS paid,
        COUNT(*) FILTER (WHERE i."status" = 'paid')::bigint AS paid_count
      FROM "SubscriptionInvoice" i
      WHERE i."periodStart" >= ${start}
        AND i."status" <> 'void'
      GROUP BY 1
    `;
    return new Map(rows.map((r) => [r.month, r]));
  }

  private async slotsByMonth(months: number): Promise<Map<string, SlotMonthRow>> {
    const start = addMonths(monthStartUtc(new Date()), -(months - 1));
    const [sales, expiries] = await Promise.all([
      this.prisma.$queryRaw<SlotMonthRow[]>`
        SELECT
          to_char(date_trunc('month', p."createdAt"), 'YYYY-MM') AS month,
          COALESCE(SUM(p."purchasedCount"), 0)::bigint AS sold,
          COALESCE(SUM(CASE WHEN p."status" <> 'expired' THEN p."amountMinor" ELSE 0 END), 0)::bigint AS amount,
          COALESCE(SUM(CASE WHEN p."status" = 'expired' THEN p."purchasedCount" ELSE 0 END), 0)::bigint AS expired_count
        FROM "ClientSlotPurchase" p
        WHERE p."createdAt" >= ${start}
        GROUP BY 1
      `,
      this.prisma.$queryRaw<Array<{ month: string; expired_count: bigint | null }>>`
        SELECT to_char(date_trunc('month', b."createdAt"), 'YYYY-MM') AS month,
               COUNT(*)::bigint AS expired_count
        FROM "BillingEvent" b
        WHERE b."type" = 'slots_expired'
          AND b."createdAt" >= ${start}
        GROUP BY 1
      `,
    ]);
    const map = new Map<string, SlotMonthRow>(sales.map((r) => [r.month, r]));
    for (const e of expiries) {
      const row = map.get(e.month) ?? { month: e.month, sold: 0n, amount: 0n, expired_count: 0n };
      row.expired_count = (row.expired_count ?? 0n) + (e.expired_count ?? 0n);
      map.set(e.month, row);
    }
    return map;
  }

  // ─────────────── current recurring state ───────────────

  /** MRR today: plan base fee + live paid slots, per subscription. */
  private async recurring() {
    const now = new Date();
    const [subs, activeLenders] = await Promise.all([
      this.prisma.tenantSubscription.findMany({
        include: { plan: true },
        where: { status: { in: ['active', 'past_due', 'grace'] } },
      }),
      this.prisma.tenant.count({ where: { status: 'active' } }),
    ]);

    let mrr = 0n;
    let activePasses = 0;
    let payingLenders = 0;
    for (const s of subs) {
      const unit = s.priceOverrideMinor ?? s.plan.pricePerExtraClientMinor;
      // One pass = one flat monthly fee, however many clients it covers.
      const passLive =
        s.extraSlots > 0 && s.slotsExpireAt ? s.slotsExpireAt.getTime() > now.getTime() : false;
      const base = s.plan.basePriceMinor > 0n ? s.plan.basePriceMinor : 0n;
      const rowTotal = base + (passLive ? unit : 0n);
      mrr += rowTotal;
      if (passLive) activePasses += 1;
      if (rowTotal > 0n) payingLenders += 1;
    }

    return {
      mrrMinor: mrr,
      activePasses,
      payingLenders,
      activeLenders,
      freeLenders: Math.max(activeLenders - payingLenders, 0),
    };
  }

  // ─────────────── public reads ───────────────

  async summary() {
    const now = new Date();
    const thisMonth = monthStartUtc(now);
    const lastMonth = addMonths(thisMonth, -1);
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

    const [
      allTime,
      monthToDate,
      lastMonthTotals,
      todayTotals,
      recurring,
      invoiceAgg,
      monthIntents,
    ] = await Promise.all([
      this.ledgerTotals(),
      this.ledgerTotals(thisMonth),
      this.ledgerTotals(lastMonth, thisMonth),
      this.ledgerTotals(today),
      this.recurring(),
      this.prisma.subscriptionInvoice.groupBy({
        by: ['status'],
        _sum: { totalMinor: true },
        _count: { _all: true },
      }),
      this.prisma.paymentIntent.groupBy({
        by: ['status'],
        where: { createdAt: { gte: thisMonth } },
        _count: { _all: true },
        _sum: { amountMinor: true },
      }),
    ]);

    const byStatus = new Map(
      invoiceAgg.map((row) => [
        row.status,
        { total: row._sum.totalMinor ?? 0n, count: row._count._all },
      ]),
    );
    const outstanding =
      (byStatus.get('open')?.total ?? 0n) + (byStatus.get('past_due')?.total ?? 0n);
    const openInvoices =
      (byStatus.get('open')?.count ?? 0) + (byStatus.get('past_due')?.count ?? 0);
    const overdueCount = byStatus.get('past_due')?.count ?? 0;
    const paidThisMonth = byStatus.get('paid')?.total ?? 0n;

    const intentsThisMonth = monthIntents.reduce((acc, row) => acc + row._count._all, 0);
    const succeededIntents =
      monthIntents.find((row) => row.status === 'succeeded')?._count._all ?? 0;
    const failedIntents =
      (monthIntents.find((row) => row.status === 'failed')?._count._all ?? 0) +
      (monthIntents.find((row) => row.status === 'cancelled')?._count._all ?? 0);

    const momPct =
      lastMonthTotals.collected > 0n
        ? Math.round(
            (Number(monthToDate.collected - lastMonthTotals.collected) /
              Number(lastMonthTotals.collected)) *
              1000,
          ) / 10
        : null;

    return {
      currency: 'ZMW',
      generatedAt: now.toISOString(),
      collected: {
        today: money(todayTotals.collected),
        monthToDate: money(monthToDate.collected),
        lastMonth: money(lastMonthTotals.collected),
        allTime: money(allTime.collected),
        refundsAllTime: money(allTime.refunded),
        netAllTime: money(allTime.collected - allTime.refunded),
        momPct,
      },
      recurring: {
        mrr: money(recurring.mrrMinor),
        arr: money(recurring.mrrMinor * 12n),
        arpa: money(
          recurring.payingLenders > 0 ? recurring.mrrMinor / BigInt(recurring.payingLenders) : 0n,
        ),
        payingLenders: recurring.payingLenders,
        freeLenders: recurring.freeLenders,
        activeLenders: recurring.activeLenders,
        activePasses: recurring.activePasses,
      },
      billed: {
        paid: money(paidThisMonth),
        outstanding: money(outstanding),
        openInvoices,
        overdueInvoices: overdueCount,
      },
      payments: {
        intentsThisMonth,
        succeeded: succeededIntents,
        failed: failedIntents,
        successRatePct: pct(succeededIntents, intentsThisMonth),
      },
    };
  }

  async series(months = 12) {
    const safe = Math.min(Math.max(Math.trunc(months) || 12, 1), 36);
    const keys = monthKeys(safe);
    const [ledger, invoices, slots] = await Promise.all([
      this.ledgerByMonth(safe),
      this.invoicesByMonth(safe),
      this.slotsByMonth(safe),
    ]);

    const rows = keys.map((month) => {
      const cash = ledger.get(month);
      const inv = invoices.get(month);
      const slot = slots.get(month);
      return {
        month,
        collectedMinor: (cash?.collected ?? 0n).toString(),
        collected: minorToKwachaString(cash?.collected ?? 0n),
        refundedMinor: (cash?.refunded ?? 0n).toString(),
        invoiced: minorToKwachaString(inv?.issued ?? 0n),
        invoicesPaid: minorToKwachaString(inv?.paid ?? 0n),
        invoicesPaidCount: Number(inv?.paid_count ?? 0n),
        slotsSold: Number(slot?.sold ?? 0n),
        slotsExpired: Number(slot?.expired_count ?? 0n),
        slotRevenue: minorToKwachaString(slot?.amount ?? 0n),
      };
    });

    const totals = rows.reduce(
      (acc, r) => ({
        collectedMinor: acc.collectedMinor + BigInt(r.collectedMinor),
        slotsSold: acc.slotsSold + r.slotsSold,
        slotsExpired: acc.slotsExpired + r.slotsExpired,
      }),
      { collectedMinor: 0n, slotsSold: 0, slotsExpired: 0 },
    );

    return {
      months: safe,
      rows,
      totals: {
        collected: minorToKwachaString(totals.collectedMinor),
        collectedMinor: totals.collectedMinor.toString(),
        slotsSold: totals.slotsSold,
        slotsExpired: totals.slotsExpired,
      },
    };
  }

  /**
   * Per-lender revenue table. The money aggregate is computed in SQL (one pass
   * over the ledger), then joined to tenants/plans for the requested page — no
   * per-lender query loop.
   */
  async lenders(opts: { limit: number; offset: number; sort: 'collected' | 'recent' }) {
    const limit = Math.min(Math.max(Math.trunc(opts.limit) || 50, 1), 500);
    const offset = Math.max(Math.trunc(opts.offset) || 0, 0);

    const rows = await this.prisma.$queryRaw<LenderRow[]>`
      SELECT i."tenantId" AS "tenantId",
             COALESCE(SUM(CASE WHEN pt."direction" = 'credit' THEN pt."amountMinor" ELSE -pt."amountMinor" END), 0)::bigint AS collected,
             MAX(pt."createdAt") AS last_paid_at,
             COUNT(DISTINCT pt."intentId")::bigint AS payments
      FROM "PaymentTransaction" pt
      JOIN "PaymentIntent" i ON i."id" = pt."intentId"
      WHERE pt."account"::text IN ('platform_slot_revenue', 'platform_fee')
        AND i."tenantId" IS NOT NULL
      GROUP BY i."tenantId"
    `;

    const sorted = [...rows].sort((a, b) => {
      if (opts.sort === 'recent') {
        const at = a.last_paid_at?.getTime() ?? 0;
        const bt = b.last_paid_at?.getTime() ?? 0;
        return bt - at;
      }
      return Number((b.collected ?? 0n) - (a.collected ?? 0n));
    });
    const page = sorted.slice(offset, offset + limit);
    const ids = page.map((r) => r.tenantId);

    const [tenants, subs] = await Promise.all([
      this.prisma.tenant.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, status: true, type: true },
      }),
      this.prisma.tenantSubscription.findMany({
        where: { tenantId: { in: ids } },
        include: { plan: true },
      }),
    ]);
    const tenantById = new Map(tenants.map((t) => [t.id, t]));
    const subById = new Map(subs.map((s) => [s.tenantId, s]));
    const now = new Date();

    return {
      total: sorted.length,
      limit,
      offset,
      items: page.map((r) => {
        const tenant = tenantById.get(r.tenantId);
        const sub = subById.get(r.tenantId);
        const passLive =
          sub?.extraSlots && sub.slotsExpireAt
            ? sub.slotsExpireAt.getTime() > now.getTime()
            : false;
        const unit = sub ? (sub.priceOverrideMinor ?? sub.plan.pricePerExtraClientMinor) : 0n;
        const monthly = sub
          ? (sub.plan.basePriceMinor > 0n ? sub.plan.basePriceMinor : 0n) + (passLive ? unit : 0n)
          : 0n;
        return {
          tenantId: r.tenantId,
          name: tenant?.name ?? 'Unknown lender',
          type: tenant?.type ?? null,
          status: tenant?.status ?? null,
          plan: sub?.plan.name ?? 'Free',
          monthly: minorToKwachaString(monthly),
          monthlyMinor: monthly.toString(),
          passActive: passLive,
          lifetime: minorToKwachaString(r.collected ?? 0n),
          lifetimeMinor: (r.collected ?? 0n).toString(),
          payments: Number(r.payments ?? 0n),
          lastPaymentAt: r.last_paid_at,
        };
      }),
    };
  }

  /** CSV export of the lender revenue table. Audited — this leaves the system. */
  async exportCsv(actorId: string, ip?: string, userAgent?: string) {
    const table = await this.lenders({ limit: 500, offset: 0, sort: 'collected' });
    // CSV cells are always strings; anything else is serialised deliberately
    // rather than relying on `String(object)`.
    const esc = (v: unknown) => {
      const text =
        typeof v === 'string'
          ? v
          : typeof v === 'number' || typeof v === 'bigint'
            ? String(v)
            : v == null
              ? ''
              : JSON.stringify(v);
      return `"${text.replace(/"/g, '""')}"`;
    };
    const header = [
      'Lender',
      'Status',
      'Plan',
      'Monthly (ZMW)',
      'Paid slots',
      'Lifetime collected (ZMW)',
      'Payments',
      'Last payment',
    ];
    const lines = table.items.map((r) =>
      [
        r.name,
        r.status ?? '',
        r.plan,
        r.monthly,
        r.passActive ? 'active' : '',
        r.lifetime,
        r.payments,
        r.lastPaymentAt ? new Date(r.lastPaymentAt).toISOString().slice(0, 10) : '',
      ]
        .map(esc)
        .join(','),
    );

    await this.audit.record({
      actorId,
      action: 'revenue.export',
      entity: 'Revenue',
      diff: { rows: lines.length, scope: 'lenders' },
      ip,
      userAgent,
    });

    return [header.map(esc).join(','), ...lines].join('\r\n');
  }
}
