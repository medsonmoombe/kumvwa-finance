import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Print identity for every document Kumvwa renders: black ink on white paper.
 *
 * These documents get printed on mono laser printers, photocopied and scanned,
 * so there is no colour in them at all — structure comes from weight, rules and
 * flat grey tints that survive a bad copier. Do not hard-code a hex in a
 * document builder: add it here and use the token.
 */
export const PALETTE = {
  /** Headings, rules, the emphasis band. */
  ink: '#111111',
  /** Body copy. Deliberately not #000: 100K on laser looks heavier than it reads. */
  body: '#222222',
  muted: '#4F4F4F',
  faint: '#7A7A7A',
  hairline: '#CFCFCF',
  /** Table zebra and meta bands. Light enough to stay clean in a photocopy. */
  wash: '#F4F4F4',
  washStrong: '#E9E9E9',
  white: '#FFFFFF',
} as const;

/** A4 points, and the geometry every page shares. */
export const GEOMETRY = {
  margin: 48,
  /** Space reserved under the content for the footer band. */
  footerZone: 72,
  /** Height of the letterhead block, from the top edge to the body. */
  letterhead: 150,
  /** Continuation pages repeat a 30pt running head instead of the letterhead. */
  runningHead: 46,
} as const;

/**
 * One typeface, four weights, deliberately few sizes.
 *
 * IBM Plex Sans (SIL OFL, licence text ships beside the files) is embedded and
 * subset by pdfkit: neutral enough for an invoice, institutional enough for a
 * credit agreement, and it has the figures a money column needs.
 */
export const FONTS = {
  regular: 'Plex-Regular',
  medium: 'Plex-Medium',
  semibold: 'Plex-SemiBold',
  bold: 'Plex-Bold',
} as const;

export type PdfFont = (typeof FONTS)[keyof typeof FONTS];

/** Point sizes. Keep the steps; a document with nine sizes looks amateur. */
export const TYPE = {
  display: 24,
  h1: 16.5,
  h2: 8,
  body: 9.3,
  bodyLarge: 10,
  small: 8.4,
  label: 7.2,
  micro: 6.9,
} as const;

/** Line spacing multiplier for running text. */
export const LEADING = 1.42;

/**
 * Kumvwa's own details, printed on platform invoices and in every footer.
 * These are the values a lender would use to pay or dispute a bill, so they
 * belong in one place rather than inline in the invoice builder.
 */
export const KUMVWA = {
  name: 'Kumvwa Finance',
  lines: ['Cairo Road', 'Lusaka, Zambia', 'support@kumvwa.co.zm'],
  email: 'support@kumvwa.co.zm',
  legalLine:
    'Kumvwa Finance · Cairo Road, Lusaka, Zambia · support@kumvwa.co.zm · Software provider, not a lender',
} as const;

const FONT_FILES: Record<string, string> = {
  [FONTS.regular]: 'IBMPlexSans-Regular.ttf',
  [FONTS.medium]: 'IBMPlexSans-Medium.ttf',
  [FONTS.semibold]: 'IBMPlexSans-SemiBold.ttf',
  [FONTS.bold]: 'IBMPlexSans-Bold.ttf',
};

/**
 * Assets are looked up, not assumed.
 *
 * The same code runs from `src` (tsx, jest, nest start), from `dist` (nest
 * build copies the folder in), and from a container where the working
 * directory is the repo root. `PDF_ASSETS_DIR` wins when an operator moves
 * them somewhere else.
 */
const ASSET_DIRS: string[] = [
  process.env.PDF_ASSETS_DIR ?? '',
  join(__dirname, 'assets'),
  join(process.cwd(), 'src', 'common', 'pdf', 'assets'),
  join(process.cwd(), 'apps', 'api', 'src', 'common', 'pdf', 'assets'),
  join(__dirname, '..', '..', '..', 'src', 'common', 'pdf', 'assets'),
].filter((dir) => dir.length > 0);

const cache = new Map<string, Buffer | null>();

function asset(name: string): Buffer | null {
  const hit = cache.get(name);
  if (hit !== undefined) return hit;

  for (const dir of ASSET_DIRS) {
    const path = join(dir, name);
    if (existsSync(path)) {
      const bytes = readFileSync(path);
      cache.set(name, bytes);
      return bytes;
    }
  }
  cache.set(name, null);
  return null;
}

/**
 * Registers the family on a document, degrading to the PDF base fonts if the
 * assets are missing.
 *
 * It degrades rather than throws because a missing font must not take down
 * receipt downloads in production; the fallback still lays out correctly, it
 * just looks like Helvetica. `docs:sample` is the check that the real fonts
 * are actually being embedded.
 */
export function registerFonts(doc: PDFKit.PDFDocument): PdfFont[] {
  const registered: PdfFont[] = [];

  for (const [name, file] of Object.entries(FONT_FILES)) {
    const bytes = asset(join('fonts', file));
    if (bytes) {
      doc.registerFont(name, bytes);
      registered.push(name as PdfFont);
    } else {
      doc.registerFont(
        name,
        name === FONTS.semibold || name === FONTS.bold ? 'Helvetica-Bold' : 'Helvetica',
      );
      registered.push(name as PdfFont);
    }
  }

  return registered;
}

/**
 * The Kumvwa mark in black, derived from the artwork's alpha channel.
 *
 * The supplied mark is gold; documents are monochrome, so the silhouette is
 * used instead of the colour version. `kumvwa-mark.png` stays as the source.
 */
export function kumvwaMark(): Buffer | null {
  return asset('kumvwa-mark-mono.png');
}

/** True when the real typeface is on disk — used by the sample check. */
export function hasBrandFonts(): boolean {
  return asset(join('fonts', FONT_FILES[FONTS.regular] ?? 'IBMPlexSans-Regular.ttf')) !== null;
}
