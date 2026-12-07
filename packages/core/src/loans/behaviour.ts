import {
  combinePerformance,
  repaymentPerformance,
  type PerformanceInstallment,
} from './performance';

/**
 * Kumvwa-360's borrower behaviour score.
 *
 * This is PLATFORM data. It is computed across every lender a person borrows
 * from, and it exists for the owner of the platform — never for a lender,
 * whose view is deliberately limited to its own link. Keeping the rule here,
 * pure and deterministic, means the number can be explained and tested rather
 * than emerging from a black box.
 *
 * Three judged components, each 0–100:
 *  - ON TIME   — share of installments settled on time (55%)
 *  - COMPLETION — cleared vs defaulted loans among those that closed (25%)
 *  - CURRENT    — no arrears now, falling with each overdue installment (20%)
 *
 * A borrower with no loan history is UNRATED, not 0: a zero would read as a
 * bad record and would be indistinguishable from a genuine default.
 */

export interface BorrowerLoanHistory {
  status: string;
  termCount: number;
  installments: readonly PerformanceInstallment[];
}

export type BorrowerBand = 'unrated' | 'poor' | 'fair' | 'good' | 'excellent';

export interface BorrowerBehaviour {
  /** 0–100. Meaningless when [band] is 'unrated'. */
  score: number;
  band: BorrowerBand;
  /** Each judged component, 0–100. Exposed so the score can be explained. */
  factors: { onTime: number; completion: number; current: number };
  stats: {
    loans: number;
    activeLoans: number;
    clearedLoans: number;
    defaultedLoans: number;
    overdueNow: number;
    settledInstallments: number;
    onTimeRate: number;
    hasHistory: boolean;
  };
}

const W_ON_TIME = 0.55;
const W_COMPLETION = 0.25;
const W_CURRENT = 0.2;

/** Arrears cost this much per overdue installment, to a floor of zero. */
const OVERDUE_PENALTY = 30;

/** Completion of loan-free history sits mid-scale: it is neither proven nor failed. */
const NO_CLOSED_HISTORY = 50;

export function scoreBorrower(
  loans: readonly BorrowerLoanHistory[],
): BorrowerBehaviour {
  const performance = combinePerformance(
    loans.map((l) => repaymentPerformance(l.installments, l.termCount)),
  );

  const clearedLoans = loans.filter((l) => l.status === 'cleared').length;
  const defaultedLoans = loans.filter((l) => l.status === 'defaulted').length;
  const activeLoans = loans.filter(
    (l) => l.status === 'active' || l.status === 'overdue',
  ).length;
  const closed = clearedLoans + defaultedLoans;

  const completion =
    closed === 0 ? NO_CLOSED_HISTORY : round1((clearedLoans * 100) / closed);
  const current = Math.max(
    0,
    100 - OVERDUE_PENALTY * performance.overdueNow,
  );
  const onTime = performance.onTimeRate;

  const stats = {
    loans: loans.length,
    activeLoans,
    clearedLoans,
    defaultedLoans,
    overdueNow: performance.overdueNow,
    settledInstallments: performance.settled,
    onTimeRate: round1(onTime),
    hasHistory: performance.hasHistory,
  };

  if (!performance.hasHistory) {
    return {
      score: 0,
      band: 'unrated',
      factors: { onTime: 0, completion: round1(completion), current: round1(current) },
      stats,
    };
  }

  const score = Math.round(
    W_ON_TIME * onTime + W_COMPLETION * completion + W_CURRENT * current,
  );

  return {
    score: Math.max(0, Math.min(100, score)),
    band: bandOf(score),
    factors: {
      onTime: round1(onTime),
      completion: round1(completion),
      current: round1(current),
    },
    stats,
  };
}

function bandOf(score: number): BorrowerBand {
  if (score >= 85) return 'excellent';
  if (score >= 70) return 'good';
  if (score >= 50) return 'fair';
  return 'poor';
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
