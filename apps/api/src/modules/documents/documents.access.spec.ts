import { NotFoundException } from '@nestjs/common';

import type { TokenClaims } from '../../common/crypto/token.service';
import { DocumentsService } from './documents.service';

/**
 * The confidentiality guarantee: a borrower can render their own loan
 * paperwork and nothing else. In particular, the Kumvwa invoice — which shows
 * what their lender pays for the platform — is unreachable by role, not by
 * accident of a null tenantId on the token.
 */

const TENANT = {
  id: 'tenant_1',
  name: 'Lender One',
  address: '1 Great North Road',
  tpin: '1000 0000 01',
  email: 'lender@example.zm',
  logoFile: null,
};

const OTHER_TENANT = { ...TENANT, id: 'tenant_2', name: 'Lender Two' };

const BASE_LOAN = {
  id: 'loan_1',
  tenantId: TENANT.id,
  clientId: 'client_1',
  loanRef: 'LN-0001',
  principal: 100_000n,
  rateBps: 1_200,
  termCount: 1,
  frequency: 'monthly',
  feeMinor: 5_000n,
  totalDue: 120_000n,
  paidAmount: 0n,
  status: 'active',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  disbursedAt: new Date('2026-01-02T00:00:00Z'),
  termsHash: 'deadbeef',
  tenant: TENANT,
  client: { firstName: 'Chanda', lastName: 'Mwansa', phone: '+260977000000' },
  installments: [
    {
      seq: 1,
      dueDate: new Date('2026-02-01T00:00:00Z'),
      amount: 120_000n,
      interestMinor: 15_000n,
      paidAmount: 0n,
      penaltyMinor: 0n,
      status: 'pending',
    },
  ],
  repayments: [],
};

const INVOICE = {
  id: 'invoice_1',
  tenantId: TENANT.id,
  number: 'INV-2026-12-ABCDEF',
  periodStart: new Date('2026-12-01T00:00:00Z'),
  periodEnd: new Date('2026-12-31T00:00:00Z'),
  createdAt: new Date('2026-12-01T06:00:00Z'),
  dueAt: new Date('2026-12-15T00:00:00Z'),
  totalMinor: 95_000n,
  baseAmountMinor: 35_000n,
  slotAmountMinor: 60_000n,
  status: 'issued',
  paidAt: null,
  plan: { name: 'Growth' },
  tenant: TENANT,
};

function claims(overrides: Partial<TokenClaims>): TokenClaims {
  return {
    sub: 'user_1',
    role: 'client',
    tenantId: null,
    clientId: null,
    jti: 'jti',
    typ: 'access',
    permissions: [],
    ...overrides,
  };
}

function build() {
  const prisma = {
    loan: { findUnique: jest.fn().mockResolvedValue(BASE_LOAN) },
    repayment: { findUnique: jest.fn().mockResolvedValue(null) },
    subscriptionInvoice: { findUnique: jest.fn().mockResolvedValue(INVOICE) },
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };

  const service = new DocumentsService(
    prisma as never,
    audit as never,
    { JWT_ACCESS_SECRET: 'x'.repeat(40) } as never,
  );

  return { service, prisma, audit };
}

describe('DocumentsService access', () => {
  it('lets a borrower render the agreement on their own loan', async () => {
    const { service } = build();

    const { pdf, filename } = await service.loanDocument(
      claims({ role: 'client', clientId: 'client_1' }),
      'loan_1',
      'agreement',
    );

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(filename).toBe('LN-0001-agreement.pdf');
  });

  it('hides another borrower’s loan', async () => {
    const { service } = build();

    await expect(
      service.loanDocument(claims({ role: 'client', clientId: 'client_2' }), 'loan_1', 'statement'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a Kumvwa invoice to a borrower even when the token carries the lender tenantId', async () => {
    const { service, prisma } = build();

    await expect(
      service.invoice(
        claims({ role: 'client', clientId: 'client_1', tenantId: TENANT.id }),
        'invoice_1',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    // It must refuse before reading the row: existence is not confirmed.
    expect(prisma.subscriptionInvoice.findUnique).not.toHaveBeenCalled();
  });

  it('refuses to mint a signed invoice link for a borrower', async () => {
    const { service } = build();

    await expect(
      service.link(
        claims({ role: 'client', clientId: 'client_1', tenantId: TENANT.id }),
        'invoice',
        'invoice_1',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lets the lender read its own invoice', async () => {
    const { service, audit } = build();

    const { pdf } = await service.invoice(
      claims({ role: 'tenant_owner', tenantId: TENANT.id }),
      'invoice_1',
    );

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'document.generate', entityId: 'invoice_1' }),
    );
  });

  it('hides another lender’s invoice from staff', async () => {
    const { service } = build();

    await expect(
      service.invoice(claims({ role: 'tenant_staff', tenantId: OTHER_TENANT.id }), 'invoice_1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lets a platform admin read any invoice', async () => {
    const { service } = build();

    const { pdf } = await service.invoice(
      claims({ role: 'platform_admin', tenantId: null }),
      'invoice_1',
    );

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
