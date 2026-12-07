import {
  asAudit,
  asNotify,
  asPrisma,
  auditMock,
  callArg,
  callData,
  notifyMock,
} from '../../testing/mocks';
import { LoansService } from './loans.service';

const defaultLoan = {
  id: 'L1',
  tenantId: 't1',
  clientId: 'c1',
  principal: 30_000n,
  totalDue: 30_000n,
  feeMinor: 0n,
  paidAmount: 0n,
  status: 'active',
  // Money can only be repaid on a released loan. Fixtures represent a loan
  // whose payout has settled.
  disbursedAt: new Date('2026-09-01T00:00:00Z'),
};

const defaultInstallments = [
  { id: 'i1', seq: 1, amount: 10_000n, paidAmount: 0n, status: 'pending' },
  { id: 'i2', seq: 2, amount: 10_000n, paidAmount: 0n, status: 'pending' },
  { id: 'i3', seq: 3, amount: 10_000n, paidAmount: 0n, status: 'pending' },
];

function setup(
  overrides: {
    existing?: Record<string, unknown> | null;
    loan?: Record<string, unknown>;
    installments?: Record<string, unknown>[];
  } = {},
) {
  // One mutable schedule shared by the tx mock and the receipt re-read, so
  // receiptFor observes the same rows the allocation just credited.
  const rows = (overrides.installments ?? defaultInstallments) as Array<Record<string, unknown>>;
  const schedule = rows.map((row) => ({
    id: row['id'] as string,
    seq: row['seq'] as number,
    amount: row['amount'] as bigint,
    paidAmount: row['paidAmount'] as bigint,
    status: row['status'] as string,
    dueDate: new Date('2026-10-01T00:00:00Z'),
    penaltyMinor: (row['penaltyMinor'] as bigint | undefined) ?? 0n,
    // Split-of-payment interest, stamped at issuance. Fixtures that predate
    // the column default to 0 so `recordRepayment` books no interest.
    interestMinor: (row['interestMinor'] as bigint | undefined) ?? 0n,
  }));

  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    loan: {
      // Merged so an override that only changes one column still carries every
      // scalar a real row has (the interest cap reads principal + feeMinor).
      findUnique: jest.fn().mockResolvedValue({
        ...defaultLoan,
        ...(overrides.loan ?? {}),
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    installment: {
      findMany: jest.fn().mockResolvedValue(schedule),
      // Mutate the shared schedule so a later receipt re-read sees the credit.
      update: jest
        .fn()
        .mockImplementation((args: { where: { id: string }; data?: Record<string, unknown> }) => {
          const row = schedule.find((r) => r.id === args.where.id);
          if (row && args.data) {
            if ('paidAmount' in args.data) {
              row.paidAmount = args.data['paidAmount'] as bigint;
            }
            if ('status' in args.data) {
              row.status = args.data['status'] as string;
            }
          }
          return Promise.resolve(row);
        }),
    },
    repayment: {
      create: jest.fn().mockResolvedValue({ id: 'rep1' }),
      // Interest already booked on this loan by earlier rows. No fixture books
      // any, so the cap never binds here (see `remainingInterestMinor`).
      aggregate: jest.fn().mockResolvedValue({ _sum: { interestMinor: null } }),
    },
  };

  const prisma = {
    repayment: {
      findUnique: jest.fn().mockResolvedValue(overrides.existing ?? null),
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        id: 'rep1',
        amount: 10_000n,
        method: 'cash',
        reference: null,
        createdAt: new Date('2026-09-22T00:00:00Z'),
      }),
    },
    loan: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        id: 'L1',
        status: 'active',
        totalDue: 30_000n,
        paidAmount: 10_000n,
      }),
    },
    installment: {
      findFirst: jest.fn().mockResolvedValue(null),
      // receiptFor re-reads the schedule AFTER the tx commits, so it shares
      // the same mutable rows the allocation just credited.
      findMany: jest.fn().mockResolvedValue(schedule),
    },
    user: { findFirst: jest.fn().mockResolvedValue({ id: 'u1' }) },
    $transaction: jest.fn((fn: (t: unknown) => Promise<unknown>) => fn(tx)),
  };

  const audit = auditMock();
  const notify = notifyMock();
  // The trail is transaction-scoped and covered by its own spec; here it only
  // has to be present so the money path can call it.
  const trail = {
    recordInTx: jest.fn().mockResolvedValue({ id: 'at1', seq: 1, hash: 'h1' }),
    record: jest.fn().mockResolvedValue(undefined),
  };
  const service = new LoansService(
    asPrisma(prisma),
    asAudit(audit),
    trail as never,
    asNotify(notify),
    { ROLLOVER_MAX: 2 } as never, // env
  );

  return { service, prisma, tx, audit, notify, trail };
}

