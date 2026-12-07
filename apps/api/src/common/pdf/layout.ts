import PDFDocument from 'pdfkit';

import { FONTS, GEOMETRY, PALETTE, TYPE, kumvwaMark, registerFonts, type PdfFont } from './theme';

export type PdfAlign = 'left' | 'right' | 'center';

/** The organisation a document is issued by — a lender, or Kumvwa itself. */
export interface PdfIssuer {
  name: string;
  /** Address and contact lines, printed under the name in the letterhead. */
  lines?: readonly string[];
  /** Bottom-left footer line. Should carry the legal name and contact. */
  legalLine?: string;
  /** PNG/JPEG bytes. Falls back to a monogram plate when absent. */
  logo?: Buffer | null;
  /** Initial(s) drawn in the plate when there is no logo. */
  monogram?: string;
  /** Prints "Powered by Kumvwa Finance" and the not-a-lender line. */
  poweredByKumvwa?: boolean;
  /** Kumvwa's own documents get the wordmark beside the mark. */
  brand?: 'lender' | 'kumvwa';
}

export interface PdfDocMeta {
  label: string;
  value: string;
}

export interface PdfStamp {
  text: string;
  tone?: 'paid' | 'void' | 'overdue';
}

export interface PdfLayoutOptions {
  /** The document's name, set large in the letterhead: "Loan Agreement". */
  title: string;
  /**
   * The small caps line above the title. Use it to say what the document is
   * for ("Proof of payment", "Demand notice") — repeating the title there
   * just looks like a template that was never edited.
   */
  kicker?: string;
  /** The reference the reader quotes on the phone: a loan or receipt number. */
  reference?: string;
  issuer: PdfIssuer;
  /** Up to four key/value pairs in the band under the letterhead. */
  meta?: readonly PdfDocMeta[];
  author?: string;
  subject?: string;
  /** Backwards-compatible footer override; `issuer.legalLine` is preferred. */
  footerLabel?: string;
  /** Diagonal watermark plus a status pill beside the meta band. */
  stamp?: PdfStamp;
  /** QA only: leaves text operators readable so a sample can be grepped. */
  compress?: boolean;
}

export interface PdfPartyBlock {
  title: string;
  name?: string;
  lines?: readonly string[];
}

export interface PdfFieldRow {
  label: string;
  value: string;
}

export interface PdfTableColumn {
  header: string;
  /** Relative width; the renderer scales the set to the content width. */
  width: number;
  align?: PdfAlign;
}

export interface PdfTableRow {
  cells: readonly string[];
  /** Muted second line under the first cell — a period, a provider note. */
  note?: string;
  emphasis?: boolean;
}

export interface PdfTableOptions {
  headerRule?: boolean;
  footerRule?: boolean;
  /** Vertical cell padding in points. Default 8. */
  padding?: number;
  /** Zebra striping. Default true; turn it off for two-column term tables. */
  zebra?: boolean;
}

export interface PdfTotalsRow {
  label: string;
  value: string;
  emphasis?: boolean;
}

export interface PdfSignature {
  role: string;
  name?: string;
  note?: string;
}

const CONTENT_TOP = GEOMETRY.letterhead;

/**
 * A cursor-based print layout on top of pdfkit.
 *
 * pdfkit gives absolute coordinates and no notion of a block; documents need
 * the opposite. Every method draws at the current `y`, advances it, and starts
 * a new page (repeating the running head) when the remaining space cannot hold
 * the block. Callers never do arithmetic against page height.
 *
 * The look is fixed here on purpose — letterhead, type scale, rules, zebra
 * tables, footer — so a receipt, a statement and a credit agreement read as one
 * product. Document builders supply content and nothing else.
 */
export class PdfLayout {
  readonly doc: PDFKit.PDFDocument;

  private y: number;
  private readonly contentWidth: number;
  private readonly contentBottom: number;
  private readonly options: PdfLayoutOptions;
  private readonly buffer: Promise<Buffer>;

