import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Standard Webhooks signature verification (Lipila, Svix and friends).
 *
 * The scheme is deliberately narrow, and every part of it matters:
 *
 *  - The signed bytes are `${id}.${timestamp}.` followed by the EXACT request
 *    body. Re-serialising the parsed JSON would produce different bytes for the
 *    same event (key order, whitespace, number formatting) and every genuine
 *    callback would fail to verify.
 *  - The key is base64 in the provider's dashboard, so it is decoded before it
 *    is used. Some dashboards show a `whsec_` prefix on the same value.
 *  - The timestamp is part of the signature AND is checked against the clock,
 *    which is what stops a captured callback being replayed days later.
 *  - The header may carry several space-delimited signatures while a key is
 *    rotated, so every one is checked, in constant time.
 */

/** Signature tolerance. Anything older is treated as a replay. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

export interface SignedHeaders {
  id?: string | undefined;
  timestamp?: string | undefined;
  signature?: string | undefined;
}

/** Decode the base64 dashboard secret. Returns null when it cannot be a key. */
export function decodeWebhookKey(secret: string): Buffer | null {
  const raw = secret.trim().replace(/^whsec_/i, '');
  // Base64 only: a hex or passphrase-style value must not be silently guessed
  // at, or a deployment would verify nothing while looking configured.
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return null;
  const key = Buffer.from(raw, 'base64');
  // 16 bytes is the floor for anything that is meant to be a secret.
  return key.length >= 16 ? key : null;
}

/** The exact bytes a Standard Webhooks sender signs. */
export function signedPayload(id: string, timestamp: string, raw: Buffer): Buffer {
  return Buffer.concat([Buffer.from(`${id}.${timestamp}.`, 'utf8'), raw]);
}

/** `v1,<base64 hmac>` for the given key and request. */
export function signWebhook(key: Buffer, id: string, timestamp: string, raw: Buffer): string {
  const mac = createHmac('sha256', key)
    .update(signedPayload(id, timestamp, raw))
    .digest('base64');
  return `v1,${mac}`;
}

export interface VerifyWebhookInput extends SignedHeaders {
  /** Dashboard secret, base64. */
  secret: string;
  /** Raw request body. Never a parsed-and-restringified body. */
  raw: Buffer;
  toleranceSeconds?: number;
  nowMs?: number;
}

export type WebhookVerifyFailure =
  | 'no_secret'
  | 'missing_headers'
  | 'bad_timestamp'
  | 'stale_timestamp'
  | 'bad_signature';

/**
 * True only when the callback carries a signature this secret produced over
 * these exact bytes, recently. Every failure path returns false, a webhook
 * whose signature cannot be checked is never treated as genuine.
 */
export function verifyStandardWebhook(input: VerifyWebhookInput): {
  ok: boolean;
  reason?: WebhookVerifyFailure;
} {
  const key = decodeWebhookKey(input.secret);
  if (!key) return { ok: false, reason: 'no_secret' };

  const id = input.id?.trim();
  const timestamp = input.timestamp?.trim();
  const signature = input.signature?.trim();
  if (!id || !timestamp || !signature) {
    return { ok: false, reason: 'missing_headers' };
  }

  if (!/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: 'bad_timestamp' };
  const ts = Number(timestamp);
  const nowSeconds = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const tolerance = input.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;
  // Absolute difference: a timestamp far in the FUTURE is as suspicious as an
  // old one, and would otherwise make a captured body valid indefinitely.
  if (Math.abs(nowSeconds - ts) > tolerance) {
    return { ok: false, reason: 'stale_timestamp' };
  }

  const expected = Buffer.from(signWebhook(key, id, timestamp, input.raw), 'utf8');
  for (const candidate of signature.split(' ')) {
    const trimmed = candidate.trim();
    // Only the v1 scheme is known; a different version is not this verifier's.
    if (!trimmed.toLowerCase().startsWith('v1,')) continue;
    const actual = Buffer.from(trimmed, 'utf8');
    if (actual.length === expected.length && timingSafeEqual(actual, expected)) {
      return { ok: true };
    }
  }
  return { ok: false, reason: 'bad_signature' };
}