const dto = { amount: 100, method: 'cash' as const };

describe('LoansService.recordRepayment â€” idempotency', () => {
  it('replays a repeated Idempotency-Key instead of double-crediting', async () => {
    const { service, prisma, tx } = setup({
      existing: { id: 'rep1', loanId: 'L1' },
    });

    const res = await service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', dto, 'key-1');

    expect(res.replayed).toBe(true);
    expect(res.id).toBe('rep1');
    expect(tx.repayment.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a key that was already used for a different loan', async () => {
    const { service } = setup({
      existing: { id: 'rep1', loanId: 'SOMETHING_ELSE' },
    });

    await expect(
      service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', dto, 'key-1'),
    ).rejects.toThrow(/reused for another loan/);
  });

  it('mints a key when the header is absent, so retries still dedupe', async () => {
    const { service, tx } = setup();

    await service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', dto);

    const data = callData(tx.repayment.create);
    expect(typeof data['idempotencyKey']).toBe('string');
    expect((data['idempotencyKey'] as string).length).toBeGreaterThan(10);
  });
});

describe('LoansService.recordRepayment â€” allocation', () => {
  it('settles the oldest installment first', async () => {
    const { service, tx } = setup();

    await service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', dto, 'k1');

    expect(callArg<{ where: { id: string } }>(tx.installment.update)?.where).toEqual({ id: 'i1' });
    const first = callData(tx.installment.update);
    expect(first['paidAmount']).toBe(10_000n);
    expect(first['status']).toBe('paid');
    expect(first['paidAt']).toBeInstanceOf(Date);
  });

  it('spreads a partial payment and leaves the status alone', async () => {
    const { service, tx } = setup();

    await service.recordRepayment(
      { tenantId: 't1' },
      'u1',
      'L1',
      { amount: 150, method: 'cash' },
      'k1',
    );

    expect(tx.installment.update).toHaveBeenCalledTimes(2);
    expect(callArg<{ where: { id: string } }>(tx.installment.update, 1)?.where).toEqual({
      id: 'i2',
    });
    const second = callData(tx.installment.update, 1);
    expect(second['paidAmount']).toBe(5_000n);
    expect(second['status']).toBe('pending');
  });

  it('advances the loan without clearing it', async () => {
    const { service, tx } = setup();

    await service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', dto, 'k1');

    const data = callData(tx.loan.update);
    expect(data['paidAmount']).toBe(10_000n);
    expect(data['status']).toBe('active');
  });

  it('clears the loan when the payment settles it in full', async () => {
    const { service, tx, notify } = setup({
      loan: { ...defaultLoan, totalDue: 10_000n },
      installments: [{ id: 'i1', seq: 1, amount: 10_000n, paidAmount: 0n, status: 'pending' }],
    });

    await service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', dto, 'k1');

    const data = callData(tx.loan.update);
    expect(data['status']).toBe('cleared');
    expect(callArg(notify.create, 0, 3)).toMatch(/fully repaid/);
  });

  it('locks the loan row before reading it', async () => {
    const { service, tx } = setup();

    await service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', dto, 'k1');

    expect(tx.$queryRaw).toHaveBeenCalled();
  });
});

describe('LoansService.recordRepayment â€” guards', () => {
  it('refuses a payment above the outstanding balance', async () => {
    const { service, tx } = setup();

    await expect(
      service.recordRepayment(
        { tenantId: 't1' },
        'u1',
        'L1',
        { amount: 400, method: 'cash' },
        'k1',
      ),
    ).rejects.toThrow(/exceeds the outstanding balance/);
    expect(tx.repayment.create).not.toHaveBeenCalled();
  });

  it('refuses a loan that is already fully repaid', async () => {
    const { service } = setup({
      loan: { ...defaultLoan, paidAmount: 30_000n },
      installments: defaultInstallments.map((i) => ({
        ...i,
        paidAmount: i.amount,
        status: 'paid' as const,
      })),
    });

    await expect(
      service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', dto, 'k1'),
    ).rejects.toThrow(/already fully repaid/);
  });

  it('does not clear a loan whose last installment still owes a penalty', async () => {
    const { service, tx } = setup({
      loan: { ...defaultLoan, paidAmount: 20_000n },
      installments: [
        { id: 'i1', seq: 1, amount: 10_000n, paidAmount: 10_000n, status: 'paid' },
        { id: 'i2', seq: 2, amount: 10_000n, paidAmount: 10_000n, status: 'paid' },
        {
          id: 'i3',
          seq: 3,
          amount: 10_000n,
          paidAmount: 0n,
          status: 'overdue',
          penaltyMinor: 5_000n,
        },
      ],
    });

    // K100 covers the installment's nominal amount but not its K50 penalty,
    // so the loan must stay open for the residual.
    await service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', dto, 'k1');

    const data = callData(tx.loan.update);
    expect(data['paidAmount']).toBe(30_000n);
    expect(data['status']).not.toBe('cleared');
  });

  it('refuses payment only when every installment (incl. penalty) is settled', async () => {
    const { service } = setup({
      loan: { ...defaultLoan, paidAmount: 30_000n },
      installments: [
        { id: 'i1', seq: 1, amount: 10_000n, paidAmount: 10_000n, status: 'paid' },
        { id: 'i2', seq: 2, amount: 10_000n, paidAmount: 10_000n, status: 'paid' },
        {
          id: 'i3',
          seq: 3,
          amount: 10_000n,
          paidAmount: 15_000n,
          status: 'overdue',
          penaltyMinor: 5_000n,
        },
      ],
    });

    await expect(
      service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', dto, 'k1'),
    ).rejects.toThrow(/already fully repaid/);
  });

  it('refuses a non-positive amount before touching the transaction', async () => {
    const { service, prisma } = setup();

    await expect(
      service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', { amount: 0, method: 'cash' }, 'k1'),
    ).rejects.toThrow(/greater than zero/);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('404s for a loan belonging to another tenant', async () => {
    const { service } = setup({
      loan: { ...defaultLoan, tenantId: 'someone-else' },
    });

    await expect(
      service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', dto, 'k1'),
    ).rejects.toThrow(/not found/i);
  });
});

describe('LoansService.recordRepayment â€” receipt & side effects', () => {
  it('returns the receipt with the remaining outstanding balance', async () => {
    const { service } = setup();

    const res = await service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', dto, 'k1');

    expect(res.replayed).toBe(false);
    expect(res.amountMinor).toBe('10000');
    // 30000 due - 10000 paid
    expect(res.loan.outstandingMinor).toBe('20000');
  });

  it('notifies the client and writes an audit entry', async () => {
    const { service, notify, audit } = setup();

    await service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', dto, 'k1');

    expect(notify.create).toHaveBeenCalledWith(
      'u1',
      'payment_received',
      expect.any(String),
      expect.any(String),
      { loanId: 'L1' },
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'loan.repayment', entityId: 'L1' }),
    );
  });

  it('skips the client notification when there is no client login', async () => {
    const { service, prisma, notify } = setup();
    prisma.user.findFirst.mockResolvedValue(null);

    await service.recordRepayment({ tenantId: 't1' }, 'u1', 'L1', dto, 'k1');

    expect(notify.create).not.toHaveBeenCalled();
  });
});

describe('LoansService.recordRepayment: interest booking', () => {
  const bullet = {
    loan: { ...defaultLoan, principal: 10_000n, totalDue: 11_500n },
    installments: [
      {
        id: 'i1',
        seq: 1,
        amount: 11_500n,
        paidAmount: 0n,
        status: 'pending' as const,
        interestMinor: 1_500n,
      },
    ],
  };

  it('books the whole installment interest when the payment settles it', async () => {
    const { service, tx } = setup(bullet);

    await service.recordRepayment(
      { tenantId: 't1' },
      'u1',
      'L1',
      { amount: 115, method: 'cash' },
      'k1',
    );

    expect(callData(tx.repayment.create)['interestMinor']).toBe(1_500n);
  });

  it('never books the rollover fee twice on a bullet loan', async () => {
    // The real shape: K1,000 at K300 interest, extended once for K150. The
    // rollover grew the single installment to K1,300 with K300 interest and
    // marked K150 paid, and its own row already booked K150 of interest.
    const { service, tx } = setup({
      loan: {
        ...defaultLoan,
        principal: 100_000n,
        totalDue: 130_000n,
      },
      installments: [
        {
          id: 'i1',
          seq: 1,
          amount: 130_000n,
          paidAmount: 15_000n,
          status: 'pending' as const,
          interestMinor: 30_000n,
        },
      ],
    });
    tx.repayment.aggregate.mockResolvedValue({
      _sum: { interestMinor: 15_000n },
    });

    await service.recordRepayment(
      { tenantId: 't1' },
      'u1',
      'L1',
      { amount: 1_150, method: 'cash' },
      'k1',
    );

    // The schedule's own delta would be 26,539 — the K150 fee plus interest —
    // but only K150 of the loan's K300 interest is still unbooked.
    expect(callData(tx.repayment.create)['interestMinor']).toBe(15_000n);
  });

  it('books a pro-rata share of interest on a partial payment', async () => {
    const { service, tx } = setup(bullet);

    await service.recordRepayment(
      { tenantId: 't1' },
      'u1',
      'L1',
      { amount: 57.5, method: 'cash' },
      'k1',
    );

    // floor(1_500 * 5_750 / 11_500) = 750
    expect(callData(tx.repayment.create)['interestMinor']).toBe(750n);
  });
});