  constructor(options: PdfLayoutOptions) {
    this.options = options;
    this.doc = new PDFDocument({
      size: 'A4',
      margin: GEOMETRY.margin,
      // Footers and watermarks are stamped after the content, so pages buffer.
      bufferPages: true,
      compress: options.compress ?? true,
      info: {
        Title: options.reference ? `${options.title} ${options.reference}` : options.title,
        Author: options.author ?? options.issuer.name,
        Creator: 'Kumvwa Finance',
        Producer: 'Kumvwa Finance',
        CreationDate: new Date(),
        ...(options.subject ? { Subject: options.subject } : {}),
      },
    });

    registerFonts(this.doc);

    const chunks: Buffer[] = [];
    this.buffer = new Promise<Buffer>((resolve, reject) => {
      this.doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      this.doc.on('end', () => resolve(Buffer.concat(chunks)));
      this.doc.on('error', reject);
    });

    this.contentWidth = this.doc.page.width - GEOMETRY.margin * 2;
    this.contentBottom = this.doc.page.height - GEOMETRY.footerZone;
    this.y = CONTENT_TOP;

    this.letterhead();
  }

  private get left(): number {
    return GEOMETRY.margin;
  }

  private get right(): number {
    return GEOMETRY.margin + this.contentWidth;
  }

  private get pageHeight(): number {
    return this.doc.page.height;
  }

  // ─────────────── primitives ───────────────

  private text(
    value: string,
    x: number,
    y: number,
    options: {
      font?: PdfFont;
      size?: number;
      color?: string;
      width?: number;
      align?: PdfAlign;
      tracking?: number;
      lineGap?: number;
      opacity?: number;
    } = {},
  ): this {
    this.doc
      .font(options.font ?? FONTS.regular)
      .fontSize(options.size ?? TYPE.body)
      .fillColor(options.color ?? PALETTE.body);

    this.doc.text(value, x, y, {
      width: options.width,
      align: options.align ?? 'left',
      lineGap: options.lineGap ?? 0,
      characterSpacing: options.tracking ?? 0,
      lineBreak: options.width !== undefined,
    });
    return this;
  }

  /** Single line, never wraps and never starts a page. */
  private line(
    value: string,
    x: number,
    y: number,
    options: {
      font?: PdfFont;
      size?: number;
      color?: string;
      align?: PdfAlign;
      tracking?: number;
      width?: number;
    } = {},
  ): this {
    this.doc
      .font(options.font ?? FONTS.regular)
      .fontSize(options.size ?? TYPE.body)
      .fillColor(options.color ?? PALETTE.body)
      .text(value, x, y, {
        width: options.width,
        align: options.align ?? 'left',
        characterSpacing: options.tracking ?? 0,
        lineBreak: false,
      });
    return this;
  }

  private fillRect(x: number, y: number, w: number, h: number, color: string): void {
    this.doc.save().rect(x, y, w, h).fill(color).restore();
  }

  private hairline(
    y: number,
    color: string = PALETTE.hairline,
    x = this.left,
    w = this.contentWidth,
  ): void {
    this.doc
      .save()
      .moveTo(x, y)
      .lineTo(x + w, y)
      .lineWidth(0.6)
      .strokeColor(color)
      .stroke()
      .restore();
  }

  private heightOf(value: string, width: number, font: PdfFont, size: number, lineGap = 0): number {
    return this.doc.font(font).fontSize(size).heightOfString(value, { width, lineGap });
  }

  // ─────────────── letterhead & pagination ───────────────

