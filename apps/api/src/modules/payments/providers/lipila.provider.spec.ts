import type { Env } from '../../../config/env';
import { signWebhook } from '../../../common/utils/standard-webhooks';
import {
  decimalToMinor,
  LipilaProvider,
  mapLipilaStatus,
  minorToDecimal,
  toMsisdn,
} from './lipila.provider';

const KEY = Buffer.from('0123456789abcdef0123456789abcdef', 'utf8');
const SECRET = KEY.toString('base64');

function envWith(overrides: Partial<Record<string, string>> = {}): Env {
  return {
    LIPILA_BASE_URL: 'https://api.lipila.dev',
    LIPILA_API_KEY: 'Lsk_test_key',
    LIPILA_WEBHOOK_SECRET: SECRET,
    LIPILA_CALLBACK_URL: 'https://api.example.com/api/v1/payments/webhooks/lipila',
    ...overrides,
  } as unknown as Env;
}

/** A genuine Standard Webhooks delivery for `body`. */
function delivery(
  body: Record<string, unknown>,
  opts: { id?: string; ts?: number; key?: Buffer } = {},
) {
  const raw = Buffer.from(JSON.stringify(body), 'utf8');
  const id = opts.id ?? 'evt_001';
  const timestamp = String(opts.ts ?? Math.floor(Date.now() / 1000));
  const signature = signWebhook(opts.key ?? KEY, id, timestamp, raw);
  return {
    raw,
    headers: {
      'webhook-id': id,
      'webhook-timestamp': timestamp,
      'webhook-signature': signature,
    } as Record<string, string>,
  };
}

const collectionEvent = {
  referenceId: 'PAY-2026-00001',
  type: 'Collection',
  status: 'Successful',
  amount: '150.00',
  message: 'Payment received',
};

describe('Lipila phone normalisation', () => {
  it.each([
    ['+260977123456', '260977123456'],
    ['260977123456', '260977123456'],
    ['0977123456', '260977123456'],
    ['977123456', '260977123456'],
    ['0977 123 456', '260977123456'],
  ])('converts %s to %s', (input, expected) => {
    expect(toMsisdn(input)).toBe(expected);
  });

  it.each(['', null, undefined, '12345', '+2777123456', 'abc'])('refuses %s', (input) => {
    expect(toMsisdn(input as string | null)).toBeNull();
  });
});

describe('Lipila money conversion', () => {
  it.each([
    [0n, '0.00'],
    [5n, '0.05'],
    [50n, '0.50'],
    [15000n, '150.00'],
    [123456789n, '1234567.89'],
  ])('writes %s ngwee as %s', (minor, text) => {
    expect(minorToDecimal(minor)).toBe(text);
  });

  it.each([
    ['150.00', 15000n],
    ['150', 15000n],
    ['0.05', 5n],
    ['0.1', 10n],
    [150, 15000n],
  ])('reads %s as %s ngwee', (input, expected) => {
    expect(decimalToMinor(input)).toBe(expected);
  });

  it('round-trips without losing a ngwee', () => {
    for (const minor of [0n, 1n, 99n, 100n, 1234567890123n]) {
      expect(decimalToMinor(minorToDecimal(minor))).toBe(minor);
    }
  });

  it.each([['150.005'], ['-1'], ['1,50'], [''], [null], [{}]])(
    'refuses %s rather than guessing',
    (input) => {
      expect(decimalToMinor(input)).toBeUndefined();
    },
  );

  it('reads large amounts exactly instead of through a float', () => {
    // 2^53 + representable-as-float only if it were a number.
    expect(decimalToMinor('9007199254740991.99')).toBe(900719925474099199n);
  });
});

describe('Lipila status mapping', () => {
  it.each([
    ['Successful', 'succeeded'],
    ['success', 'succeeded'],
    ['PAID', 'succeeded'],
    ['Failed', 'failed'],
    ['Declined', 'failed'],
    ['cancelled', 'failed'],
    ['Pending', 'processing'],
    ['in-progress', 'processing'],
    // The important one: an unknown word must never settle a loan.
    ['weird-new-status', 'processing'],
    [null, 'processing'],
    [{ status: 'Successful' }, 'processing'],
  ])('maps %s to %s', (input, expected) => {
    expect(mapLipilaStatus(input)).toBe(expected);
  });
});

