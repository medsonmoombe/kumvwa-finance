import { BadRequestException, Injectable, Logger } from '@nestjs/common';

/** How much of the object is inspected. Enough for every signature we accept. */
export const SCAN_PREFIX_BYTES = 64 * 1024;

/** The standard antivirus test string — never a legitimate document. */
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

const SIGNATURES: Record<string, (buf: Buffer) => boolean> = {
  'image/jpeg': (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) =>
    b.length > 8 &&
    b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
};

/** Markers that turn a "document" into something a browser could execute. */
const SCRIPTABLE = ['<script', '<svg', '<?php', '<html', '<iframe', 'javascript:'];

/**
 * Content-type checks the browser and the bucket cannot do for us.
 *
 * Presigned uploads mean the bytes are whatever the client PUT, while the MIME
 * type on the row is whatever the client declared. So the declaration is
 * re-checked against the object's own signature, the EICAR test string and the
 * handful of markers that make an image/PDF a script-delivery vehicle.
 *
 * This is not a substitute for an antivirus daemon; it closes the cheap holes
 * (renamed executables, HTML-in-.png, PDFs carrying JavaScript) without adding
 * a service dependency.
 */
@Injectable()
export class FileScanService {
  private readonly logger = new Logger('FileScan');

  scan(key: string, mime: string, prefix: Buffer | null): void {
    if (!prefix || prefix.length === 0) {
      throw new BadRequestException('The uploaded file is empty: upload it again');
    }

    const signature = SIGNATURES[mime];
    if (signature && !signature(prefix)) {
      this.logger.warn(`Rejected "${key}": bytes do not match declared ${mime}`);
      throw new BadRequestException(
        'That file is not a real PDF, JPEG or PNG: upload the original document',
      );
    }

    const head = prefix.toString('latin1');
    if (head.includes(EICAR)) {
      this.logger.warn(`Rejected "${key}": EICAR test string`);
      throw new BadRequestException('That file failed the security scan');
    }

    const lower = head.toLowerCase();
    const marker = SCRIPTABLE.find((m) => lower.includes(m));
    if (marker) {
      this.logger.warn(`Rejected "${key}": scriptable content "${marker}" in ${mime}`);
      throw new BadRequestException('That file contains executable content and cannot be uploaded');
    }

    // PDFs can carry JavaScript and embedded launches; neither is needed by a
    // certificate, an NRC photo or a payslip.
    if (mime === 'application/pdf') {
      const risky = ['/javascript', '/js', '/launch', '/embeddedfile'].find((m) =>
        lower.includes(m),
      );
      if (risky) {
        this.logger.warn(`Rejected "${key}": PDF contains "${risky}"`);
        throw new BadRequestException(
          'That PDF contains executable content. Export a plain copy and upload it',
        );
      }
    }
  }
}
