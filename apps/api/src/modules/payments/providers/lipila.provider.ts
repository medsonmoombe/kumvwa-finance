import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PaymentProvider } from '@kumvwa/core';

import { normalizeZmPhone } from '../../../common/utils/phone.util';
import { verifyStandardWebhook } from '../../../common/utils/standard-webhooks';
import { ENV, type Env } from '../../../config/env';
import type {
  ChargeInput,
  PaymentProviderAdapter,
  PayoutInput,
  ProviderResult,
  WebhookVerdict,
} from './provider.interface';
import { headerValue } from './webhook.util';

/**
 * Lipila: one aggregator rail for every Zambian mobile wallet.
 *
 * Collections push a PIN prompt to the payer's handset; disbursements pay a
 * number directly. Lipila identifies every operation by OUR `referenceId`, so
 * the intent's own reference is the idempotency key at the rail as well as in
 * the ledger — a retried POST cannot become a second debit.
 *
 * Money never leaves this file's care without passing two checks that the
 * generic engine then re-verifies: the amount is converted exactly (never via
 * a float), and the webhook's signature is checked over the exact raw body, with
 * a timestamp window, before anything is believed.
 */

const COLLECTION_PATH = '/api/v1/collections/mobile-money';
const COLLECTION_STATUS_PATH = '/api/v1/collections/check-status';
const DISBURSEMENT_PATH = '/api/v1/disbursements/mobile-money';
const DISBURSEMENT_STATUS_PATH = '/api/v1/disbursements/check-status';
const BALANCE_PATH = '/api/v1/merchants/balance';

/** The `260XXXXXXXXX` form Lipila requires. Null when it is not a ZM mobile. */
export function toMsisdn(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const e164 = normalizeZmPhone(raw);
  // `normalizeZmPhone` yields +260971234567; Lipila wants it without the '+'.
  return e164 ? e164.slice(1) : null;
}

/**
 * Exact ngwee → kwacha string. Integer arithmetic only: `Number(minor)/100`
 * loses a ngwee on large balances, and a payment amount must be exact.
 */
