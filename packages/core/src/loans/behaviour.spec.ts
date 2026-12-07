import { scoreBorrower, type BorrowerLoanHistory } from './behaviour';
import type { PerformanceInstallment } from './performance';

const due = (day: number) => new Date(Date.UTC(2026, 0, day));

function installment(
  seq: number,
  dueDate: Date,
  paidAt: Date | null,
  amount = 100_00n,
): PerformanceInstallment {
  return {
    seq,
    dueDate,
    amountMinor: amount,
    paidAmountMinor: paidAt ? amount : 0n,
    penaltyMinor: 0n,
    paidAt,
  };
}

function loan(
  status: string,
  installments: PerformanceInstallment[],
  termCount = installments.length,
): BorrowerLoanHistory {
  return { status, termCount, installments };
}

describe('scoreBorrower', () => {
  it('is UNRATED, not zero, when there is no history to judge', () => {
    const result = scoreBorrower([]);
    expect(result.band).toBe('unrated');
    expect(result.score).toBe(0);
    expect(result.stats.hasHistory).toBe(false);
  });

  it('rewards a borrower who settles everything on time', () => {
    const result = scoreBorrower([
      loan('cleared', [
        installment(1, due(5), due(4)),
        installment(2, due(10), due(10)),
      ]),
    ]);
    expect(result.band).toBe('excellent');
    expect(result.factors.onTime).toBe(100);
    expect(result.factors.completion).toBe(100);
    expect(result.factors.current).toBe(100);
    expect(result.score).toBe(100);
  });

  it('scores a late payer below an on-time one', () => {
    const onTime = scoreBorrower([
      loan('cleared', [installment(1, due(5), due(5))]),
    ]);
    const late = scoreBorrower([
      loan('cleared', [installment(1, due(5), due(20))]),
    ]);
    expect(late.factors.onTime).toBe(0);
    expect(late.score).toBeLessThan(onTime.score);
  });

  it('docks the score for arrears still outstanding', () => {
    const result = scoreBorrower([
      loan('overdue', [
        installment(1, due(5), due(5)),
        installment(2, due(10), null),
      ]),
    ]);
    expect(result.stats.overdueNow).toBe(1);
    expect(result.factors.current).toBe(70);
    expect(result.band).not.toBe('excellent');
  });

  it('counts a default against completion of the book', () => {
    const result = scoreBorrower([
      loan('cleared', [installment(1, due(5), due(5))]),
      loan('defaulted', [installment(1, due(5), null)]),
    ]);
    expect(result.stats.defaultedLoans).toBe(1);
    expect(result.factors.completion).toBe(50);
  });

  it('never returns a score outside 0–100', () => {
    const result = scoreBorrower([
      loan('defaulted', [
        installment(1, due(1), null),
        installment(2, due(2), null),
        installment(3, due(3), null),
      ]),
    ]);
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(100);
  });
});
