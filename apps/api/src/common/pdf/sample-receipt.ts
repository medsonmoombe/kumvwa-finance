import { formatKwacha, type ReceiptData } from './receipt';

/**
 * A realistic platform-billing receipt: Kumvwa billing a lender for the
 * monthly plan plus six extra client slots. It exists so the layout can be
 * reviewed, and so the first integration has a shape to copy.
 */
export const SAMPLE_RECEIPT: ReceiptData = {
  issuer: {
    name: 'Kumvwa Finance',
    lines: ['Cairo Road, Lusaka', 'Zambia', 'TPIN 1024 5678 90', 'support@kumvwa.co.zm'],
    mark: {
      name: 'Kumvwa Finance',
      lines: ['Cairo Road', 'Lusaka, Zambia', 'support@kumvwa.co.zm'],
      legalLine:
        'Kumvwa Finance · Cairo Road, Lusaka, Zambia · support@kumvwa.co.zm · Software provider, not a lender',
      brand: 'kumvwa',
      monogram: 'K',
    },
  },
  fields: [
    { label: 'Invoice number', value: 'INV-2026-12-4KQ8P2' },
    { label: 'Receipt number', value: 'RCPT-2026-12-0042' },
    { label: 'Date paid', value: '3 December 2026' },
  ],
  billTo: {
    name: 'Mkushi Savings & Credit Co-operative',
    lines: [
      'Plot 42, Great North Road',
      'Kabwe, Central Province',
      'TPIN 2001 3344 55',
      'finance@mkushisacco.co.zm',
    ],
  },
  headline: `${formatKwacha(95_000)} paid on 3 December 2026`,
  items: [
    {
      description: 'Kumvwa lender plan',
      note: 'December 2026 · 1, 31 December 2026',
      quantity: '1',
      unitPrice: 'K 350.00',
      amount: 'K 350.00',
    },
    {
      description: 'Extra client slots',
      note: '6 clients beyond the 3 included · K 100.00 each',
      quantity: '6',
      unitPrice: 'K 100.00',
      amount: 'K 600.00',
    },
  ],
  totals: [
    { label: 'Subtotal', value: 'K 950.00' },
    { label: 'Amount paid', value: 'K 950.00', emphasis: true },
  ],
  payments: [
    {
      method: 'MTN MoMo · 0967',
      note: 'Settled over mobile money · provider reference MP260312.1421.A55219',
      date: '3 December 2026',
      amount: 'K 950.00',
      receiptNumber: 'RCPT-2026-12-0042',
    },
  ],
  footerNote:
    'Paid in full against invoice INV-2026-12-4KQ8P2. Keep this receipt: it is your proof of payment. Kumvwa Finance provides software only and is not a lender.',
  footerLabel: 'Kumvwa Finance · support@kumvwa.co.zm',
};
