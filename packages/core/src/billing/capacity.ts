/**
 * Client-access billing rules (platform-wide).
 *
 * Every lender gets the first N clients FREE (default 3) — a ONE-TIME trial, it
 * never refills. Once those are used, adding a client is blocked until the
 * lender buys a monthly CLIENT PASS: one flat fee (default K100) buys a
 * calendar month of UNLIMITED clients, however many they invite in it. When the
 * pass lapses the trial floor applies again (and is already spent), so they
 * must renew to add more.
 *
 * Existing clients are never removed by any of this: a pass only gates NEW
 * additions, it never shrinks a lender's book.
 *
 * Money rule (platform): all amounts are integer MINOR units (ngwee).
 * This file is pure — no DB, no clock — so API, console and tests agree.
 *
 * Naming note: `extraSlots` / `slotsExpireAt` on the subscription row predate
 * the pass rule. `extraSlots` is now a pass marker (>= 1 while a pass is held)
 * and `slotsExpireAt` is the pass expiry. They are kept as-is so the stored
 * history (and the purchases table) needs no migration.
 */

/** A pricing plan. `includedClients` is the free trial; the rest is a pass. */
export interface BillingPlanShape {
  key: string;
  name: string;
  /** Clients covered FREE, once, before a pass is needed (>= 0). */
  includedClients: number;
  /** Monthly price of the unlimited-client pass, in ngwee. */
  pricePerExtraClientMinor: bigint;
  /** Interval label — only 'monthly' is implemented today. */
  interval: string;
  active: boolean;
}

/** A lender's subscription state, as stored on the tenant. */
export interface SubscriptionShape {
  /** active | past_due | grace | suspended | cancelled */
  status: string;
  /** Platform-admin override of the free trial size (promotions). */
  includedClientsOverride: number | null;
  /** Platform-admin override of the pass price (promotions). */
  priceOverrideMinor: bigint | null;
  /** Pass marker: >= 1 while the lender holds a pass. */
  extraSlots: number;
  /** When the pass lapses. null = no pass on record. */
  slotsExpireAt: Date | null;
}

/** A tenant with no subscription row yet behaves like the free plan. */
export const DEFAULT_BILLING_PLAN: BillingPlanShape = {
  key: 'free',
  name: 'Free',
  includedClients: 3,
  pricePerExtraClientMinor: 10_000n, // K100.00 / month for unlimited clients
  interval: 'monthly',
  active: true,
};

/** Statuses that still grant lending. Others are hard-blocked. */
const CAPACITY_GRANTING_STATUSES = new Set(['active', 'past_due', 'grace']);

/**
 * True while the lender holds a live pass: a granted subscription status, a
 * pass on record and an expiry still in the future.
 */
export function clientPassActive(
  sub: SubscriptionShape,
  now: Date = new Date(),
): boolean {
  if (!CAPACITY_GRANTING_STATUSES.has(sub.status)) return false;
  if (sub.extraSlots <= 0) return false;
  if (sub.slotsExpireAt === null) return false;
  return sub.slotsExpireAt.getTime() > now.getTime();
}

/** Free clients the lender gets before a pass is needed (override wins). */
export function trialClients(
  plan: BillingPlanShape,
  sub: SubscriptionShape,
): number {
  return Math.max(sub.includedClientsOverride ?? plan.includedClients, 0);
}

/** Effective price of one monthly pass (override wins over the plan). */
export function clientPassPrice(
  plan: BillingPlanShape,
  sub: SubscriptionShape,
): bigint {
  return sub.priceOverrideMinor ?? plan.pricePerExtraClientMinor;
}

export interface CapacityStatus {
  /** Clients the free trial covers (one-time). */
  trialClients: number;
  /** Clients the lender currently holds. */
  used: number;
  /** Free trial clients still available (0 once the trial is spent). */
  freeRemaining: number;
  /** True when another client may be added right now. */
  canAdd: boolean;
  /** True when the trial is spent and no pass is live — the paywall. */
  atLimit: boolean;
  /** True when the subscription is hard-blocked (suspended/cancelled). */
  blocked: boolean;
  /** True while an unlimited-client pass is live. */
  passActive: boolean;
  /** When the live pass lapses (ISO or null). */
  passExpiresAt: string | null;
  /** Monthly pass price, in ngwee. */
  unitPriceMinor: string;
}

/**
 * The one function the API guard, the console usage banner and the mobile gate
 * all read. Pure so every layer renders the same numbers.
 */
export function capacityStatus(
  plan: BillingPlanShape,
  sub: SubscriptionShape,
  used: number,
  now: Date = new Date(),
): CapacityStatus {
  const blocked = !CAPACITY_GRANTING_STATUSES.has(sub.status);
  const trial = trialClients(plan, sub);
  const safeUsed = Math.max(used, 0);
  const passActive = clientPassActive(sub, now);
  const trialSpent = safeUsed >= trial;
  const canAdd = !blocked && (passActive || !trialSpent);

  return {
    trialClients: trial,
    used: safeUsed,
    freeRemaining: Math.max(trial - safeUsed, 0),
    canAdd,
    atLimit: !blocked && !passActive && trialSpent,
    blocked,
    passActive,
    passExpiresAt: passActive ? sub.slotsExpireAt!.toISOString() : null,
    unitPriceMinor: clientPassPrice(plan, sub).toString(),
  };
}

/** Validates a plan before it can be published. Throws with a reason. */
export function validateBillingPlan(plan: BillingPlanShape): void {
  if (!plan.key || typeof plan.key !== 'string') {
    throw new Error('Plan key is required');
  }
  if (!plan.name || typeof plan.name !== 'string') {
    throw new Error('Plan name is required');
  }
  if (!Number.isInteger(plan.includedClients) || plan.includedClients < 0) {
    throw new Error('includedClients must be a non-negative integer');
  }
  if (plan.pricePerExtraClientMinor < 0n) {
    throw new Error('pricePerExtraClientMinor must not be negative');
  }
  if (plan.interval !== 'monthly') {
    throw new Error('Only the monthly interval is supported');
  }
}

/**
 * When a pass bought/started at `start` lapses. One calendar month, clamped to
 * the last day of the target month (31 Jan + 1mo → 28/29 Feb), matching
 * `addMonthsUtc` in @kumvwa/core/loans.
 */
export function passExpiry(start: Date, months = 1): Date {
  const targetMonth = start.getUTCMonth() + months;
  const year = start.getUTCFullYear() + Math.floor(targetMonth / 12);
  const month = ((targetMonth % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(start.getUTCDate(), lastDay);
  return new Date(
    Date.UTC(
      year,
      month,
      day,
      start.getUTCHours(),
      start.getUTCMinutes(),
      start.getUTCSeconds(),
      start.getUTCMilliseconds(),
    ),
  );
}
