import { ClientsService } from './clients.service';

/**
 * The borrower's per-lender standing. What matters here is not the arithmetic
 * for its own sake but the boundary: every figure must come from the loans of
 * THAT lender, and the query must be pinned to the caller's own clientId.
 */

function serviceWith(links: unknown[], loans: unknown[]) {
  const prisma = {
    clientLenderLink: { findMany: jest.fn().mockResolvedValue(links) },
    loan: { findMany: jest.fn().mockResolvedValue(loans) },
  };
  const service = new ClientsService(prisma as never, {} as never, {} as never, {} as never);
  return { service, prisma };
}

const link = (id: string, name: string, createdAt: string) => ({
  createdAt: new Date(createdAt),
  tenant: { id, name, status: 'active' },
});

const paidInstallment = (seq: number, amount: bigint, paidOn: string) => ({
  seq,
  dueDate: new Date('2026-01-05T00:00:00Z'),
  amount,
  paidAmount: amount,
  penaltyMinor: 0n,
  paidAt: new Date(paidOn),
});

const unpaidInstallment = (seq: number, amount: bigint, due: string) => ({
  seq,
  dueDate: new Date(due),
  amount,
  paidAmount: 0n,
  penaltyMinor: 0n,
  paidAt: null,
});

describe('ClientsService.standing', () => {
  it('groups each lender from its OWN loans and totals across them', async () => {
    const { service } = serviceWith(
      [link('t1', 'Alpha Lenders', '2026-01-01'), link('t2', 'Beta Capital', '2026-02-01')],
      [
        {
          tenantId: 't1',
          status: 'active',
          principal: 10_000n,
          paidAmount: 5_000n,
          termCount: 2,
          installments: [
            paidInstallment(1, 5_000n, '2026-01-04T00:00:00Z'),
            // Not yet due: outstanding, but not an overdue mark against them.
            unpaidInstallment(2, 5_000n, '2030-02-05T00:00:00Z'),
          ],
          repayments: [{ createdAt: new Date('2026-01-04T00:00:00Z') }],
        },
        {
          tenantId: 't2',
          status: 'cleared',
          principal: 8_000n,
          paidAmount: 8_000n,
          termCount: 1,
          installments: [paidInstallment(1, 8_000n, '2026-02-04T00:00:00Z')],
          repayments: [{ createdAt: new Date('2026-02-04T00:00:00Z') }],
        },
      ],
    );

    const result = await service.standing('client-1');

    expect(result.items).toHaveLength(2);

    const alpha = result.items.find((i) => i.lenderId === 't1')!;
    // K50 still owed to Alpha — Beta's fully-repaid loan must not touch this.
    expect(alpha.outstanding).toBe(50);
    expect(alpha.borrowed).toBe(100);
    expect(alpha.repaid).toBe(50);
    expect(alpha.activeLoans).toBe(1);
    expect(alpha.onTimeRate).toBe(100);

    const beta = result.items.find((i) => i.lenderId === 't2')!;
    expect(beta.outstanding).toBe(0);
    expect(beta.clearedLoans).toBe(1);

    expect(result.totals.outstanding).toBe(50);
    expect(result.totals.lenders).toBe(2);
    expect(result.totals.currency).toBe('ZMW');
  });

  it('reads only the caller own record', async () => {
    const { service, prisma } = serviceWith([], []);

    await service.standing('client-1');

    expect(prisma.loan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clientId: 'client-1' } }),
    );
    expect(prisma.clientLenderLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clientId: 'client-1' } }),
    );
  });

  it('reports no history instead of a misleading 0% record', async () => {
    const { service } = serviceWith(
      [link('t1', 'Alpha Lenders', '2026-01-01')],
      [
        {
          tenantId: 't1',
          status: 'active',
          principal: 10_000n,
          paidAmount: 0n,
          termCount: 1,
          // Due in the future: nothing has been judged yet.
          installments: [unpaidInstallment(1, 10_000n, '2030-01-05T00:00:00Z')],
          repayments: [],
        },
      ],
    );

    const result = await service.standing('client-1');
    expect(result.items[0]!.hasHistory).toBe(false);
    expect(result.items[0]!.outstanding).toBe(100);
  });

  it('serves arrears and the next payment, so the phone adds nothing up', async () => {
    const { service } = serviceWith(
      [link('t1', 'Alpha Lenders', '2026-01-01'), link('t2', 'Beta Capital', '2026-02-01')],
      [
        {
          tenantId: 't1',
          status: 'overdue',
          principal: 10_000n,
          paidAmount: 0n,
          termCount: 1,
          // Long past due: this is the borrower's arrears with Alpha.
          installments: [unpaidInstallment(1, 10_000n, '2020-01-05T00:00:00Z')],
          repayments: [],
        },
        {
          tenantId: 't2',
          status: 'active',
          principal: 20_000n,
          paidAmount: 0n,
          termCount: 1,
          // Later than Alpha's, so it must not win "next payment".
          installments: [unpaidInstallment(1, 20_000n, '2030-06-05T00:00:00Z')],
          repayments: [],
        },
      ],
    );

    const result = await service.standing('client-1');
    const alpha = result.items.find((i) => i.lenderId === 't1')!;
    const beta = result.items.find((i) => i.lenderId === 't2')!;

    expect(alpha.overdue).toBe(100);
    expect(alpha.nextDueAmount).toBe(100);
    // Nothing past due with Beta, so nothing counted against them.
    expect(beta.overdue).toBe(0);

    expect(result.totals.overdue).toBe(100);
    expect(result.totals.activeLoans).toBe(2);
    // The earliest unpaid installment across every lender wins.
    expect(result.totals.nextDueLenderName).toBe('Alpha Lenders');
    expect(result.totals.nextDueAmount).toBe(100);
    expect(result.totals.nextDueAt?.toISOString()).toContain('2020-01-05');
  });

  it('refuses to invent a lender with no loans', async () => {
    const { service } = serviceWith([link('t1', 'Alpha Lenders', '2026-01-01')], []);

    const result = await service.standing('client-1');
    expect(result.items[0]!.loans).toBe(0);
    expect(result.items[0]!.outstanding).toBe(0);
    expect(result.totals.outstanding).toBe(0);
  });
});
