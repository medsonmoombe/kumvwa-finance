import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import {
  renderArrearsNotice,
  renderLoanAgreement,
  renderLoanStatement,
  renderRepaymentReceipt,
  renderSettlementCertificate,
  renderSubscriptionInvoice,
} from './documents';
import { SAMPLE_RECEIPT } from './sample-receipt';
import {
  SAMPLE_CLEARED_LOAN,
  SAMPLE_INVOICE,
  SAMPLE_LOAN,
  SAMPLE_PAYMENT_RECEIPT,
  SAMPLE_TENANT,
  SAMPLE_CLIENT,
} from './sample-documents';
import { hasBrandFonts } from './theme';

/**
 * Renders one of every document so the layout can be opened and checked.
 *
 *   pnpm --filter api docs:sample [output-directory]
 *
 * Uncompressed on purpose: the text stays greppable, which is how a reviewer
 * confirms a figure actually made it onto the page (and how `rg "K 8,000.00"`
 * catches a broken money column).
 *
 * Then rasterise them to look at:
 *   python apps/api/scripts/pdf-preview.py apps/api/tmp/pdf-samples
 */
async function main(): Promise<void> {
  const dir = resolve(process.argv[2] ?? join(process.cwd(), 'tmp', 'pdf-samples'));
  await mkdir(dir, { recursive: true });

  const generatedAt = new Date('2026-12-06T08:00:00Z');

  const files: Array<{ name: string; pdf: Promise<Buffer> }> = [
    {
      name: '01-loan-agreement.pdf',
      pdf: renderLoanAgreement({
        tenant: SAMPLE_TENANT,
        client: SAMPLE_CLIENT,
        loan: SAMPLE_LOAN,
      }),
    },
    {
      name: '02-statement.pdf',
      pdf: renderLoanStatement({
        tenant: SAMPLE_TENANT,
        client: SAMPLE_CLIENT,
        loan: SAMPLE_LOAN,
        generatedAt,
      }),
    },
    {
      name: '03-repayment-receipt.pdf',
      pdf: renderRepaymentReceipt(SAMPLE_PAYMENT_RECEIPT),
    },
    {
      name: '04-settlement-certificate.pdf',
      pdf: renderSettlementCertificate({
        tenant: SAMPLE_TENANT,
        client: SAMPLE_CLIENT,
        loan: SAMPLE_CLEARED_LOAN,
        generatedAt,
      }),
    },
    {
      name: '05-arrears-notice.pdf',
      pdf: renderArrearsNotice({
        tenant: SAMPLE_TENANT,
        client: SAMPLE_CLIENT,
        loan: SAMPLE_LOAN,
        generatedAt,
      }),
    },
    {
      name: '06-platform-invoice.pdf',
      pdf: renderSubscriptionInvoice(SAMPLE_INVOICE),
    },
  ];

  for (const file of files) {
    const target = join(dir, file.name);
    await mkdir(dirname(target), { recursive: true });
    const pdf = await file.pdf;
    await writeFile(target, pdf);
    process.stdout.write(`${file.name.padEnd(30)} ${pdf.length.toLocaleString()} bytes\n`);
  }

  const receipt = await renderReceiptSample();
  const receiptTarget = join(dir, '07-generic-receipt.pdf');
  await writeFile(receiptTarget, receipt);
  process.stdout.write(
    `${'07-generic-receipt.pdf'.padEnd(30)} ${receipt.length.toLocaleString()} bytes\n`,
  );

  if (!hasBrandFonts()) {
    process.stderr.write(
      '\nWARNING: IBM Plex Sans was not found; the PDFs fell back to Helvetica.\n',
    );
  }

  process.stdout.write(`\nWrote ${files.length + 1} samples to ${dir}\n`);
}

async function renderReceiptSample(): Promise<Buffer> {
  const { renderReceipt } = await import('./receipt');
  return renderReceipt({ ...SAMPLE_RECEIPT, compress: false });
}

void main();
