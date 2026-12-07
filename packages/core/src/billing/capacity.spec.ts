import {
  DEFAULT_BILLING_PLAN,
  capacityStatus,
  clientPassActive,
  clientPassPrice,
  passExpiry,
  trialClients,
  validateBillingPlan,
  type BillingPlanShape,
  type SubscriptionShape,
} from './capacity';

const plan: BillingPlanShape = DEFAULT_BILLING_PLAN;

const sub = (over: Partial<SubscriptionShape> = {}): SubscriptionShape => ({
  status: 'active',
  includedClientsOverride: null,
  priceOverrideMinor: null,
  extraSlots: 0,
  slotsExpireAt: null,
  ...over,
});

const soon = new Date(Date.now() + 10 * 86_400_000); // 10 days out
const past = new Date(Date.now() - 10 * 86_400_000);

describe('client access — 3 free clients, then a monthly unlimited pass', () => {
  it('grants 3 free clients before a pass is needed', () => {
    expect(trialClients(plan, sub())).toBe(3);
    const s = capacityStatus(plan, sub(), 2);
    expect(s.canAdd).toBe(true);
    expect(s.freeRemaining).toBe(1);
    expect(s.passActive).toBe(false);
    expect(s.unitPriceMinor).toBe('10000'); // K100 pass
  });

  it('the trial is one-time: 3 clients used blocks the 4th', () => {
    const s = capacityStatus(plan, sub(), 3);
    expect(s.atLimit).toBe(true);
    expect(s.canAdd).toBe(false);
    expect(s.freeRemaining).toBe(0);
    expect(s.passActive).toBe(false);
  });

  it('a live pass makes inviting unlimited, at any client count', () => {
    const live = sub({ extraSlots: 1, slotsExpireAt: soon });
    expect(clientPassActive(live)).toBe(true);
    for (const used of [3, 4, 40, 400, 4000]) {
      const s = capacityStatus(plan, live, used);
      expect(s.canAdd).toBe(true);
      expect(s.atLimit).toBe(false);
      expect(s.passActive).toBe(true);
      // The trial is spent; the pass is what allows the addition.
      expect(s.freeRemaining).toBe(0);
    }
  });

  it('the pass has no client cap — 50 clients still add the 51st', () => {
    const live = sub({ extraSlots: 1, slotsExpireAt: soon });
    expect(capacityStatus(plan, live, 50).canAdd).toBe(true);
  });

  it('a lapsed pass closes the gate again; existing clients are untouched', () => {
    const lapsed = sub({ extraSlots: 1, slotsExpireAt: past });
    expect(clientPassActive(lapsed)).toBe(false);
    const s = capacityStatus(plan, lapsed, 12);
    expect(s.canAdd).toBe(false);
    expect(s.atLimit).toBe(true);
    expect(s.passExpiresAt).toBeNull();
  });

  it('platform-admin overrides win (promotions)', () => {
    const promo = sub({ includedClientsOverride: 10, priceOverrideMinor: 5000n });
    expect(trialClients(plan, promo)).toBe(10);
    expect(clientPassPrice(plan, promo)).toBe(5000n);
    expect(capacityStatus(plan, promo, 7).canAdd).toBe(true);
    expect(capacityStatus(plan, promo, 10).atLimit).toBe(true);
  });

  it('hard-blocked status pauses everything, pass or not', () => {
    for (const status of ['suspended', 'cancelled']) {
      const s = capacityStatus(
        plan,
        sub({ status, extraSlots: 1, slotsExpireAt: soon }),
        0,
      );
      expect(s.blocked).toBe(true);
      expect(s.canAdd).toBe(false);
      expect(s.passActive).toBe(false);
    }
  });

  it('over-trial tenants report 0 free, never negative', () => {
    const s = capacityStatus(plan, sub(), 9);
    expect(s.freeRemaining).toBe(0);
    expect(s.atLimit).toBe(true);
  });

  it('passExpiry is one calendar month, clamped', () => {
    const jan31 = new Date(Date.UTC(2026, 0, 31, 12, 0, 0));
    expect(passExpiry(jan31).toISOString()).toBe(
      new Date(Date.UTC(2026, 1, 28, 12, 0, 0)).toISOString(),
    );
    const dec15 = new Date(Date.UTC(2026, 11, 15, 8, 30, 0));
    expect(passExpiry(dec15).toISOString()).toBe(
      new Date(Date.UTC(2027, 0, 15, 8, 30, 0)).toISOString(),
    );
  });

  it('validateBillingPlan rejects bad shapes', () => {
    expect(() => validateBillingPlan(plan)).not.toThrow();
    expect(() => validateBillingPlan({ ...plan, includedClients: -1 })).toThrow();
    expect(() => validateBillingPlan({ ...plan, pricePerExtraClientMinor: -1n })).toThrow();
    expect(() => validateBillingPlan({ ...plan, interval: 'weekly' })).toThrow();
  });
});
