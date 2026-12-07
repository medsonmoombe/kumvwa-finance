import { HttpException, HttpStatus } from '@nestjs/common';

import { asAudit, asPrisma, auditMock } from '../../testing/mocks';
import { BillingService } from './billing.service';

const freePlan = {
  id: 'p1',
  key: 'free',
  name: 'Free',
  includedClients: 3,
  pricePerExtraClientMinor: 10_000n, // K100 pass
  interval: 'monthly',
  active: true,
  isDefault: true,
};

function setup(
  overrides: {
    sub?: Record<string, unknown> | null;
    used?: number;
    plan?: typeof freePlan | null;
    planLookup?: typeof freePlan | null;
  } = {},
) {
  const prisma = {
    tenantSubscription: {
      findUnique: jest.fn().mockResolvedValue(overrides.sub === undefined ? null : overrides.sub),
    },
    clientLenderLink: {
      count: jest.fn().mockResolvedValue(overrides.used ?? 0),
    },
    billingPlan: {
      // No subscription → the platform default plan.
      findFirst: jest
        .fn()
        .mockResolvedValue(overrides.plan === undefined ? freePlan : overrides.plan),
      // Has a subscription → its plan by id.
      findUnique: jest
        .fn()
        .mockResolvedValue(overrides.planLookup === undefined ? freePlan : overrides.planLookup),
    },
  };
  const svc = new BillingService(asPrisma(prisma), asAudit(auditMock()));
  return { svc, prisma };
}

/** A subscription holding a live pass (`extraSlots` is the pass marker). */
const withPass = (over: Record<string, unknown> = {}) => ({
  id: 'sub1',
  planId: 'p1',
  status: 'active',
  includedClientsOverride: null,
  priceOverrideMinor: null,
  extraSlots: 1,
  slotsExpireAt: new Date(Date.now() + 10 * 86_400_000),
  ...over,
});

async function expectThrown(p: Promise<unknown>, status: number) {
  try {
    await p;
    throw new Error('expected a rejection');
  } catch (e) {
    expect(e).toBeInstanceOf(HttpException);
    expect((e as HttpException).getStatus()).toBe(status);
    return (e as HttpException).getResponse() as Record<string, unknown>;
  }
}

describe('BillingService.assertCanAddClient (3 free clients, then a monthly pass)', () => {
  it('allows clients while the free trial lasts', async () => {
    const { svc } = setup({ used: 0 });
    await expect(svc.assertCanAddClient('t1')).resolves.toMatchObject({
      trialClients: 3,
      used: 0,
      canAdd: true,
    });

    const { svc: two } = setup({ used: 2 });
    await expect(two.assertCanAddClient('t1')).resolves.toMatchObject({
      used: 2,
      freeRemaining: 1,
      canAdd: true,
    });
  });

  it('blocks the 4th client with 402 CLIENT_LIMIT (the pass paywall)', async () => {
    const { svc } = setup({ used: 3 });
    const body = await expectThrown(svc.assertCanAddClient('t1'), HttpStatus.PAYMENT_REQUIRED);
    expect(body).toMatchObject({
      code: 'CLIENT_LIMIT',
      trialClients: 3,
      used: 3,
    });
    // The pass price is quoted back so the UI can upsell it.
    expect(body['unitPriceMinor']).toBe('10000');
    expect(body['passPriceMinor']).toBe('10000');
    expect(String(body['message'])).toContain('free clients');
    expect(String(body['message'])).toContain('unlimited');
  });

  it('a live pass lifts the cap with no client limit at all', async () => {
    for (const used of [3, 4, 25, 250]) {
      const { svc } = setup({ sub: withPass(), used });
      await expect(svc.assertCanAddClient('t1')).resolves.toMatchObject({
        used,
        canAdd: true,
        passActive: true,
      });
    }
  });

  it('drops back to the paywall once the pass month lapses', async () => {
    const expired = withPass({ slotsExpireAt: new Date(Date.now() - 1000) });
    const { svc } = setup({ sub: expired, used: 12 });
    const body = await expectThrown(svc.assertCanAddClient('t1'), HttpStatus.PAYMENT_REQUIRED);
    expect(body).toMatchObject({ code: 'CLIENT_LIMIT', trialClients: 3, used: 12 });
  });

  it('respects a platform-admin override (promotion: 10 free)', async () => {
    const promo = withPass({ extraSlots: 0, slotsExpireAt: null, includedClientsOverride: 10 });
    const { svc } = setup({ sub: promo, used: 9 });
    await expect(svc.assertCanAddClient('t1')).resolves.toMatchObject({
      trialClients: 10,
      freeRemaining: 1,
      canAdd: true,
    });
  });

  it('hard-blocks a suspended lender with 403 BILLING_SUSPENDED', async () => {
    const suspended = withPass({ status: 'suspended' });
    const { svc } = setup({ sub: suspended, used: 1 });
    const body = await expectThrown(svc.assertCanAddClient('t1'), HttpStatus.FORBIDDEN);
    expect(body).toMatchObject({ code: 'BILLING_SUSPENDED' });
  });

  it('a suspended lender holding a pass is still blocked', async () => {
    const suspended = withPass({ status: 'suspended' });
    const { svc } = setup({ sub: suspended, used: 0 });
    const body = await expectThrown(svc.assertCanAddClient('t1'), HttpStatus.FORBIDDEN);
    expect(body).toMatchObject({ code: 'BILLING_SUSPENDED' });
  });
});

describe('BillingService.quote', () => {
  it('prices one monthly pass, ignoring client counts', async () => {
    const { svc } = setup();
    await expect(svc.quote('t1')).resolves.toMatchObject({
      priceMinor: '10000',
      price: '100.00',
      interval: 'monthly',
      extendsFrom: null,
    });
  });

  it('uses the admin override price when one is set', async () => {
    const promo = withPass({ extraSlots: 0, slotsExpireAt: null, priceOverrideMinor: 5_000n });
    const { svc } = setup({ sub: promo });
    await expect(svc.quote('t1')).resolves.toMatchObject({
      priceMinor: '5000',
      price: '50.00',
    });
  });

  it('reports the expiry a renewal extends from', async () => {
    const { svc } = setup({ sub: withPass() });
    const q = await svc.quote('t1');
    expect(q.extendsFrom).toBeInstanceOf(Date);
  });
});