  /**
   * The first page: brand band, issuer block, document identity, meta strip.
   *
   * The mark is printed on a navy plate because the brand mark is gold — on
   * uncoated white paper gold alone all but disappears.
   */
  private letterhead(): void {
    const { issuer, title, reference, meta } = this.options;
    const pageWidth = this.doc.page.width;

    this.fillRect(0, 0, pageWidth, 3, PALETTE.ink);

    // ── issuer block (left) ──
    const plateSize = 42;
    const plateY = 26;
    const mark = issuer.brand === 'kumvwa' ? kumvwaMark() : (issuer.logo ?? null);

    if (mark) {
      // The mark is black on transparent: printed straight onto the paper.
      this.doc.image(mark, this.left, plateY, {
        fit: [plateSize, plateSize],
        valign: 'center',
      });
    } else {
      // No logo: a solid ink tile with a white initial. Reads as a mark, not a
      // gap, and costs one small block of toner.
      this.doc.rect(this.left, plateY, plateSize, plateSize).fill(PALETTE.ink);
      const monogram = (issuer.monogram ?? issuer.name.charAt(0) ?? 'K').toUpperCase();
      this.doc.font(FONTS.semibold).fontSize(19).fillColor(PALETTE.white);
      const glyphWidth = this.doc.widthOfString(monogram);
      const glyphHeight = this.doc.currentLineHeight();
      this.doc.text(
        monogram,
        this.left + (plateSize - glyphWidth) / 2,
        plateY + (plateSize - glyphHeight) / 2 + 1,
        { lineBreak: false },
      );
    }

    // The identity block is only as wide as its own title needs, which leaves
    // the issuer the rest of the line.
    this.doc.font(FONTS.semibold).fontSize(TYPE.h1);
    const titleWidth = this.doc.widthOfString(title);
    const rightWidth = Math.min(Math.max(titleWidth + 10, 150), 240);
    const rightX = this.right - rightWidth;
    const nameX = this.left + plateSize + 12;
    // The issuer block stops short of the document identity: a long lender
    // name must be clipped, never printed over the title.
    const nameWidth = Math.max(rightX - nameX - 24, 150);
    if (issuer.brand === 'kumvwa') {
      this.line('KUMVWA', nameX, plateY + 5, {
        font: FONTS.semibold,
        size: 12.5,
        color: PALETTE.ink,
        tracking: 3.2,
      });
      this.line('F I N A N C E', nameX + 0.6, plateY + 23, {
        font: FONTS.medium,
        size: 6.6,
        color: PALETTE.muted,
        tracking: 2.2,
      });
    } else {
      this.doc
        .font(FONTS.semibold)
        .fontSize(11.5)
        .fillColor(PALETTE.ink)
        .text(issuer.name, nameX, plateY + 7, {
          width: nameWidth,
          height: 14,
          ellipsis: true,
        });
      const detail = (issuer.lines ?? []).join('  ·  ');
      if (detail) {
        this.doc
          .font(FONTS.regular)
          .fontSize(7.4)
          .fillColor(PALETTE.muted)
          .text(detail, nameX, plateY + 23, {
            width: nameWidth,
            height: 11,
            ellipsis: true,
          });
      }
    }

    // ── document identity (right) ──
    this.line((this.options.kicker ?? title).toUpperCase(), rightX, plateY + 2, {
      font: FONTS.semibold,
      size: TYPE.label,
      color: PALETTE.muted,
      align: 'right',
      tracking: 1.5,
      width: rightWidth,
    });
    this.line(title, rightX, plateY + 13, {
      font: FONTS.semibold,
      size: TYPE.h1,
      color: PALETTE.ink,
      align: 'right',
      width: rightWidth,
    });
    if (reference) {
      this.line(reference, rightX, plateY + 34, {
        font: FONTS.medium,
        size: 8.6,
        color: PALETTE.muted,
        align: 'right',
        tracking: 0.4,
        width: rightWidth,
      });
    }

    this.hairline(84);

    // ── meta strip ──
    if (meta && meta.length > 0) {
      const top = 94;
      const height = 38;
      this.fillRect(this.left, top, this.contentWidth, height, PALETTE.wash);

      const count = meta.length;
      const columnWidth = this.contentWidth / count;
      meta.forEach((item, index) => {
        const x = this.left + columnWidth * index + 12;
        this.line(item.label.toUpperCase(), x, top + 10, {
          font: FONTS.medium,
          size: TYPE.label,
          color: PALETTE.faint,
          tracking: 1.1,
        });
        this.line(item.value, x, top + 21, {
          font: FONTS.medium,
          size: 9.2,
          color: PALETTE.ink,
        });
      });
    }

    this.y = CONTENT_TOP;
  }