describe('Lipila webhook verification', () => {
  const provider = (overrides: Partial<Record<string, string>> = {}) =>
    new LipilaProvider(envWith(overrides));

  it('accepts a genuine collection callback and reads its amount', () => {
    const { raw, headers } = delivery(collectionEvent);
    const verdict = provider().verifyWebhook(raw, headers);

    expect(verdict.ok).toBe(true);
    expect(verdict.reference).toBe('PAY-2026-00001');
    expect(verdict.providerRef).toBe('PAY-2026-00001');
    expect(verdict.status).toBe('succeeded');
    expect(verdict.amountMinor).toBe(15000n);
    expect(verdict.railKind).toBe('collection');
    expect(verdict.eventId).toBe('evt_001');
  });

  it('marks a disbursement callback as a payout', () => {
    const { raw, headers } = delivery({ ...collectionEvent, type: 'Disbursement' });
    expect(provider().verifyWebhook(raw, headers).railKind).toBe('disbursement');
  });

  it('rejects a body that was altered after signing', () => {
    const { headers } = delivery(collectionEvent);
    const tampered = Buffer.from(JSON.stringify({ ...collectionEvent, amount: '1.00' }), 'utf8');
    expect(provider().verifyWebhook(tampered, headers).ok).toBe(false);
  });

  it('rejects a replayed delivery older than five minutes', () => {
    const { raw, headers } = delivery(collectionEvent, {
      ts: Math.floor(Date.now() / 1000) - 301,
    });
    expect(provider().verifyWebhook(raw, headers).ok).toBe(false);
  });

  it('rejects a timestamp far in the future', () => {
    const { raw, headers } = delivery(collectionEvent, {
      ts: Math.floor(Date.now() / 1000) + 3600,
    });
    expect(provider().verifyWebhook(raw, headers).ok).toBe(false);
  });

  it('rejects an unsigned delivery', () => {
    const { raw } = delivery(collectionEvent);
    expect(provider().verifyWebhook(raw, {}).ok).toBe(false);
  });

  it('rejects a signature made with a different key', () => {
    const other = Buffer.from('ffffffffffffffffffffffffffffffff', 'utf8');
    const { raw, headers } = delivery(collectionEvent, { key: other });
    expect(provider().verifyWebhook(raw, headers).ok).toBe(false);
  });

  it('rejects every callback when the secret is not configured', () => {
    const { raw, headers } = delivery(collectionEvent);
    const verdict = provider({ LIPILA_WEBHOOK_SECRET: '' }).verifyWebhook(raw, headers);
    expect(verdict.ok).toBe(false);
    // The delivery is still identifiable, so it can be stored as ignored.
    expect(verdict.eventId).toBe('evt_001');
  });

  it('rejects a secret that is not a strong base64 key', () => {
    const { raw, headers } = delivery(collectionEvent);
    expect(provider({ LIPILA_WEBHOOK_SECRET: 'not-a-key' }).verifyWebhook(raw, headers).ok).toBe(
      false,
    );
  });

  it('accepts a valid signature among several during a key rotation', () => {
    const { raw, headers } = delivery(collectionEvent);
    const multi = {
      ...headers,
      'webhook-signature': `v1,${Buffer.from('bogus').toString('base64')} ${headers['webhook-signature']}`,
    };
    expect(provider().verifyWebhook(raw, multi).ok).toBe(true);
  });

  it('survives a non-JSON body without throwing', () => {
    const raw = Buffer.from('not json at all', 'utf8');
    const verdict = provider().verifyWebhook(raw, {});
    expect(verdict.ok).toBe(false);
    expect(verdict.status).toBe('processing');
    // Still a stable dedupe key, so the ignored delivery is recorded once.
    expect(verdict.eventId).toHaveLength(64);
  });
});
