import { bpsOf } from '../money';
import type { Ngwee } from '../money';

/**
 * What the rail charges to move money, per direction.
 *
 * Kumvwa takes NO margin on a loan: this fee is the provider's tariff, passed
 * through at cost, deducted from the lender's wallet, and disclosed to both the
 * lender and the borrower. It is never platform revenue.
 *
 * Rates are basis points (150 = 1.5%). `maxMinor = 0n` means "no cap". A flat
 * `fixedMinor` is added after the percentage, which is how Lipila's published
 * schedules are shaped.
 */
export interface RailFeeSchedule {
  bps: number;
  fixedMinor: Ngwee;
  /** Floor, applied after rounding. 0n = none. */
  minMinor?: Ngwee;
  /** Ceiling. 0n = none. */
  maxMinor?: Ngwee;
}

export interface RailFeeTable {
  collection: RailFeeSchedule;
  disbursement: RailFeeSchedule;
}

/**
 * Indicative Lipila tariff. These are DEFAULTS, not a quote — every value is
 * overridable through env (LIPILA_FEE_*) without a code change, because the
 * real numbers come from the Lipila contract and must never be guessed at
 * silently in a live deployment.
 */
export const DEFAULT_LIPILA_FEES: RailFeeTable = {
  collection: { bps: 150, fixedMinor: 0n, minMinor: 0n, maxMinor: 0n },
  disbursement: { bps: 150, fixedMinor: 50n, minMinor: 0n, maxMinor: 0n },
};

const MAX_BPS = 10_000; // 100% — anything above is a config error, not a tariff

/**
 * The fee, in ngwee, for moving `amountMinor` over a rail.
 *
 * Refuses a nonsensical schedule instead of quietly charging a borrower 300%:
 * a bad fee config must fail loudly, because the number is deducted from
 * somebody's money.
 */
export function railFeeMinor(
  amountMinor: Ngwee,
  schedule: RailFeeSchedule,
): Ngwee {
  if (amountMinor < 0n) throw new Error('amountMinor must not be negative');
  const { bps, fixedMinor, minMinor = 0n, maxMinor = 0n } = schedule;
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_BPS) {
    throw new Error('fee bps must be an integer 0..10000');
  }
  if (fixedMinor < 0n || minMinor < 0n || maxMinor < 0n) {
    throw new Error('fee amounts must not be negative');
  }

  let fee = bpsOf(amountMinor, bps) + fixedMinor;
  if (minMinor > 0n && fee < minMinor) fee = minMinor;
  if (maxMinor > 0n && fee > maxMinor) fee = maxMinor;
  // Never charge more than is being moved: a fee larger than the amount is a
  // misconfiguration, and it would make the recipient's net negative.
  if (fee > amountMinor) fee = amountMinor;
  return fee;
}
