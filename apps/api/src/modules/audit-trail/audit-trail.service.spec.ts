import { canonicalJson, GENESIS_HASH } from './audit-trail.service';
import { AuditTrailService } from './audit-trail.service';
import { asPrisma } from '../../testing/mocks';

type Row = Record<string, unknown> & {
  id: string;
  streamType: string;
  streamId: string;
  seq: number;
  prevHash: string;
  hash: string;
  after: unknown;
};

function setup() {
  const rows: Row[] = [];

  const auditTrail = {
    findFirst: jest.fn(({ where }: { where: { streamType: string; streamId: string } }) => {
      const matches = rows
        .filter((r) => r.streamType === where.streamType && r.streamId === where.streamId)
        .sort((a, b) => b.seq - a.seq);
      return Promise.resolve(matches[0] ?? null);
    }),
    create: jest.fn(({ data }: { data: Omit<Row, 'id'> }) => {
      const id = `at${rows.length + 1}`;
      rows.push({ ...data, id } as Row);
      return Promise.resolve({ id });
    }),
    findMany: jest.fn(({ where }: { where: { streamType: string; streamId: string } }) =>
      Promise.resolve(
        rows
          .filter((r) => r.streamType === where.streamType && r.streamId === where.streamId)
          .sort((a, b) => a.seq - b.seq),
      ),
    ),
    count: jest.fn(() => Promise.resolve(rows.length)),
    groupBy: jest.fn(() => Promise.resolve([])),
  };

  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    auditTrail,
    user: {
      findUnique: jest.fn().mockResolvedValue({
        displayName: 'Grace Banda',
        role: 'tenant_owner',
      }),
    },
  };

  const prisma = {
    auditTrail,
    tenant: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    $transaction: jest.fn((fn: (t: unknown) => Promise<unknown>) => fn(tx)),
  };

  const service = new AuditTrailService(asPrisma(prisma));
  return { service, prisma, tx, rows, auditTrail };
}

const baseEntry = {
  tenantId: 't1',
  streamType: 'loan',
  streamId: 'L1',
  action: 'repayment.credited',
  actorType: 'user' as const,
  actorId: 'u1',
  amountMinor: 10_000n,
  currency: 'ZMW',
};

describe('AuditTrailService.recordInTx', () => {
  it('appends entries with seq 1, 2, 3 and links each prevHash to the last', async () => {
    const { service, tx, rows } = setup();

    const first = await service.recordInTx(tx as never, { ...baseEntry, after: { a: 1 } });
    const second = await service.recordInTx(tx as never, { ...baseEntry, after: { a: 2 } });
    const third = await service.recordInTx(tx as never, { ...baseEntry, after: { a: 3 } });

    expect([first.seq, second.seq, third.seq]).toEqual([1, 2, 3]);
    expect(rows[0]!.prevHash).toBe(GENESIS_HASH);
    expect(rows[1]!.prevHash).toBe(rows[0]!.hash);
    expect(rows[2]!.prevHash).toBe(rows[1]!.hash);
    expect(rows[0]!.hash).not.toBe(rows[1]!.hash);
  });

  it('snapshots the actor name and role so the trail survives the user row', async () => {
    const { service, tx, rows } = setup();
    await service.recordInTx(tx as never, { ...baseEntry });
    expect(rows[0]!.actorName).toBe('Grace Banda');
    expect(rows[0]!.actorRole).toBe('tenant_owner');
  });

  it('keeps streams independent: the same loan id under another type starts at 1', async () => {
    const { service, tx } = setup();
    await service.recordInTx(tx as never, { ...baseEntry });
    const next = await service.recordInTx(tx as never, {
      ...baseEntry,
      streamType: 'loan_request',
      streamId: 'L1',
    });
    expect(next.seq).toBe(1);
  });

  it('hashes canonically: key order in before/after does not change the hash', async () => {
    // Same content twice in two identical streams; only the key insertion
    // order differs, so the hashes must match.
    const first = setup();
    const second = setup();
    // `occurredAt` is hashed, so it must be pinned or two entries written in
    // different milliseconds would differ (a flaky test and a real property).
    const occurredAt = new Date('2026-12-05T10:00:00Z');
    const a = await first.service.recordInTx(first.tx as never, {
      ...baseEntry,
      occurredAt,
      after: { status: 'active', amount: 1 },
    });
    const b = await second.service.recordInTx(second.tx as never, {
      ...baseEntry,
      occurredAt,
      after: { amount: 1, status: 'active' },
    });
    expect(a.hash).toBe(b.hash);
  });
});

describe('AuditTrailService.stream, chain verification', () => {
  it('verifies an untouched stream', async () => {
    const { service, tx } = setup();
    await service.recordInTx(tx as never, { ...baseEntry, after: { status: 'active' } });
    await service.recordInTx(tx as never, { ...baseEntry, after: { status: 'cleared' } });

    const result = await service.stream('loan', 'L1');
    expect(result.ok).toBe(true);
    expect(result.brokenAt).toBeNull();
    expect(result.items).toHaveLength(2);
    expect(result.items[0]!.amountMinor).toBe('10000');
  });

  it('detects a tampered entry and points at its seq', async () => {
    const { service, tx, rows } = setup();
    await service.recordInTx(tx as never, { ...baseEntry, after: { status: 'active' } });
    await service.recordInTx(tx as never, { ...baseEntry, after: { status: 'cleared' } });

    rows[1]!.after = { status: 'written_off' };

    const result = await service.stream('loan', 'L1');
    expect(result.ok).toBe(false);
    expect(result.brokenAt).toBe(2);
  });
});

describe('AuditTrailService.list, tenant scoping', () => {
  it('forces the tenant onto the query for a lender read', async () => {
    const { service, auditTrail } = setup();
    await service.list({ tenantId: 't1' });
    const args = auditTrail.findMany.mock.calls[0]?.[0] as { where: Record<string, unknown> };
    expect(args.where.tenantId).toBe('t1');
  });

  it('omits the tenant filter for a platform read', async () => {
    const { service, auditTrail } = setup();
    await service.list({});
    const args = auditTrail.findMany.mock.calls[0]?.[0] as { where: Record<string, unknown> };
    expect('tenantId' in args.where).toBe(false);
  });

  it('pushes the money filter into the query instead of filtering a page', async () => {
    const { service, auditTrail } = setup();
    await service.list({ tenantId: 't1', moneyOnly: true });
    const args = auditTrail.findMany.mock.calls[0]?.[0] as { where: Record<string, unknown> };
    expect(args.where.amountMinor).toEqual({ not: null });
  });
});

describe('canonicalJson', () => {
  it('sorts keys, stringifies bigints and pins dates to ISO', () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(canonicalJson({ amount: 10n })).toBe('{"amount":"10"}');
    expect(canonicalJson(new Date('2026-12-05T10:00:00Z'))).toBe('"2026-12-05T10:00:00.000Z"');
    expect(canonicalJson([{ z: 1, a: 2 }])).toBe('[{"a":2,"z":1}]');
  });
});
