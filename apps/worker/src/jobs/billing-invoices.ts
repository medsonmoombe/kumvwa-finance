import { PrismaClient } from '@prisma/client';

import { logger } from '../logger';

const prisma = new PrismaClient();

/** Days a lender has to settle a monthly invoice before it reads as overdue. */
const PAYMENT_TERM_DAYS = 14;

/** Days an overdue invoice may stay unpaid before the subscription suspends. */
const GRACE_DAYS = 7;

function monthStartUtc(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

function nextMonthStartUtc(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
}

function invoiceNumber(periodStart: Date, tenantId: string): string {
  const yyyy = periodStart.getUTCFullYear();
  const mm = String(periodStart.getUTCMonth() + 1).padStart(2, '0');
  return `INV-${yyyy}-${mm}-${tenantId.slice(-6).toUpperCase()}`;
}

/**
 * Issues one invoice per lender per calendar month for the plan's flat base
 * fee. The monthly client pass is NOT billed here: it is prepaid through the
 * payments rail when the lender buys it, so invoicing it again would charge
 * twice.
 *
 * Idempotent by `@@unique([tenantId, periodStart])` — the job runs on every
 * worker tick, so the unique index (not a "have I run?" flag) is what stops a
 * lender being billed twice. Plans without a base fee are skipped: an invoice
 * for K0 is noise, not a bill.
 */
export async function processBillingInvoices(): Promise<void> {
  const now = new Date();
  const periodStart = monthStartUtc(now);
  const periodEnd = nextMonthStartUtc(now);

  const subs = await prisma.tenantSubscription.findMany({
    where: { status: { in: ['active', 'past_due', 'grace'] } },
    include: { plan: true },
  });

  let issued = 0;
  for (const sub of subs) {
    const base = sub.plan.basePriceMinor > 0n ? sub.plan.basePriceMinor : 0n;
    if (base <= 0n) continue;

    const existing = await prisma.subscriptionInvoice.findUnique({
      where: { tenantId_periodStart: { tenantId: sub.tenantId, periodStart } },
      select: { id: true },
    });
    if (existing) continue;

    try {
      await prisma.subscriptionInvoice.create({
        data: {
          number: invoiceNumber(periodStart, sub.tenantId),
          tenantId: sub.tenantId,
          planId: sub.planId,
          periodStart,
          periodEnd,
          baseAmountMinor: base,
          slotAmountMinor: 0n,
          totalMinor: base,
          status: 'open',
          dueAt: new Date(now.getTime() + PAYMENT_TERM_DAYS * 24 * 60 * 60 * 1000),
          lines: {
            plan: sub.plan.name,
            planKey: sub.plan.key,
            baseAmountMinor: base.toString(),
            slotAmountMinor: '0',
          },
        },
      });
      issued += 1;
    } catch (error) {
      // A concurrent worker issued the same invoice first — the unique index
      // won the race, nothing to do.
      if ((error as { code?: string }).code !== 'P2002') throw error;
    }
  }

  const overdue = await prisma.subscriptionInvoice.updateMany({
    where: { status: 'open', dueAt: { lt: now } },
    data: { status: 'past_due' },
  });

  // Dunning: a bill that is still unpaid after the grace window suspends the
  // subscription, which the capacity gate then reads as `blocked`. Existing
  // clients and loans are untouched — only new capacity stops.
  const cutoff = new Date(now.getTime() - GRACE_DAYS * 24 * 60 * 60 * 1000);
  const stale = await prisma.subscriptionInvoice.findMany({
    where: { status: 'past_due', dueAt: { lt: cutoff } },
    select: { tenantId: true, number: true },
    distinct: ['tenantId'],
  });
  let suspended = 0;
  for (const row of stale) {
    const res = await prisma.tenantSubscription.updateMany({
      where: { tenantId: row.tenantId, status: { in: ['active', 'past_due', 'grace'] } },
      data: { status: 'suspended' },
    });
    if (res.count === 0) continue;
    await prisma.billingEvent.create({
      data: {
        tenantId: row.tenantId,
        type: 'suspend',
        fromValue: { status: 'past_due' },
        toValue: { status: 'suspended' },
        note: `Auto-suspended: invoice ${row.number} unpaid ${GRACE_DAYS} days after the due date`,
      },
    });
    suspended += 1;
  }

  if (issued > 0 || overdue.count > 0 || suspended > 0) {
    logger.info(
      `billing: ${issued} invoice(s) issued for ${periodStart.toISOString().slice(0, 7)}, ` +
        `${overdue.count} marked past due, ${suspended} subscription(s) suspended`,
    );
  }
}