  /** Every page after the first: a compact running head, not the letterhead. */
  private newPage(): void {
    this.doc.addPage();
    const top = 24;

    const mark =
      this.options.issuer.brand === 'kumvwa' ? kumvwaMark() : (this.options.issuer.logo ?? null);

    if (mark) {
      this.doc.image(mark, this.left, top - 2, { fit: [20, 20] });
    } else {
      this.doc.rect(this.left, top - 2, 20, 20).fill(PALETTE.ink);
      this.line((this.options.issuer.monogram ?? 'K').toUpperCase(), this.left, top + 3.5, {
        font: FONTS.semibold,
        size: 9,
        color: PALETTE.white,
        width: 20,
        align: 'center',
      });
    }

    this.line(this.options.issuer.name, this.left + 28, top + 4, {
      font: FONTS.medium,
      size: 8,
      color: PALETTE.muted,
      tracking: 0.3,
    });
    this.line(
      this.options.reference
        ? `${this.options.title} · ${this.options.reference}`
        : this.options.title,
      this.right - 300,
      top + 4,
      {
        font: FONTS.regular,
        size: 8,
        color: PALETTE.faint,
        align: 'right',
        width: 300,
      },
    );

    this.hairline(GEOMETRY.runningHead - 8);
    this.y = GEOMETRY.runningHead;
  }

  /** Start a page when `height` more points would run past the footer band. */
  private ensure(height: number): void {
    if (this.y + height <= this.contentBottom) return;
    this.newPage();
  }

  // ─────────────── blocks ───────────────

  /** A section heading: small caps label over a hairline. */
  section(title: string): this {
    // Room for the heading *and* the first rows of whatever follows, so a
    // heading can never be stranded at the foot of a page.
    this.ensure(96);
    this.y += 10;
    this.line(title.toUpperCase(), this.left, this.y, {
      font: FONTS.semibold,
      size: TYPE.h2,
      color: PALETTE.ink,
      tracking: 1.35,
    });
    this.y += 14;
    this.hairline(this.y, PALETTE.hairline);
    this.y += 12;
    return this;
  }

  /** Label/value rows, used for short definition lists. */
  fields(rows: readonly PdfFieldRow[]): this {
    if (rows.length === 0) return this;
    const rowHeight = 16;
    this.ensure(rows.length * rowHeight + 6);

    for (const row of rows) {
      this.line(row.label, this.left, this.y + 1, {
        font: FONTS.regular,
        size: TYPE.small,
        color: PALETTE.muted,
      });
      this.line(row.value, this.left + 150, this.y, {
        font: FONTS.medium,
        size: 9.1,
        color: PALETTE.ink,
      });
      this.y += rowHeight;
    }

    this.y += 6;
    return this;
  }

  /** Two or more address blocks, side by side, top-aligned. */
  parties(blocks: readonly PdfPartyBlock[]): this {
    if (blocks.length === 0) return this;

    const gap = 26;
    const columnWidth = (this.contentWidth - gap * (blocks.length - 1)) / blocks.length;
    let tallest = 0;

    blocks.forEach((block, index) => {
      const x = this.left + index * (columnWidth + gap);
      this.line(block.title.toUpperCase(), x, this.y, {
        font: FONTS.medium,
        size: TYPE.label,
        color: PALETTE.faint,
        tracking: 1.2,
      });

      let cursor = this.y + 13;
      if (block.name) {
        this.doc
          .font(FONTS.semibold)
          .fontSize(10.4)
          .fillColor(PALETTE.ink)
          .text(block.name, x, cursor, { width: columnWidth, lineGap: 1.5 });
        cursor = this.doc.y + 2;
      }
      if (block.lines && block.lines.length > 0) {
        this.doc
          .font(FONTS.regular)
          .fontSize(8.4)
          .fillColor(PALETTE.muted)
          .text(block.lines.join('\n'), x, cursor, {
            width: columnWidth,
            lineGap: 2.6,
          });
        cursor = this.doc.y;
      }
      tallest = Math.max(tallest, cursor - this.y);
    });

    this.y += tallest + 18;
    return this;
  }

