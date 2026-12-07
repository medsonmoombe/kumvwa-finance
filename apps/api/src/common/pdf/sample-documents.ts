import { formatKwacha } from './receipt';
import type { DocClient, DocLoan, DocTenant } from './documents';

/**
 * The sample set the layout is reviewed against.
 *
 * One realistic lender, one borrower, one loan with a mixed payment history:
 * enough to exercise a multi-page schedule, a partial balance, an overdue
 * instalment and every document builder.
 */
export const SAMPLE_TENANT: DocTenant = {
  name: 'Mkushi Savings & Credit Co-operative',
  address: 'Plot 42, Great North Road, Kabwe',
  email: 'finance@mkushisacco.co.zm',
  phone: '+260 215 222 344',
  tpin: '2001 3344 55',
  logo: null,
};

export const SAMPLE_CLIENT: DocClient = {
  name: 'Chanda Mwansa',
  phone: '+260 977 123 456',
};

export const SAMPLE_LOAN: DocLoan = {
  ref: 'LN-2026-004821',
  principalMinor: 800_000n,
  rateBps: 1_250,
  termCount: 6,
  frequency: 'monthly',
  feeMinor: 40_000n,
  totalDueMinor: 950_000n,
  paidMinor: 300_000n,
  status: 'active',
  createdAt: new Date('2026-08-14T09:00:00Z'),
  disbursedAt: new Date('2026-08-15T09:00:00Z'),
  termsHash: '9f2c41b7e0a85d36c14b7a0e5d92f8b3',
  installments: [
    {
      seq: 1,
      dueDate: new Date('2026-09-15T00:00:00Z'),
      amountMinor: 158_333n,
      interestMinor: 25_000n,
      paidMinor: 158_333n,
      penaltyMinor: 0n,
      status: 'paid',
    },
    {
      seq: 2,
      dueDate: new Date('2026-10-15T00:00:00Z'),
      amountMinor: 158_333n,
      interestMinor: 25_000n,
      paidMinor: 141_667n,
      penaltyMinor: 0n,
      status: 'partial',
    },
    {
      seq: 3,
      dueDate: new Date('2026-11-15T00:00:00Z'),
      amountMinor: 158_333n,
      interestMinor: 25_000n,
      paidMinor: 0n,
      penaltyMinor: 7_500n,
      status: 'overdue',
    },
    {
      seq: 4,
      dueDate: new Date('2026-12-15T00:00:00Z'),
      amountMinor: 158_334n,
      interestMinor: 25_000n,
      paidMinor: 0n,
      penaltyMinor: 0n,
      status: 'pending',
    },
    {
      seq: 5,
      dueDate: new Date('2027-01-15T00:00:00Z'),
      amountMinor: 158_334n,
      interestMinor: 25_000n,
      paidMinor: 0n,
      penaltyMinor: 0n,
      status: 'pending',
    },
    {
      seq: 6,
      dueDate: new Date('2027-02-15T00:00:00Z'),
      amountMinor: 158_333n,
      interestMinor: 25_000n,
      paidMinor: 0n,
      penaltyMinor: 0n,
      status: 'pending',
    },
  ],
  repayments: [
    {
      id: 'rpp_01HZX8K4Q2M7NB3T',
      amountMinor: 158_333n,
      interestMinor: 25_000n,
      kind: 'instalment',
      method: 'mobile_money',
      reference: 'MP260915.1042.A77120',
      createdAt: new Date('2026-09-15T10:42:00Z'),
    },
    {
      id: 'rpp_01J0A7B2C4D6E8F0',
      amountMinor: 141_667n,
      interestMinor: 22_500n,
      kind: 'instalment',
      method: 'cash',
      reference: 'CASH-0412',
      createdAt: new Date('2026-10-18T14:05:00Z'),
    },
  ],
};

/** The platform invoice a lender receives for December 2026. */
export const SAMPLE_INVOICE = {
  tenant: { ...SAMPLE_TENANT, id: 'tnt_sample' },
  invoice: {
    number: 'INV-2026-12-4KQ8P2',
    periodStart: new Date('2026-12-01T00:00:00Z'),
    periodEnd: new Date('2026-12-31T00:00:00Z'),
    issuedAt: new Date('2026-12-01T06:00:00Z'),
    dueAt: new Date('2026-12-15T00:00:00Z'),
    totalMinor: 95_000n,
    baseAmountMinor: 35_000n,
    slotAmountMinor: 60_000n,
    status: 'issued',
    paidAt: null,
    planName: 'Growth',
  },
};

/** A settled payment, for the generic receipt. */
export const SAMPLE_PAYMENT_RECEIPT = {
  tenant: SAMPLE_TENANT,
  client: SAMPLE_CLIENT,
  loan: SAMPLE_LOAN,
  repayment: {
    id: 'rpp_01HZX8K4Q2M7NB3T',
    amountMinor: 158_333n,
    interestMinor: 25_000n,
    kind: 'instalment',
    method: 'mobile_money',
    reference: 'MP260915.1042.A77120',
    createdAt: new Date('2026-09-15T10:42:00Z'),
  },
};

export const SAMPLE_CLEARED_LOAN: DocLoan = {
  ...SAMPLE_LOAN,
  paidMinor: SAMPLE_LOAN.totalDueMinor,
  status: 'cleared',
  installments: SAMPLE_LOAN.installments.map((row) => ({
    ...row,
    paidMinor: row.amountMinor,
    status: 'paid',
  })),
};

export const SAMPLE_ARREARS_NOTE = `${formatKwacha(165_833n)} overdue across 2 instalments.`;
