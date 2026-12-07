import {
  distributeInterest,
  interestPaidOnInstallment,
  nominalInterestMinor,
  remainingInterestMinor,
} from './interest';

describe('remainingInterestMinor', () => {
  it('is the contracted interest while nothing is booked', () => {
    expect(remainingInterestMinor(30_000n, 0n)).toBe(30_000n);
  });

  it('shrinks by what earlier rows already booked', () => {
    expect(remainingInterestMinor(30_000n, 15_000n)).toBe(15_000n);
  });

  it('is zero once the loan is fully recognised', () => {
    expect(remainingInterestMinor(30_000n, 30_000n)).toBe(0n);
  });

  // Historical rows can over-book (the rollover double count). The cap must
  // clamp to zero rather than hand back a negative allowance.
  it('never goes negative when more was booked than contracted', () => {
    expect(remainingInterestMinor(30_000n, 41_539n)).toBe(0n);
  });
});

describe('nominalInterestMinor', () => {
  it('is totalDue minus principal minus fee', () => {
    expect(nominalInterestMinor(120_000n, 100_000n, 5_000n)).toBe(15_000n);
  });
  it('never goes negative', () => {
    expect(nominalInterestMinor(1_000n, 2_000n, 0n)).toBe(0n);
  });
});

describe('distributeInterest', () => {
  it('sums exactly to the interest, last row absorbing rounding', () => {
    const parts = distributeInterest([40_000n, 40_000n, 40_000n], 15_001n);
    expect(parts.reduce((s, x) => s + x, 0n)).toBe(15_001n);
  });

  it('is proportional to installment size', () => {
    const parts = distributeInterest([100n, 300n], 400n);
    expect(parts).toEqual([100n, 300n]);
  });

  it('handles a bullet loan (single installment) as all interest', () => {
    expect(distributeInterest([120_000n], 15_000n)).toEqual([15_000n]);
  });

  it('returns zeros when there is no interest', () => {
    expect(distributeInterest([1n, 1n], 0n)).toEqual([0n, 0n]);
  });
});

describe('interestPaidOnInstallment', () => {
  it('is pro-rata and floors', () => {
    // 15_000 interest over a 40_000 installment, half paid => 7_500
    expect(interestPaidOnInstallment(15_000n, 20_000n, 40_000n)).toBe(7_500n);
  });
  it('caps at the interest charged when fully paid', () => {
    expect(interestPaidOnInstallment(15_000n, 40_000n, 40_000n)).toBe(15_000n);
    expect(interestPaidOnInstallment(15_000n, 99_999n, 40_000n)).toBe(15_000n);
  });
  it('is zero with nothing paid', () => {
    expect(interestPaidOnInstallment(15_000n, 0n, 40_000n)).toBe(0n);
  });
});