  /**
   * The figure the document exists for, on a wash band.
   *
   * A receipt's job is to make one number unmistakable; setting it at 24pt on
   * a tinted band does that without resorting to a coloured page.
   */
  hero(input: { label: string; value: string; note?: string }): this {
    const height = 68;
    this.ensure(height + 18);
    this.y += 4;
    this.fillRect(this.left, this.y, this.contentWidth, height, PALETTE.wash);
    this.fillRect(this.left, this.y, 3, height, PALETTE.ink);

    this.line(input.label.toUpperCase(), this.left + 16, this.y + 13, {
      font: FONTS.medium,
      size: TYPE.label,
      color: PALETTE.faint,
      tracking: 1.3,
    });
    this.line(input.value, this.left + 16, this.y + 24, {
      font: FONTS.semibold,
      size: TYPE.display,
      color: PALETTE.ink,
    });
    if (input.note) {
      this.line(input.note, this.left + 16, this.y + 52, {
        font: FONTS.regular,
        size: TYPE.small,
        color: PALETTE.muted,
      });
    }

    this.y += height + 14;
    return this;
  }

  table(
    columns: readonly PdfTableColumn[],
    rows: readonly PdfTableRow[],
    options: PdfTableOptions = {},
  ): this {
    if (columns.length === 0 || rows.length === 0) return this;

    const padding = options.padding ?? 8;
    const zebra = options.zebra ?? true;
    const total = columns.reduce((sum, column) => sum + column.width, 0) || 1;

    let cursor = this.left;
    const geometry = columns.map((column) => {
      const width = (column.width / total) * this.contentWidth;
      const item = { column, width, x: cursor };
      cursor += width;
      return item;
    });

    const drawHeader = (): void => {
      const top = this.y;
      this.fillRect(this.left, top, this.contentWidth, 20, PALETTE.washStrong);
      for (const { column, width, x } of geometry) {
        const cellX = column.align === 'right' ? x : x + 6;
        this.line(column.header.toUpperCase(), cellX, top + 6.5, {
          font: FONTS.medium,
          size: TYPE.label,
          color: PALETTE.muted,
          align: column.align ?? 'left',
          tracking: 0.9,
          width: width - (column.align === 'right' ? 12 : 12),
        });
      }
      this.y = top + 20;
      if (options.headerRule ?? true) {
        this.hairline(this.y, PALETTE.hairline);
      }
      this.y += 1;
    };

    this.ensure(60);
    drawHeader();

    rows.forEach((row, rowIndex) => {
      const cellHeights = geometry.map(({ width }, index) =>
        this.heightOf(
          row.cells[index] ?? '',
          Math.max(width - 12, 1),
          row.emphasis ? FONTS.semibold : FONTS.regular,
          9,
          1.5,
        ),
      );
      const bodyHeight = Math.max(...cellHeights, 11);
      const noteWidth = (geometry[0]?.width ?? this.contentWidth) - 12;
      const noteHeight = row.note
        ? this.heightOf(row.note, noteWidth, FONTS.regular, TYPE.micro, 1.4) + 1
        : 0;
      const height = bodyHeight + noteHeight + padding * 2;

      if (this.y + height > this.contentBottom) {
        this.newPage();
        drawHeader();
      }

      const top = this.y;
      if (zebra && rowIndex % 2 === 1) {
        this.fillRect(this.left, top, this.contentWidth, height, PALETTE.wash);
      }

      geometry.forEach(({ column, width, x }, index) => {
        const cellX = column.align === 'right' ? x : x + 6;
        this.text(row.cells[index] ?? '', cellX, top + padding, {
          font: row.emphasis ? FONTS.semibold : FONTS.regular,
          size: 9,
          color: row.emphasis ? PALETTE.ink : PALETTE.body,
          width: width - 12,
          align: column.align ?? 'left',
          lineGap: 1.5,
        });
      });

      if (row.note) {
        this.text(row.note, (geometry[0]?.x ?? this.left) + 6, top + padding + bodyHeight, {
          font: FONTS.regular,
          size: TYPE.micro,
          color: PALETTE.muted,
          width: noteWidth,
          lineGap: 1.4,
        });
      }

      this.y = top + height;
      this.hairline(this.y, PALETTE.hairline);
    });

    if (options.footerRule ?? true) {
      this.hairline(this.y, PALETTE.ink);
      this.y += 1;
    }
    this.y += 6;
    return this;
  }

