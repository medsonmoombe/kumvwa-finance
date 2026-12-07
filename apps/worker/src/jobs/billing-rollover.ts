import { PrismaClient } from '@prisma/client';

import { logger } from '../logger';

const prisma = new PrismaClient();

/**
 * The client pass runs on a one-month window. This sweep expires lapsed pass
 * purchases and clears the pass marker on the subscription, so the lender's
 * next invite is refused exactly when the month ends unless they renew.
 *
 * Existing clients are never removed — the pass only gates NEW additions.
 * Idempotent, so it is safe on every tick.
 */
export async function processBillingExpiry(): Promise<void> {
  const now = new Date();

  const expiredPurchases = await prisma.clientSlotPurchase.updateMany({
    where: { status: 'active', periodEnd: { lt: now } },
    data: { status: 'expired' },
  });

  const subs = await prisma.tenantSubscription.findMany({
    where: { extraSlots: { gt: 0 }, slotsExpireAt: { lt: now } },
    select: { id: true, tenantId: true, extraSlots: true, slotsExpireAt: true },
  });

  let reset = 0;
  for (const sub of subs) {
    await prisma.$transaction(async (tx) => {
      // Guarded on the current expiry so a concurrent top-up can't be erased.
      const res = await tx.tenantSubscription.updateMany({
        where: { id: sub.id, slotsExpireAt: sub.slotsExpireAt },
        data: { extraSlots: 0, slotsExpireAt: null },
      });
      if (res.count === 0) return;
      await tx.billingEvent.create({
        data: {
          tenantId: sub.tenantId,
          type: 'pass_expired',
          fromValue: { extraSlots: sub.extraSlots },
          toValue: { extraSlots: 0 },
          note: 'Monthly client pass lapsed',
        },
      });
      reset += 1;
    });
  }

  if (expiredPurchases.count > 0 || reset > 0) {
    logger.info(
      `billing: ${expiredPurchases.count} pass purchases expired, ` +
        `${reset} subscriptions back to the free trial`,
    );
  }
}
