import {
  PdfLayout,
  type PdfIssuer,
  type PdfPartyBlock,
  type PdfTableColumn,
  type PdfTableRow,
} from './layout';
import { formatKwacha } from './receipt';
import { KUMVWA, PALETTE } from './theme';

export interface DocTenant {
  name: string;
  address?: string | null;
  tpin?: string | null;
  email?: string | null;
  phone?: string | null;
  /** Lender logo bytes; the letterhead falls back to a monogram plate. */
  logo?: Buffer | null;
}

export interface DocClient {
  name: string;
  phone?: string | null;
}

export interface DocInstallment {
  seq: number;
  dueDate: Date;
  amountMinor: bigint;
  interestMinor: bigint;
  paidMinor: bigint;
  penaltyMinor: bigint;
  status: string;
}

export interface DocRepayment {
  id: string;
  amountMinor: bigint;
  interestMinor: bigint;
  kind: string;
  method: string;
  reference: string | null;
  createdAt: Date;
}

export interface DocLoan {
  ref: string;
  principalMinor: bigint;
  rateBps: number;
  termCount: number;
  frequency: string;
  feeMinor: bigint;
  totalDueMinor: bigint;
  paidMinor: bigint;
  status: string;
  createdAt: Date;
  disbursedAt: Date | null;
  termsHash: string | null;
  installments: DocInstallment[];
  repayments: DocRepayment[];
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** 3 December 2026 — the same wording every document and email uses. */
export function longDate(value: Date): string {
  return `${value.getUTCDate()} ${MONTHS[value.getUTCMonth()]} ${value.getUTCFullYear()}`;
}

function monthYear(value: Date): string {
  return `${MONTHS[value.getUTCMonth()]} ${value.getUTCFullYear()}`;
}

function statusLabel(status: string): string {
  const words = status.replaceAll('_', ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function frequencyLabel(frequency: string): string {
  if (frequency === 'weekly') return 'Weekly';
  if (frequency === 'fortnightly') return 'Every two weeks';
  return 'Monthly';
}

function initials(name: string): string {
  const letters = name
    .split(/\s+/)
    .filter((word) => /[a-z]/i.test(word))
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');
  return letters || 'K';
}

/**
 * What the borrower actually owes today.
 *
 * `totalDue` is the scheduled cost of credit; penalties are accrued on top of
 * it, so a figure that ignores them would disagree with the schedule and the
 * statement on the same document.
 */
function outstanding(loan: DocLoan): bigint {
  const penalties = loan.installments.reduce(
    (sum, row) => sum + (row.status === 'paid' ? 0n : row.penaltyMinor),
    0n,
  );
  const due = loan.totalDueMinor + penalties - loan.paidMinor;
  return due > 0n ? due : 0n;
}

function accruedPenalties(loan: DocLoan): bigint {
  return loan.installments.reduce(
    (sum, row) => sum + (row.status === 'paid' ? 0n : row.penaltyMinor),
    0n,
  );
}

function tenantContact(tenant: DocTenant): string[] {
  return [
    tenant.address ?? '',
    tenant.tpin ? `TPIN ${tenant.tpin}` : '',
    tenant.email ?? '',
    tenant.phone ?? '',
  ].filter((line) => line.length > 0);
}

/**
 * The lender is the issuer of every borrower-facing document.
 *
 * The loan is between the lender and the borrower; Kumvwa supplies the
 * software. Printing Kumvwa as the issuer would misstate who the borrower's
 * counterparty is, so the platform appears only in the footer disclaimer.
 */
function lenderIssuer(tenant: DocTenant): PdfIssuer {
  const legal = [`${tenant.name}`, tenant.tpin ? `TPIN ${tenant.tpin}` : '', tenant.email ?? '']
    .filter((part) => part.length > 0)
    .join(' · ');

  return {
    name: tenant.name,
    // Only the two lines that fit beside the document title. The full address
    // and contacts print in the party block below, where there is room.
    lines: [tenant.address ?? '', tenant.email ?? ''].filter((line) => line.length > 0),
    legalLine: legal,
    logo: tenant.logo ?? null,
    monogram: initials(tenant.name),
    poweredByKumvwa: true,
    brand: 'lender',
  };
}

const KUMVWA_ISSUER: PdfIssuer = {
  name: KUMVWA.name,
  lines: KUMVWA.lines,
  legalLine: KUMVWA.legalLine,
  monogram: 'K',
  brand: 'kumvwa',
};

function lenderParty(tenant: DocTenant): PdfPartyBlock {
  return { title: 'Lender', name: tenant.name, lines: tenantContact(tenant) };
}

function borrowerParty(client: DocClient): PdfPartyBlock {
  return {
    title: 'Borrower',
    name: client.name,
    lines: [client.phone ?? ''].filter((line) => line.length > 0),
  };
}

const SCHEDULE_COLUMNS: readonly PdfTableColumn[] = [
  { header: 'Instalment', width: 13 },
  { header: 'Due date', width: 25 },
  { header: 'Interest', width: 20, align: 'right' },
  { header: 'Amount due', width: 22, align: 'right' },
  { header: 'Status', width: 20, align: 'right' },
];

/**
 * The credit agreement between the lender and the borrower, with the schedule
 * as an annexure.
 *
 * It is rendered from the frozen columns and the terms hash is printed, so the
 * copy a borrower files can always be checked against what the platform holds.
 */
export async function renderLoanAgreement(input: {
  tenant: DocTenant;
  client: DocClient;
  loan: DocLoan;
}): Promise<Buffer> {
  const { tenant, client, loan } = input;
  const advanced = loan.disbursedAt ?? loan.createdAt;

  const layout = new PdfLayout({
    title: 'Loan Agreement',
    kicker: 'Loan document',
    reference: loan.ref,
    issuer: lenderIssuer(tenant),
    subject: `Loan agreement ${loan.ref}`,
    meta: [
      { label: 'Agreement', value: loan.ref },
      { label: 'Date advanced', value: longDate(advanced) },
      { label: 'Term', value: `${loan.termCount} × ${frequencyLabel(loan.frequency)}` },
      { label: 'Status', value: statusLabel(loan.status) },
    ],
  });

  layout.parties([lenderParty(tenant), borrowerParty(client)]);

  layout.hero({
    label: 'Principal advanced',
    value: formatKwacha(loan.principalMinor),
    note: `Advanced on ${longDate(advanced)} · repayable over ${loan.termCount} ${frequencyLabel(
      loan.frequency,
    ).toLowerCase()} instalments`,
  });

  layout.section('The agreement');
  layout.paragraph(
    `This agreement is made between ${tenant.name} (the lender) and ${client.name} (the borrower). ` +
      `The lender advanced the principal shown above and the borrower agreed to repay it, with the ` +
      `interest and fees set out below, in the instalments scheduled in this document.`,
  );
  layout.paragraph(
    `The borrower may settle this loan early. The settlement figure is the outstanding principal ` +
      `plus interest and any penalty accrued to the settlement date. Penalties for late payment ` +
      `follow the product terms and continue to accrue until the overdue amount is paid.`,
  );

  layout.section('Loan terms');
  layout.table(
    [
      { header: 'Term', width: 62 },
      { header: 'Value', width: 38, align: 'right' },
    ],
    [
      { cells: ['Principal advanced', formatKwacha(loan.principalMinor)] },
      { cells: ['Interest rate (flat)', `${(loan.rateBps / 100).toFixed(2)}%`] },
      {
        cells: ['Repayment', `${loan.termCount} × ${frequencyLabel(loan.frequency).toLowerCase()}`],
      },
      { cells: ['Origination fee', formatKwacha(loan.feeMinor)] },
      {
        cells: [
          'Interest charged',
          formatKwacha(loan.totalDueMinor - loan.principalMinor - loan.feeMinor),
        ],
      },
      { cells: ['Total cost of credit', formatKwacha(loan.totalDueMinor)], emphasis: true },
    ],
    { padding: 6, zebra: false },
  );

  layout.section('Repayment schedule');
  const schedule: PdfTableRow[] = loan.installments.map((row) => ({
    cells: [
      String(row.seq),
      longDate(row.dueDate),
      formatKwacha(row.interestMinor),
      formatKwacha(row.amountMinor + row.penaltyMinor),
      row.status === 'paid' ? 'Paid' : row.status === 'overdue' ? 'Overdue' : 'Pending',
    ],
  }));
  layout.table(SCHEDULE_COLUMNS, schedule, { footerRule: false, padding: 6, zebra: true });
  const penalties = accruedPenalties(loan);
  layout.totals([
    { label: 'Total repayable', value: formatKwacha(loan.totalDueMinor) },
    ...(penalties > 0n ? [{ label: 'Penalties accrued', value: formatKwacha(penalties) }] : []),
    { label: 'Paid to date', value: formatKwacha(loan.paidMinor) },
    { label: 'Outstanding', value: formatKwacha(outstanding(loan)), emphasis: true },
  ]);

  layout.section('Signatures');
  layout.paragraph(
    `The borrower confirms they have read and understood the terms above and received a copy of ` +
      `this agreement. Repayment is between the borrower and ${tenant.name}. Kumvwa Finance ` +
      `provides the software on which this loan is recorded and is not a party to this agreement.`,
    { size: 8.6 },
  );
  layout.signatures([
    { role: 'For the lender', name: tenant.name, note: 'Name, signature and date' },
    { role: 'Borrower', name: client.name, note: 'Signature and date' },
  ]);

  if (loan.termsHash) {
    layout.spacer(4);
    layout.paragraph(`Terms fingerprint ${loan.termsHash}`, {
      muted: true,
      size: 6.9,
    });
  }

  return layout.finish();
}

const STATEMENT_COLUMNS: readonly PdfTableColumn[] = [
  { header: 'Date', width: 19 },
  { header: 'Description', width: 39 },
  { header: 'Charge', width: 14, align: 'right' },
  { header: 'Payment', width: 14, align: 'right' },
  { header: 'Balance', width: 14, align: 'right' },
];

/** Account statement: every charge and payment in date order, with a running balance. */
export async function renderLoanStatement(input: {
  tenant: DocTenant;
  client: DocClient;
  loan: DocLoan;
  generatedAt: Date;
}): Promise<Buffer> {
  const { tenant, client, loan, generatedAt } = input;

  const layout = new PdfLayout({
    title: 'Statement of Account',
    kicker: 'Loan document',
    reference: loan.ref,
    issuer: lenderIssuer(tenant),
    subject: `Statement of account ${loan.ref}`,
    meta: [
      { label: 'Loan', value: loan.ref },
      { label: 'Statement date', value: longDate(generatedAt) },
      { label: 'Borrower', value: client.name },
      { label: 'Status', value: statusLabel(loan.status) },
    ],
  });

  layout.parties([lenderParty(tenant), borrowerParty(client)]);

  layout.hero({
    label: 'Balance outstanding',
    value: formatKwacha(outstanding(loan)),
    note: `As at ${longDate(generatedAt)} · total repayable ${formatKwacha(loan.totalDueMinor)}`,
  });

  type Entry = { at: Date; label: string; charge: bigint; payment: bigint; penalty: bigint };
  const entries: Entry[] = [
    ...loan.installments.map((row) => ({
      at: row.dueDate,
      label: `Instalment ${row.seq}`,
      charge: row.amountMinor + row.penaltyMinor,
      payment: 0n,
      penalty: row.penaltyMinor,
    })),
    ...loan.repayments.map((row) => ({
      at: row.createdAt,
      label:
        row.kind === 'rollover_interest'
          ? 'Extension fee paid'
          : `Payment received · ${row.method.replaceAll('_', ' ')}`,
      charge: 0n,
      payment: row.amountMinor,
      penalty: 0n,
    })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  let balance = 0n;
  const rows: PdfTableRow[] = entries.map((entry) => {
    balance += entry.charge - entry.payment;
    return {
      cells: [
        longDate(entry.at),
        entry.label,
        entry.charge > 0n ? formatKwacha(entry.charge) : '',
        entry.payment > 0n ? formatKwacha(entry.payment) : '',
        formatKwacha(balance),
      ],
      note: entry.penalty > 0n ? `Includes ${formatKwacha(entry.penalty)} penalty` : undefined,
    };
  });

  layout.section(`Activity from ${monthYear(loan.createdAt)}`);
  layout.table(STATEMENT_COLUMNS, rows, { footerRule: false });
  const penalties = accruedPenalties(loan);
  layout.totals([
    { label: 'Total charged', value: formatKwacha(loan.totalDueMinor) },
    ...(penalties > 0n ? [{ label: 'Penalties accrued', value: formatKwacha(penalties) }] : []),
    { label: 'Total paid', value: formatKwacha(loan.paidMinor) },
    { label: 'Balance due', value: formatKwacha(balance > 0n ? balance : 0n), emphasis: true },
  ]);

  if (loan.status === 'cleared') {
    layout.callout(
      `This loan is settled in full. ${tenant.name} confirms there is no outstanding balance on ` +
        `${loan.ref} as at ${longDate(generatedAt)}.`,
    );
  } else {
    layout.paragraph(
      `This statement records the account as at ${longDate(generatedAt)}. Please contact ` +
        `${tenant.name} if any entry does not match your records.`,
      { muted: true, size: 8.4 },
    );
  }

  return layout.finish();
}

/** A receipt for one repayment (or extension fee) on a loan. */
export async function renderRepaymentReceipt(input: {
  tenant: DocTenant;
  client: DocClient;
  loan: DocLoan;
  repayment: DocRepayment;
}): Promise<Buffer> {
  const { tenant, client, loan, repayment } = input;

  const receiptNo = `RCPT-${repayment.createdAt.getUTCFullYear()}-${repayment.id
    .slice(-8)
    .toUpperCase()}`;
  const label = repayment.kind === 'rollover_interest' ? 'Loan extension fee' : 'Loan repayment';

  const layout = new PdfLayout({
    title: 'Payment Receipt',
    kicker: 'Proof of payment',
    reference: receiptNo,
    issuer: lenderIssuer(tenant),
    subject: `Receipt for ${loan.ref}`,
    stamp: { text: 'Paid', tone: 'paid' },
    meta: [
      { label: 'Receipt no.', value: receiptNo },
      { label: 'Loan', value: loan.ref },
      { label: 'Date paid', value: longDate(repayment.createdAt) },
      { label: 'Method', value: statusLabel(repayment.method) },
    ],
  });

  layout.parties([lenderParty(tenant), borrowerParty(client)]);

  layout.hero({
    label: 'Amount paid',
    value: formatKwacha(repayment.amountMinor),
    note: `Received on ${longDate(repayment.createdAt)} against loan ${loan.ref}`,
  });

  layout.section('Payment detail');
  layout.table(
    [
      { header: 'Description', width: 62 },
      { header: 'Amount', width: 38, align: 'right' },
    ],
    [
      {
        cells: [label, formatKwacha(repayment.amountMinor)],
        note: `${loan.ref} · interest portion ${formatKwacha(repayment.interestMinor)}`,
      },
    ],
    { footerRule: false },
  );
  layout.totals([
    { label: 'Balance after payment', value: formatKwacha(outstanding(loan)) },
    { label: 'Total paid', value: formatKwacha(repayment.amountMinor), emphasis: true },
  ]);

  if (repayment.reference) {
    layout.section('Payment information');
    layout.fields([
      { label: 'Payment method', value: statusLabel(repayment.method) },
      { label: 'Provider reference', value: repayment.reference },
    ]);
  }

  layout.callout(
    `Keep this receipt: it is proof of payment against ${loan.ref}. If a figure here does not ` +
      `match your records, contact ${tenant.name} quoting receipt ${receiptNo}.`,
  );

  return layout.finish();
}

/** A certificate confirming a cleared loan, for other lenders or an employer. */
export async function renderSettlementCertificate(input: {
  tenant: DocTenant;
  client: DocClient;
  loan: DocLoan;
  generatedAt: Date;
}): Promise<Buffer> {
  const { tenant, client, loan, generatedAt } = input;

  const layout = new PdfLayout({
    title: 'Certificate of Settlement',
    kicker: 'Borrower document',
    reference: loan.ref,
    issuer: lenderIssuer(tenant),
    subject: `Settlement certificate ${loan.ref}`,
    meta: [
      { label: 'Loan', value: loan.ref },
      { label: 'Date issued', value: longDate(generatedAt) },
      { label: 'Borrower', value: client.name },
      { label: 'Status', value: 'Settled in full' },
    ],
  });

  layout.parties([lenderParty(tenant), borrowerParty(client)]);

  layout.hero({
    label: 'Balance outstanding',
    value: formatKwacha(0n),
    note: `Settled as at ${longDate(generatedAt)} · loan ${loan.ref}`,
  });

  layout.section('Certificate');
  layout.paragraph(
    `${tenant.name} certifies that ${client.name} has repaid loan ${loan.ref} in full and that no ` +
      `amount remains outstanding on the account as at ${longDate(generatedAt)}. This certificate ` +
      `is issued at the borrower's request and may be shown to another lender or an employer.`,
  );

  layout.table(
    [
      { header: 'Item', width: 62 },
      { header: 'Amount', width: 38, align: 'right' },
    ],
    [
      { cells: ['Principal advanced', formatKwacha(loan.principalMinor)] },
      { cells: ['Interest and fees', formatKwacha(loan.totalDueMinor - loan.principalMinor)] },
      { cells: ['Total repaid', formatKwacha(loan.paidMinor)], emphasis: true },
    ],
    { footerRule: false },
  );

  layout.signatures([
    { role: 'For the lender', name: tenant.name, note: 'Name, signature and date' },
  ]);

  layout.spacer(6);
  layout.paragraph(
    `This certificate concerns loan ${loan.ref} only and does not affect any other account the ` +
      `borrower may hold with ${tenant.name}.`,
    { muted: true, size: 7.8 },
  );

  return layout.finish();
}

/** A demand notice listing every overdue instalment, with days late. */
export async function renderArrearsNotice(input: {
  tenant: DocTenant;
  client: DocClient;
  loan: DocLoan;
  generatedAt: Date;
}): Promise<Buffer> {
  const { tenant, client, loan, generatedAt } = input;
  const overdue = loan.installments.filter(
    (row) => row.status !== 'paid' && row.dueDate.getTime() < generatedAt.getTime(),
  );
  const overdueMinor = overdue.reduce((sum, row) => sum + row.amountMinor + row.penaltyMinor, 0n);

  const layout = new PdfLayout({
    title: 'Notice of Arrears',
    kicker: 'Demand for payment',
    reference: loan.ref,
    issuer: lenderIssuer(tenant),
    subject: `Arrears notice ${loan.ref}`,
    stamp: { text: 'Overdue', tone: 'overdue' },
    meta: [
      { label: 'Loan', value: loan.ref },
      { label: 'Notice date', value: longDate(generatedAt) },
      { label: 'Overdue instalments', value: String(overdue.length) },
      { label: 'Borrower', value: client.name },
    ],
  });

  layout.parties([lenderParty(tenant), borrowerParty(client)]);

  layout.hero({
    label: 'Amount overdue',
    value: formatKwacha(overdueMinor),
    note: `${overdue.length} instalment${overdue.length === 1 ? '' : 's'} past due as at ${longDate(
      generatedAt,
    )}`,
  });

  layout.section('Overdue instalments');
  layout.table(
    [
      { header: 'Instalment', width: 14 },
      { header: 'Due date', width: 26 },
      { header: 'Days late', width: 16, align: 'right' },
      { header: 'Penalty', width: 20, align: 'right' },
      { header: 'Amount due', width: 24, align: 'right' },
    ],
    overdue.map((row) => ({
      cells: [
        String(row.seq),
        longDate(row.dueDate),
        String(
          Math.max(0, Math.floor((generatedAt.getTime() - row.dueDate.getTime()) / 86_400_000)),
        ),
        formatKwacha(row.penaltyMinor),
        formatKwacha(row.amountMinor + row.penaltyMinor),
      ],
    })),
    { footerRule: false },
  );
  layout.totals([{ label: 'Total overdue', value: formatKwacha(overdueMinor), emphasis: true }]);

  layout.callout(
    `Payment of ${formatKwacha(overdueMinor)} is now due. Please settle this amount with ` +
      `${tenant.name} immediately. Penalties continue to accrue on overdue amounts until they are ` +
      `paid, and continued non-payment may lead to further collection action permitted by your ` +
      `agreement.`,
    { tone: 'danger' },
  );

  layout.paragraph(
    `This notice is issued by ${tenant.name}. If you believe it is wrong, contact the lender ` +
      `quoting loan ${loan.ref} before making a payment.`,
    { muted: true, size: 7.8 },
  );

  return layout.finish();
}

/**
 * Platform invoice: Kumvwa billing a lender for the monthly plan.
 *
 * This is the only document in the set the platform issues in its own name, and
 * it is also the only one a borrower must never be able to fetch: it carries
 * the lender's commercial terms with Kumvwa.
 */
export async function renderSubscriptionInvoice(input: {
  tenant: DocTenant & { id: string };
  invoice: {
    number: string;
    periodStart: Date;
    periodEnd: Date;
    issuedAt: Date;
    dueAt: Date;
    totalMinor: bigint;
    baseAmountMinor: bigint;
    slotAmountMinor: bigint;
    status: string;
    paidAt: Date | null;
    planName: string | null;
  };
}): Promise<Buffer> {
  const { tenant, invoice } = input;

  const stamp =
    invoice.status === 'paid'
      ? ({ text: 'Paid', tone: 'paid' } as const)
      : invoice.status === 'void'
        ? ({ text: 'Void', tone: 'void' } as const)
        : invoice.status !== 'draft' && invoice.dueAt.getTime() < Date.now()
          ? ({ text: 'Overdue', tone: 'overdue' } as const)
          : undefined;

  const layout = new PdfLayout({
    title: 'Platform Invoice',
    kicker: 'Platform billing',
    reference: invoice.number,
    issuer: KUMVWA_ISSUER,
    subject: `Kumvwa invoice ${invoice.number}`,
    stamp,
    meta: [
      { label: 'Invoice number', value: invoice.number },
      { label: 'Issued', value: longDate(invoice.issuedAt) },
      { label: 'Due', value: longDate(invoice.dueAt) },
      { label: 'Status', value: statusLabel(invoice.status) },
    ],
  });

  layout.parties([
    {
      title: 'Billed to',
      name: tenant.name,
      lines: tenantContact(tenant),
    },
    {
      title: 'Payable to',
      name: KUMVWA.name,
      lines: invoice.paidAt ? [...KUMVWA.lines, `Paid ${longDate(invoice.paidAt)}`] : KUMVWA.lines,
    },
  ]);

  layout.hero({
    label: invoice.paidAt ? 'Amount paid' : 'Amount due',
    value: formatKwacha(invoice.totalMinor),
    note: `${monthYear(invoice.periodStart)} · ${longDate(invoice.periodStart)} to ${longDate(
      invoice.periodEnd,
    )}`,
  });

  const rows: PdfTableRow[] = [
    {
      cells: [
        invoice.planName ? `${invoice.planName} plan` : 'Monthly platform plan',
        '1',
        formatKwacha(invoice.baseAmountMinor),
        formatKwacha(invoice.baseAmountMinor),
      ],
      note: `Platform subscription · ${monthYear(invoice.periodStart)}`,
    },
  ];
  if (invoice.slotAmountMinor > 0n) {
    rows.push({
      cells: ['Extra client slots', '', '', formatKwacha(invoice.slotAmountMinor)],
      note: 'Additional clients beyond the plan floor for this period',
    });
  }

  layout.section('Charges');
  layout.table(
    [
      { header: 'Description', width: 58 },
      { header: 'Qty', width: 12, align: 'right' },
      { header: 'Unit price', width: 15, align: 'right' },
      { header: 'Amount', width: 15, align: 'right' },
    ],
    rows,
    { footerRule: false },
  );
  layout.totals([
    { label: 'Subtotal', value: formatKwacha(invoice.totalMinor) },
    {
      label: invoice.paidAt ? 'Amount paid' : 'Amount due',
      value: formatKwacha(invoice.totalMinor),
      emphasis: true,
    },
  ]);

  if (invoice.paidAt) {
    layout.section('Payment history');
    layout.table(
      [
        { header: 'Method', width: 40 },
        { header: 'Date', width: 22 },
        { header: 'Amount', width: 20, align: 'right' },
        { header: 'Invoice', width: 18, align: 'right' },
      ],
      [
        {
          cells: [
            'Platform billing',
            longDate(invoice.paidAt),
            formatKwacha(invoice.totalMinor),
            invoice.number,
          ],
          note: 'Settled against the platform account',
        },
      ],
    );
  }

  layout.callout(
    `Pay this invoice from the console under Settings, Billing. Billing enquiries: ${KUMVWA.email}. ` +
      `Kumvwa Finance provides software only and is not a lender.`,
  );

  layout.paragraph(
    `This invoice is issued to ${tenant.name} and is confidential to the lender and Kumvwa ` +
      `Finance. It must not be shared with borrowers or third parties.`,
    { muted: true, size: 7.4, color: PALETTE.muted },
  );

  return layout.finish();
}
