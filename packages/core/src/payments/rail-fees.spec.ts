import { railFeeMinor, DEFAULT_LIPILA_FEES } from './rail-fees';

describe('railFeeMinor', () => {
  it('charges bps plus the flat amount, in minor units', () => {
    // K190.00 at 1.5% = K2.85, plus the K0.50 flat = K3.35.
    expect(railFeeMinor(19_000n, DEFAULT_LIPILA_FEES.disbursement)).toBe(335n);
  });

  it('charges no flat amount on a collection by default', () => {
    // K100.00 at 1.5% = K1.50.
    expect(railFeeMinor(10_000n, DEFAULT_LIPILA_FEES.collection)).toBe(150n);
  });

  it('rounds to the nearest ngwee, exactly like every other platform rate', () => {
    // bpsOf is half-up platform-wide, so the rail fee uses the same rule as the
    // origination fee rather than introducing a second rounding convention.
    expect(railFeeMinor(1n, { bps: 100, fixedMinor: 0n })).toBe(0n);
    // 1.5% of 101 = 1.515 → 2 (half-up).
    expect(railFeeMinor(101n, { bps: 150, fixedMinor: 0n })).toBe(2n);
    // 1.5% of 100 = exactly 1.5 → 2 (half-up).
    expect(railFeeMinor(100n, { bps: 150, fixedMinor: 0n })).toBe(2n);
  });

  it('honours a floor and a ceiling', () => {
    expect(
      railFeeMinor(1_000n, { bps: 0, fixedMinor: 0n, minMinor: 50n }),
    ).toBe(50n);
    expect(
      railFeeMinor(100_000n, { bps: 500, fixedMinor: 0n, maxMinor: 300n }),
    ).toBe(300n);
  });

  it('never charges more than the amount being moved', () => {
    // A fee larger than the transfer would make the net negative.
    expect(railFeeMinor(100n, { bps: 0, fixedMinor: 500n })).toBe(100n);
  });

  it('refuses a nonsensical schedule instead of charging it', () => {
    expect(() => railFeeMinor(1_000n, { bps: 10_001, fixedMinor: 0n })).toThrow();
    expect(() => railFeeMinor(1_000n, { bps: -1, fixedMinor: 0n })).toThrow();
    expect(() => railFeeMinor(1_000n, { bps: 150, fixedMinor: -1n })).toThrow();
    expect(() => railFeeMinor(-1n, { bps: 100, fixedMinor: 0n })).toThrow();
  });

  it('is zero when the rail charges nothing', () => {
    expect(railFeeMinor(50_000n, { bps: 0, fixedMinor: 0n })).toBe(0n);
  });
});