  /**
   * Right-aligned money summary. The block is narrower than the page on
   * purpose: the eye lands on the figure, not the whitespace beside it.
   */
  totals(rows: readonly PdfTotalsRow[], options: { topRule?: boolean } = {}): this {
    if (rows.length === 0) return this;

    const blockWidth = 248;
    const valueWidth = 104;
    const x = this.right - blockWidth;
    const rowHeight = 18;

    this.ensure(rows.length * rowHeight + 8);
    if (options.topRule ?? true) {
      this.y += 6;
    }

    for (const row of rows) {
      if (row.emphasis) {
        this.fillRect(x, this.y, blockWidth, rowHeight + 8, PALETTE.ink);
        this.line(row.label, x + 12, this.y + 7, {
          font: FONTS.semibold,
          size: 9.6,
          color: PALETTE.white,
        });
        this.line(row.value, x + blockWidth - valueWidth - 12, this.y + 6, {
          font: FONTS.semibold,
          size: 11,
          color: PALETTE.white,
          width: valueWidth,
          align: 'right',
        });
        this.y += rowHeight + 8;
        continue;
      }

      this.line(row.label, x + 12, this.y + 4, {
        font: FONTS.regular,
        size: TYPE.body,
        color: PALETTE.muted,
      });
      this.line(row.value, x + blockWidth - valueWidth - 12, this.y + 4, {
        font: FONTS.medium,
        size: TYPE.body,
        color: PALETTE.ink,
        width: valueWidth,
        align: 'right',
      });
      this.y += rowHeight;
      this.hairline(this.y, PALETTE.hairline, x + 12, blockWidth - 12);
    }

    this.y += 4;
    return this;
  }

  paragraph(
    text: string,
    options: { muted?: boolean; size?: number; width?: number; color?: string } = {},
  ): this {
    const size = options.size ?? TYPE.body;
    const width = options.width ?? this.contentWidth;
    const height = this.heightOf(text, width, FONTS.regular, size, (size - 9.3) * 0.4 + 2.6);

    this.ensure(height + 8);
    this.doc
      .font(FONTS.regular)
      .fontSize(size)
      .fillColor(options.color ?? (options.muted ? PALETTE.muted : PALETTE.body))
      .text(text, this.left, this.y, {
        width,
        lineGap: (size - 9.3) * 0.4 + 2.6,
      });
    this.y = this.doc.y + 7;
    return this;
  }

  /**
   * A bordered note for the one paragraph a reader must not skip, a demand
   * for payment, a settlement statement.
   */
  callout(text: string, options: { tone?: 'info' | 'danger' } = {}): this {
    const tone = options.tone ?? 'info';
    // No colour to lean on: the demand notice gets a heavier bar instead.
    const accent = tone === 'danger' ? PALETTE.ink : PALETTE.faint;
    const width = this.contentWidth;
    const innerWidth = width - 34;
    const height = this.heightOf(text, innerWidth, FONTS.regular, 8.8, 2.6) + 24;

    this.ensure(height + 8);
    this.y += 4;
    this.fillRect(this.left, this.y, width, height, PALETTE.wash);
    this.fillRect(this.left, this.y, 3, height, accent);

    this.doc
      .font(FONTS.regular)
      .fontSize(8.8)
      .fillColor(tone === 'danger' ? PALETTE.ink : PALETTE.body)
      .text(text, this.left + 18, this.y + 12, { width: innerWidth, lineGap: 2.6 });

    this.y += height + 14;
    return this;
  }

