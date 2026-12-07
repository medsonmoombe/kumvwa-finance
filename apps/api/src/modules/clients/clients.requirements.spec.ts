import { ClientsService } from './clients.service';

/**
 * The invite → apply boundary for a borrower with several lenders.
 *
 * The point of these tests is that requirements are judged PER LENDER: being
 * complete with the first lender must not unlock the second, and the query
 * must always be pinned to the caller's own clientId.
 */

function serviceWith(
  links: unknown[],
  client: unknown,
  requirements: unknown[],
  answers: unknown[] = [],
) {
  const prisma = {
    clientLenderLink: { findMany: jest.fn().mockResolvedValue(links) },
    client: { findUnique: jest.fn().mockResolvedValue(client) },
    lenderRequirement: { findMany: jest.fn().mockResolvedValue(requirements) },
    clientRequirementValue: {
      findMany: jest.fn().mockResolvedValue(answers),
    },
  };
  const service = new ClientsService(prisma as never, {} as never, {} as never, {} as never);
  return { service, prisma };
}

const link = (id: string, name: string) => ({
  createdAt: new Date('2026-01-01'),
  tenant: { id, name },
});

const profile = (overrides: Record<string, unknown> = {}) => ({
  email: 'borrower@example.com',
  nrcHash: null,
  dob: null,
  address: null,
  employmentStatus: 'self_employed',
  educationLevel: 'grade12',
  incomeBand: 'b1001_3000',
  kinName: 'Jane Doe',
  kinPhone: '0965000001',
  kin2Name: 'John Doe',
  kin2Phone: '0975000002',
  nrcPhotoFileId: null,
  nrcBackPhotoFileId: null,
  ...overrides,
});

describe('ClientsService.profileRequirements', () => {
  it('does not let a satisfied first lender unlock a stricter second one', async () => {
    const { service } = serviceWith(
      [link('t1', 'Alpha Lenders'), link('t2', 'Beta Capital')],
      profile(),
      [
        // Alpha asks for the basics only.
        { tenantId: 't1', field: 'email', required: true, note: null, sortOrder: 0 },
        // Beta also wants the NRC number.
        { tenantId: 't2', field: 'email', required: true, note: null, sortOrder: 0 },
        { tenantId: 't2', field: 'nrc', required: true, note: 'Bring the card', sortOrder: 1 },
      ],
    );

    const result = await service.profileRequirements('client-1');
    const alpha = result.items.find((i) => i.lenderId === 't1')!;
    const beta = result.items.find((i) => i.lenderId === 't2')!;

    expect(alpha.readyToApply).toBe(true);
    expect(alpha.missing).toEqual([]);

    expect(beta.readyToApply).toBe(false);
    expect(beta.missing).toEqual(['nrc']);
    expect(beta.fields.find((f) => f.field === 'nrc')?.note).toBe('Bring the card');
  });

  it('satisfies a lender own field only with that lender answer', async () => {
    const { service } = serviceWith(
      [link('t1', 'Alpha Lenders')],
      profile(),
      [
        {
          tenantId: 't1',
          field: 'payslip',
          label: 'Latest payslip',
          required: true,
          note: null,
          custom: true,
          sortOrder: 0,
        },
      ],
      [{ tenantId: 't1', field: 'payslip', value: 'March 2026' }],
    );

    const result = await service.profileRequirements('client-1');
    const payslip = result.items[0]!.fields.find((f) => f.field === 'payslip');
    expect(payslip?.label).toBe('Latest payslip');
    expect(payslip?.custom).toBe(true);
    expect(payslip?.satisfied).toBe(true);
    expect(result.items[0]!.readyToApply).toBe(true);
  });

  it('reports the full lender list with each field satisfied flag', async () => {
    const { service } = serviceWith([link('t1', 'Alpha Lenders')], profile({ email: null }), [
      { tenantId: 't1', field: 'email', required: true, note: null, sortOrder: 0 },
    ]);

    const result = await service.profileRequirements('client-1');
    const fields = result.items[0]!.fields;
    // The whole catalogue is returned so the app can render optional fields
    // too; only the configured one is required here.
    expect(fields).toHaveLength(9);
    expect(fields.find((f) => f.field === 'email')).toEqual({
      field: 'email',
      label: 'Email address',
      required: true,
      note: null,
      custom: false,
      kind: 'text',
      satisfied: false,
    });
    expect(fields.filter((f) => f.required)).toHaveLength(1);
    expect(result.items[0]!.readyToApply).toBe(false);
  });

  it('reads only the caller own record and their own links', async () => {
    const { service, prisma } = serviceWith([], profile(), []);

    await service.profileRequirements('client-1');

    expect(prisma.clientLenderLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: 'client-1', tenant: { status: 'active' } },
      }),
    );
    expect(prisma.client.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'client-1' } }),
    );
  });
});
