import { asPrisma, callArg } from '../../testing/mocks';
import { AuditService } from './audit.service';

function setup() {
  const prisma = {
    auditLog: { create: jest.fn().mockResolvedValue({ id: 'log1' }) },
  };
  const trail = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new AuditService(asPrisma(prisma), trail as never);
  return { service, prisma, trail };
}

/** A trail entry is written for every auditable action, not only money. */
describe('AuditService.record, trail mirroring', () => {
  it('records a lender review decision on the tenant stream', async () => {
    const { service, trail } = setup();

    await service.record({
      actorId: 'admin1',
      action: 'tenant.verification_approve',
      entity: 'Tenant',
      entityId: 't1',
      tenantId: 't1',
      diff: { decision: 'approve', reason: null },
    });

    expect(trail.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 't1',
        streamType: 'tenant',
        streamId: 't1',
        action: 'tenant.verification_approve',
        actorType: 'user',
        actorId: 'admin1',
        after: { decision: 'approve', reason: null },
      }),
    );
  });

  it('uses the actor stream when the event has no business object', async () => {
    const { service, trail } = setup();

    await service.record({
      actorId: 'u9',
      action: 'auth.console.login',
      entity: 'User',
    });

    expect(trail.record).toHaveBeenCalledWith(
      expect.objectContaining({ streamType: 'user', streamId: 'u9', action: 'auth.console.login' }),
    );
  });

  it('falls back to a dated platform stream for anonymous events', async () => {
    const { service, trail } = setup();

    await service.record({ action: 'auth.login_failed', ip: '10.0.0.4' });

    const entry = callArg<{ streamType: string; streamId: string; actorType: string }>(
      trail.record,
    );
    expect(entry?.streamType).toBe('platform');
    expect(entry?.actorType).toBe('system');
    expect(entry?.streamId).toMatch(/^day-\d{4}-\d{2}-\d{2}$/);
  });

  it('lifts the amount out of the diff so money is queryable', async () => {
    const { service, trail } = setup();

    await service.record({
      actorId: 'admin1',
      action: 'invoice.paid',
      entity: 'Invoice',
      entityId: 'inv1',
      diff: { amountMinor: '250000', status: 'paid' },
    });

    expect(trail.record).toHaveBeenCalledWith(
      expect.objectContaining({ amountMinor: 250_000n, currency: 'ZMW' }),
    );
  });

  it('does not duplicate an entry the money path already writes in-transaction', async () => {
    const { service, trail } = setup();

    await service.record({
      actorId: 'u1',
      action: 'loan.repayment',
      entity: 'Loan',
      entityId: 'L1',
      trail: false,
    });

    expect(trail.record).not.toHaveBeenCalled();
  });

  it('keeps the log write even when the mirror throws', async () => {
    const { service, prisma, trail } = setup();
    trail.record.mockRejectedValueOnce(new Error('trail unavailable'));

    await expect(
      service.record({ actorId: 'u1', action: 'client.invite', entity: 'Client', entityId: 'c1' }),
    ).resolves.toBeUndefined();
    expect(prisma.auditLog.create).toHaveBeenCalled();
  });
});