export function minorToDecimal(minor: bigint): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const fraction = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${abs / 100n}.${fraction}`;
}

/**
 * Kwacha (decimal) → ngwee, or undefined when the value cannot be money.
 * Rejects more than two decimals rather than truncating: silently dropping a
 * fraction of a ngwee on a callback would make it disagree with the intent.
 */
export function decimalToMinor(raw: unknown): bigint | undefined {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return undefined;
    return decimalToMinor(raw.toFixed(2));
  }
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return undefined;
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(`${fraction}00`.slice(0, 2));
}

const SUCCESS_STATUSES = new Set([
  'successful',
  'success',
  'succeeded',
  'complete',
  'completed',
  'paid',
  'settled',
  'approved',
]);

const FAILED_STATUSES = new Set([
  'failed',
  'fail',
  'declined',
  'cancelled',
  'canceled',
  'reversed',
  'rejected',
  'error',
  'timeout',
  'timedout',
  'expired',
]);

/** A Lipila operation status, narrowed to what a rail may actually report. */
export type LipilaStatus = 'processing' | 'succeeded' | 'failed';

/**
 * Lipila's status vocabulary → the engine's. Anything unrecognised becomes
 * `processing`, never `succeeded`: an unreadable answer must not settle a loan.
 */
export function mapLipilaStatus(raw: unknown): LipilaStatus {
  // Only a string can be a status. Anything else (object, array, null) is
  // unreadable and must fall through to `processing`.
  const value =
    typeof raw === 'string'
      ? raw
          .trim()
          .toLowerCase()
          .replace(/[\s-]+/g, '_')
      : '';
  if (SUCCESS_STATUSES.has(value)) return 'succeeded';
  if (FAILED_STATUSES.has(value)) return 'failed';
  return 'processing';
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

@Injectable()
export class LipilaProvider implements PaymentProviderAdapter {
  readonly name: PaymentProvider = 'lipila';

  private readonly timeoutMs = 15_000;
  /** Shorter: a balance screen must not hang a dashboard on a slow rail. */
  private readonly balanceTimeoutMs = 5_000;

  constructor(@Inject(ENV) private readonly env: Env) {}

  /** True when the rail has a credential, i.e. it can be selected at all. */
  isConfigured(): boolean {
    return this.env.LIPILA_API_KEY.trim().length > 0;
  }

  // ─────────────── plumbing ───────────────

  private baseUrl(): string {
    return this.env.LIPILA_BASE_URL.trim().replace(/\/+$/, '');
  }

  private apiKey(): string {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        'Lipila is not configured. Set LIPILA_API_KEY (and LIPILA_WEBHOOK_SECRET, LIPILA_CALLBACK_URL) to enable this payment rail.',
      );
    }
    return this.env.LIPILA_API_KEY.trim();
  }

  /**
   * Lipila takes the callback as a HEADER, not in the body. Without it a charge
   * still starts, and then settles nowhere — so a live rail must have one.
   */
  private callbackUrl(): string {
    const url = this.env.LIPILA_CALLBACK_URL.trim();
    if (!url) {
      throw new ServiceUnavailableException(
        'LIPILA_CALLBACK_URL is not set. Lipila needs a public https URL for /api/v1/payments/webhooks/lipila or it cannot confirm any payment.',
      );
    }
    return url;
  }

  private msisdnOrThrow(raw: string | null | undefined): string {
    const msisdn = toMsisdn(raw);
    if (!msisdn) {
      throw new BadRequestException(
        'Lipila needs a valid Zambian mobile number (e.g. 0977 123 456) to send a payment to.',
      );
    }
    return msisdn;
  }

  /**
   * One request. A 4xx is the caller's payload (bad number, duplicate
   * reference) and becomes a 400; 5xx/transport is the rail's problem and
   * becomes a 503. The provider's own message is passed through because it is
   * actionable ("User didn't enter the pin."), never the response body.
   */
  private async request(
    path: string,
    init: {
      method: 'GET' | 'POST';
      body?: unknown;
      callback?: boolean;
      timeoutMs?: number;
    },
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? this.timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl()}${path}`, {
        method: init.method,
        signal: controller.signal,
        headers: {
          accept: 'application/json',
          'x-api-key': this.apiKey(),
          ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(init.callback ? { callbackUrl: this.callbackUrl() } : {}),
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });

      const text = await res.text();
      let json: unknown = null;
      try {
        json = text.length > 0 ? JSON.parse(text) : null;
      } catch {
        json = text;
      }

      if (!res.ok) {
        const message =
          str(asRecord(json)['message']) ??
          str(asRecord(json)['error']) ??
          `Lipila declined the request (HTTP ${res.status})`;
        if (res.status >= 400 && res.status < 500) {
          throw new BadRequestException(message);
        }
        throw new ServiceUnavailableException(message);
      }
      return json;
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof ServiceUnavailableException) {
        throw error;
      }
      const aborted = error instanceof Error && error.name === 'AbortError';
      throw new ServiceUnavailableException(
        aborted
          ? `Lipila did not respond within ${init.timeoutMs ?? this.timeoutMs}ms.`
          : `Lipila is unreachable: ${(error as Error).message}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  /** Normalise a Lipila operation body into the engine's result shape. */
  private resultFrom(json: unknown, reference: string): ProviderResult {
    const body = asRecord(json);
    const status = mapLipilaStatus(body['status'] ?? body['transactionStatus'] ?? body['state']);
    const message = str(body['message']) ?? str(body['failureReason']) ?? str(body['reason']);
    return {
      status,
      providerRef: reference,
      ...(status === 'failed' ? { failureReason: message ?? 'Lipila declined the payment' } : {}),
      raw: json,
    };
  }

  // ─────────────── the adapter contract ───────────────

  initiateCharge(input: ChargeInput): Promise<ProviderResult> {
    return this.charge(input);
  }

  private async charge(input: ChargeInput): Promise<ProviderResult> {
    const accountNumber = this.msisdnOrThrow(input.phone);
    const email = str(input.metadata?.['email']);
    const json = await this.request(COLLECTION_PATH, {
      method: 'POST',
      callback: true,
      body: {
        referenceId: input.reference,
        amount: minorToDecimal(input.amountMinor),
        narration: `Kumvwa payment ${input.reference}`,
        accountNumber,
        currency: input.currency,
        ...(email ? { email } : {}),
        referenceData: input.reference,
      },
    });
    return this.resultFrom(json, input.reference);
  }

  /**
   * Lipila answers by referenceId on two endpoints, collections and
   * disbursements, and the engine only hands us the reference. Try the
   * collection rail first, then the payout one; an unreachable or unreadable
   * answer leaves the intent in flight for the reconciler rather than guessing.
   */
  async queryStatus(providerRef: string): Promise<ProviderResult> {
    const fromCollections = await this.statusAt(COLLECTION_STATUS_PATH, providerRef);
    if (fromCollections) return fromCollections;
    const fromDisbursements = await this.statusAt(DISBURSEMENT_STATUS_PATH, providerRef);
    if (fromDisbursements) return fromDisbursements;
    return { status: 'processing', providerRef };
  }

  private async statusAt(path: string, reference: string): Promise<ProviderResult | null> {
    try {
      const json = await this.request(`${path}?referenceId=${encodeURIComponent(reference)}`, {
        method: 'GET',
      });
      const body = asRecord(json);
      const raw = body['status'] ?? body['transactionStatus'] ?? body['state'];
      if (raw === undefined || raw === null) return null;
      const status = mapLipilaStatus(raw);
      const message = str(body['message']) ?? str(body['failureReason']) ?? str(body['reason']);
      return {
        status,
        providerRef: reference,
        ...(status === 'failed' ? { failureReason: message ?? 'Lipila declined the payment' } : {}),
        raw: json,
      };
    } catch {
      return null;
    }
  }

  initiatePayout(input: PayoutInput): Promise<ProviderResult> {
    return this.payout(input);
  }

  private async payout(input: PayoutInput): Promise<ProviderResult> {
    const accountNumber = this.msisdnOrThrow(input.phone);
    const json = await this.request(DISBURSEMENT_PATH, {
      method: 'POST',
      callback: true,
      body: {
        referenceId: input.reference,
        amount: minorToDecimal(input.amountMinor),
        narration: `Kumvwa disbursement ${input.reference}`,
        accountNumber,
        currency: input.currency,
        referenceData: input.reference,
      },
    });
    return this.resultFrom(json, input.reference);
  }

  /**
   * Lipila's API exposes no refund. Saying so loudly is the only honest
   * answer: a fabricated success here would leave the ledger claiming money
   * came back when none did.
   */
  refund(_providerRef: string, _amountMinor: bigint): Promise<ProviderResult> {
    throw new ServiceUnavailableException(
      'Lipila does not expose refunds through this API. Reverse the transaction in the Lipila dashboard, then record the adjustment.',
    );
  }

  // ─────────────── merchant balance (admin only) ───────────────

  /**
   * The float actually sitting in the Lipila merchant account. Best-effort:
   * `availableMinor` is null when the response carries no field we can read as
   * money, so the console shows "unavailable" instead of a wrong number.
   */
  async getBalance(): Promise<{
    availableMinor: bigint | null;
    currency: string;
  }> {
    const json = await this.request(BALANCE_PATH, {
      method: 'GET',
      timeoutMs: this.balanceTimeoutMs,
    });
    const body = asRecord(json);
    const data = asRecord(body['data']);
    const candidates: unknown[] = [
      body['availableBalance'],
      body['available_balance'],
      body['balance'],
      data['availableBalance'],
      data['available_balance'],
      data['balance'],
      data['amount'],
    ];
    const currency = (str(body['currency']) ?? str(data['currency']) ?? 'ZMW').toUpperCase();
    for (const candidate of candidates) {
      const minor = decimalToMinor(candidate);
      if (minor !== undefined) return { availableMinor: minor, currency };
    }
    return { availableMinor: null, currency };
  }

  // ─────────────── webhooks ───────────────

  /**
   * Standard Webhooks (HMAC-SHA256, base64 key) over
   * `${webhook-id}.${webhook-timestamp}.${raw body}`, with a 5-minute window.
   *
   * `ok` is the ONLY thing the engine trusts. A missing secret, an unsigned
   * body, a replayed timestamp or a signature from another environment all
   * produce `ok: false`, and the delivery is stored as ignored.
   */
  verifyWebhook(
    raw: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): WebhookVerdict {
    const id = headerValue(headers, 'webhook-id');
    const timestamp = headerValue(headers, 'webhook-timestamp');
    const signature = headerValue(headers, 'webhook-signature');

    const verified = verifyStandardWebhook({
      secret: this.env.LIPILA_WEBHOOK_SECRET,
      raw,
      id,
      timestamp,
      signature,
    });

    let body: Record<string, unknown> = {};
    try {
      body = asRecord(JSON.parse(raw.toString('utf8')));
    } catch {
      body = {};
    }

    const reference = str(body['referenceId']) ?? str(body['reference']);
    const type = str(body['type'])?.toLowerCase();

    return {
      ok: verified.ok,
      // The provider's own event id is the dedupe key, so a retried delivery is
      // acknowledged once. Derived from the body only when it is absent.
      eventId: str(id) ?? createHash('sha256').update(raw).digest('hex'),
      reference,
      providerRef: reference,
      status: mapLipilaStatus(body['status'] ?? body['transactionStatus'] ?? body['state']),
      // `amount` is decimal kwacha. Only that field is converted: a field named
      // `amountMinor` would already be in ngwee and converting it would be
      // a factor-of-100 lie.
      amountMinor: decimalToMinor(body['amount']),
      railKind:
        type === 'disbursement' ? 'disbursement' : type === 'collection' ? 'collection' : undefined,
      raw: body,
    };
  }
}
