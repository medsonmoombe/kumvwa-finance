import { PdfLayout, type PdfIssuer, type PdfTableColumn, type PdfTableRow } from './layout';

export interface ReceiptParty {
  name: string;
  lines?: readonly string[];
}

export interface ReceiptLineItem {
  description: string;
  /** Period, unit basis or provider note printed under the description. */
  note?: string;
  quantity?: string;
  unitPrice?: string;
  amount: string;
}

export interface ReceiptPayment {
  method: string;
  note?: string;
  date: string;
  amount: string;
  receiptNumber: string;
}

export interface ReceiptData {
  title?: string;
  issuer: ReceiptParty & { mark?: PdfIssuer };
  /** Invoice number, receipt number, date paid — in the order they print. */
  fields: ReadonlyArray<{ label: string; value: string }>;
  billTo: ReceiptParty;
  /** The single line the page exists for, e.g. "K 950.00 paid on 3 December 2026". */
  headline: string;
  items: readonly ReceiptLineItem[];
  totals: ReadonlyArray<{ label: string; value: string; emphasis?: boolean }>;
  payments?: readonly ReceiptPayment[];
  footerNote?: string;
  /** Bottom-left of every page: the issuer line, not a legal blurb. */
  footerLabel?: string;
  /** QA only — see `PdfLayoutOptions.compress`. */
  compress?: boolean;
}

const ITEM_COLUMNS: readonly PdfTableColumn[] = [
  { header: 'Description', width: 58 },
  { header: 'Qty', width: 12, align: 'right' },
  { header: 'Unit price', width: 15, align: 'right' },
  { header: 'Amount', width: 15, align: 'right' },
];

const PAYMENT_COLUMNS: readonly PdfTableColumn[] = [
  { header: 'Payment method', width: 38 },
  { header: 'Date', width: 22 },
  { header: 'Amount paid', width: 20, align: 'right' },
  { header: 'Receipt number', width: 20, align: 'right' },
];

/**
 * Minor units (ngwee) to the console's money string: `K 1,234.56`.
 *
 * Kept identical to `apps/console/src/lib/format.ts` so a receipt and the
 * screen that issued it can never disagree about a figure.
 */
export function formatKwacha(minor: bigint | number | string): string {
  const amount = Number(minor) / 100;
  return `K ${amount.toLocaleString('en-ZM', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * A platform receipt, used for the sample render.
 *
 * Loan receipts are rendered by `renderRepaymentReceipt` in `documents.ts`,
 * which knows the loan and borrower; this generic shape stays for callers that
 * have an invoice and a payment rather than a loan.
 */
export async function renderReceipt(data: ReceiptData): Promise<Buffer> {
  const title = data.title ?? 'Receipt';
  const total = data.totals.find((row) => row.emphasis)?.value ?? data.totals.at(-1)?.value ?? '';

  const layout = new PdfLayout({
    title,
    kicker: 'Proof of payment',
    reference: data.fields[0]?.value,
    issuer: data.issuer.mark ?? {
      name: data.issuer.name,
      lines: data.issuer.lines ?? [],
      legalLine: data.footerLabel ?? `${data.issuer.name}`,
      poweredByKumvwa: true,
    },
    meta: data.fields.map((field) => ({ label: field.label, value: field.value })),
    stamp: { text: 'Paid', tone: 'paid' },
    compress: data.compress,
  });

  layout.parties([
    { title: 'From', name: data.issuer.name, lines: data.issuer.lines ?? [] },
    { title: 'Bill to', name: data.billTo.name, lines: data.billTo.lines ?? [] },
  ]);

  layout.hero({ label: 'Amount paid', value: total, note: data.headline });

  const itemRows: PdfTableRow[] = data.items.map((item) => ({
    cells: [item.description, item.quantity ?? '', item.unitPrice ?? '', item.amount],
    note: item.note,
  }));
  // The totals block owns the separator under the items.
  layout.table(ITEM_COLUMNS, itemRows, { footerRule: false });
  layout.totals(data.totals);

  if (data.payments && data.payments.length > 0) {
    layout.section('Payment history');
    const paymentRows: PdfTableRow[] = data.payments.map((payment) => ({
      cells: [payment.method, payment.date, payment.amount, payment.receiptNumber],
      note: payment.note,
    }));
    layout.table(PAYMENT_COLUMNS, paymentRows);
  }

  if (data.footerNote) {
    layout.callout(data.footerNote);
  }

  return layout.finish();
}