  /** Signature lines, two or more across, with roles and dates. */
  signatures(blocks: readonly PdfSignature[]): this {
    if (blocks.length === 0) return this;

    const gap = 26;
    const columnWidth = (this.contentWidth - gap * (blocks.length - 1)) / blocks.length;
    const height = 78;

    this.ensure(height + 10);
    this.y += 8;

    blocks.forEach((block, index) => {
      const x = this.left + index * (columnWidth + gap);
      this.hairline(this.y + 34, PALETTE.ink, x, columnWidth);
      this.line(block.role.toUpperCase(), x, this.y + 42, {
        font: FONTS.medium,
        size: TYPE.label,
        color: PALETTE.faint,
        tracking: 1.1,
      });
      if (block.name) {
        this.line(block.name, x, this.y + 53, {
          font: FONTS.medium,
          size: 9.2,
          color: PALETTE.ink,
        });
      }
      if (block.note) {
        this.line(block.note, x, this.y + 65, {
          font: FONTS.regular,
          size: TYPE.micro,
          color: PALETTE.muted,
        });
      }
    });

    this.y += height;
    return this;
  }

  spacer(points: number): this {
    this.y += points;
    return this;
  }

  // ─────────────── output ───────────────

  /**
   * Stamps the watermark and footer on every buffered page, then closes.
   *
   * The footer carries the page number because a statement or agreement can
   * run to several pages, and a filed copy with no page numbers is unusable.
   */
  async finish(): Promise<Buffer> {
    const range = this.doc.bufferedPageRange();
    const footerY = this.pageHeight - 50;

    for (let index = 0; index < range.count; index += 1) {
      this.doc.switchToPage(range.start + index);

      if (this.options.stamp) this.watermark(this.options.stamp, index === 0);

      // The footer sits *inside* the bottom margin. pdfkit treats that margin
      // as the pagination boundary, so writing there without clearing it makes
      // every footer line start a new page (a one-page receipt became three).
      const marginBottom = this.doc.page.margins.bottom;
      this.doc.page.margins.bottom = 0;

      this.hairline(footerY - 16);
      this.fillRect(this.left, footerY - 18, 22, 2, PALETTE.ink);

      const legal =
        this.options.issuer.legalLine ?? this.options.footerLabel ?? this.options.issuer.name;

      this.line(legal, this.left, footerY, {
        font: FONTS.regular,
        size: TYPE.micro,
        color: PALETTE.faint,
        width: this.contentWidth * 0.72,
      });

      if (this.options.issuer.poweredByKumvwa) {
        this.line(
          'Powered by Kumvwa Finance · Kumvwa provides software only and is not a lender',
          this.left,
          footerY + 9,
          {
            font: FONTS.regular,
            size: TYPE.micro,
            color: PALETTE.faint,
            width: this.contentWidth * 0.72,
          },
        );
      }

      this.line(`Page ${index + 1} of ${range.count}`, this.left, footerY, {
        font: FONTS.medium,
        size: TYPE.micro,
        color: PALETTE.faint,
        width: this.contentWidth,
        align: 'right',
      });

      this.doc.page.margins.bottom = marginBottom;
    }

    this.doc.end();
    return this.buffer;
  }

  /** Faint diagonal legend over the body: PAID, VOID, OVERDUE. */
  private watermark(stamp: PdfStamp, full: boolean): void {
    const colour = stampColour(stamp);
    const size = full ? 64 : 46;
    const label = stamp.text.toUpperCase();
    const centreX = this.doc.page.width / 2;
    const centreY = this.doc.page.height / 2 + 40;

    this.doc.save();
    this.doc.opacity(0.045);
    this.doc.rotate(-32, { origin: [centreX, centreY] });
    this.doc.font(FONTS.bold).fontSize(size).fillColor(colour);
    const width = this.doc.widthOfString(label);
    this.doc.text(label, centreX - width / 2, centreY - size / 2, { lineBreak: false });
    this.doc.restore();
    this.doc.opacity(1);
  }
}

function stampColour(stamp: PdfStamp): string {
  if (stamp.tone === 'void') return PALETTE.faint;
  return PALETTE.ink;
}
