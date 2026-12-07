import QRCode from 'qrcode';

/**
 * A QR code as a data URI, for the invite email.
 *
 * Generated per send rather than baked in, so changing PLAY_STORE_URL changes
 * the code without a rebuild. Any failure returns undefined: an invitation
 * must still go out if the QR cannot be drawn.
 */
export async function qrDataUrl(text: string): Promise<string | undefined> {
  try {
    return await QRCode.toDataURL(text, {
      margin: 1,
      width: 240,
      errorCorrectionLevel: 'M',
      color: { dark: '#0A1C3A', light: '#FFFFFF' },
    });
  } catch {
    return undefined;
  }
}
