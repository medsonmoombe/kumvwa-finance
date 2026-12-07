import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';

import { PrismaService } from '../../infra/prisma.module';

/**
 * The durable business trail.
 *
 * Every entry is appended inside the transaction that makes the business
 * change, so a loan release and its trail row commit together or not at all.
 * Entries are hash-chained per stream: `hash = sha256(prevHash + canonical
 * JSON)`, which makes an edited or deleted row detectable by re-walking the
 * stream.
 *
 * This is deliberately NOT `AuditService`. That one is the cheap operational
 * log: fire-and-observe, lossy, no ordering guarantees.
 */

export type TrailActorType = 'user' | 'client' | 'system' | 'provider_webhook';

export interface TrailEntryInput {
  tenantId?: string | null;
  /** Business object family: loan | loan_request | payment_intent | client | user | tenant */
  streamType: string;
  /** The id of that one object, e.g. the loan id. */
  streamId: string;
  /** `<stream>.<past tense>`: loan.approved, repayment.credited, pii.revealed */
  action: string;
  actorType?: TrailActorType;
  actorId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  reason?: string | null;
  before?: unknown;
  after?: unknown;
  amountMinor?: bigint | null;
  currency?: string | null;
  refs?: unknown;
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
  idempotencyKey?: string | null;
  occurredAt?: Date;
}

/** First entry of a stream has no predecessor. */
export const GENESIS_HASH = 'GENESIS';

export interface TrailListParams {
  /** `undefined` = every tenant (platform). `null` = platform-level streams only. */
  tenantId?: string | null;
  streamType?: string;
  streamId?: string;
  action?: string;
  actorId?: string;
  search?: string;
  moneyOnly?: boolean;
  piiOnly?: boolean;
  from?: Date;
  to?: Date;
  page?: number;
  pageSize?: number;
}

/** Structural shape of a stored row, so this service does not depend on the
 *  Prisma-generated type beyond the client itself. */
interface TrailRow {
  id: string;
  tenantId: string | null;
  streamType: string;
  streamId: string;
  seq: number;
  action: string;
  actorType: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  reason: string | null;
  before: unknown;
  after: unknown;
  amountMinor: bigint | null;
  currency: string | null;
  refs: unknown;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  idempotencyKey: string | null;
  occurredAt: Date;
  prevHash: string;
  hash: string;
}

export interface TrailEntry extends Omit<TrailRow, 'amountMinor' | 'occurredAt'> {
  amountMinor: string | null;
  occurredAt: Date;
  tenantName?: string | null;
}

const SELECT_ROW = {
  id: true,
  tenantId: true,
  streamType: true,
  streamId: true,
  seq: true,
  action: true,
  actorType: true,
  actorId: true,
  actorName: true,
  actorRole: true,
  reason: true,
  before: true,
  after: true,
  amountMinor: true,
  currency: true,
  refs: true,
  ip: true,
  userAgent: true,
  requestId: true,
  idempotencyKey: true,
  occurredAt: true,
  prevHash: true,
  hash: true,
} as const;

/**
 * Deterministic JSON: object keys sorted, bigints as strings, dates as ISO.
 * Two processes must hash identical content identically, so nothing here may
 * depend on insertion order or locale.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  if (typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const body = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',');
    return `{${body}}`;
  }
  return 'null';
}

function sha256(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** The content the chain commits to. Order is irrelevant: canonicalJson sorts. */
function chainPayload(row: {
  tenantId: string | null;
  streamType: string;
  streamId: string;
  seq: number;
  action: string;
  actorType: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  reason: string | null;
  before: unknown;
  after: unknown;
  amountMinor: string | null;
  currency: string | null;
  refs: unknown;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  idempotencyKey: string | null;
  occurredAt: Date;
}): Record<string, unknown> {
  return {
    tenantId: row.tenantId,
    streamType: row.streamType,
    streamId: row.streamId,
    seq: row.seq,
    action: row.action,
    actorType: row.actorType,
    actorId: row.actorId,
    actorName: row.actorName,
    actorRole: row.actorRole,
    reason: row.reason,
    before: row.before,
    after: row.after,
    amountMinor: row.amountMinor,
    currency: row.currency,
    refs: row.refs,
    ip: row.ip,
    userAgent: row.userAgent,
    requestId: row.requestId,
    idempotencyKey: row.idempotencyKey,
    occurredAt: row.occurredAt,
  };
}

function chainHash(prevHash: string, payload: Record<string, unknown>): string {
  return sha256(`${prevHash}\n${canonicalJson(payload)}`);
}

/** JSON column value, with bigints stringified so nothing is silently dropped. */
function toJsonValue(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  const plain = JSON.parse(
    JSON.stringify(value, (_key, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)),
  ) as Prisma.InputJsonValue;
  return plain;
}

@Injectable()
export class AuditTrailService {
  private readonly logger = new Logger(AuditTrailService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Appends one entry, INSIDE the caller's transaction.
   *
   * `pg_advisory_xact_lock` serialises writers on the same stream for the rest
   * of the transaction, so `seq` and `prevHash` cannot fork. The lock is
   * released when the transaction commits or rolls back.
   */
  async recordInTx(
    tx: Prisma.TransactionClient,
    entry: TrailEntryInput,
  ): Promise<{ id: string; seq: number; hash: string }> {
    // `$executeRaw`, not `$queryRaw`: the advisory lock returns `void`, and
    // Prisma cannot deserialize that column type.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${entry.streamType}:${entry.streamId}`}))`;

    const last = await tx.auditTrail.findFirst({
      where: { streamType: entry.streamType, streamId: entry.streamId },
      orderBy: { seq: 'desc' },
      select: { seq: true, hash: true },
    });

    const seq = (last?.seq ?? 0) + 1;
    const prevHash = last?.hash ?? GENESIS_HASH;
    const actor = await this.resolveActor(tx, entry);
    const occurredAt = entry.occurredAt ?? new Date();

    const payload = chainPayload({
      tenantId: entry.tenantId ?? null,
      streamType: entry.streamType,
      streamId: entry.streamId,
      seq,
      action: entry.action,
      actorType: actor.actorType,
      actorId: entry.actorId ?? null,
      actorName: actor.actorName,
      actorRole: actor.actorRole,
      reason: entry.reason ?? null,
      before: entry.before ?? null,
      after: entry.after ?? null,
      amountMinor:
        entry.amountMinor === undefined || entry.amountMinor === null
          ? null
          : entry.amountMinor.toString(),
      currency: entry.currency ?? null,
      refs: entry.refs ?? null,
      ip: entry.ip ?? null,
      userAgent: entry.userAgent ?? null,
      requestId: entry.requestId ?? null,
      idempotencyKey: entry.idempotencyKey ?? null,
      occurredAt,
    });

    const hash = chainHash(prevHash, payload);

    const row = await tx.auditTrail.create({
      data: {
        tenantId: payload.tenantId as string | null,
        streamType: entry.streamType,
        streamId: entry.streamId,
        seq,
        action: entry.action,
        actorType: actor.actorType,
        actorId: entry.actorId ?? null,
        actorName: actor.actorName,
        actorRole: actor.actorRole,
        reason: entry.reason ?? null,
        before: toJsonValue(entry.before),
        after: toJsonValue(entry.after),
        amountMinor: entry.amountMinor ?? null,
        currency: entry.currency ?? null,
        refs: toJsonValue(entry.refs),
        ip: entry.ip ?? null,
        userAgent: entry.userAgent ?? null,
        requestId: entry.requestId ?? null,
        idempotencyKey: entry.idempotencyKey ?? null,
        occurredAt,
        prevHash,
        hash,
      },
      select: { id: true },
    });

    return { id: row.id, seq, hash };
  }

  /**
   * Fire-and-observe variant for events that are not money and not PII.
   * Never throws, but must be loud: a missing trail entry is a finding.
   */
  async record(entry: TrailEntryInput): Promise<void> {
    try {
      await this.prisma.$transaction((tx) => this.recordInTx(tx, entry));
    } catch (error) {
      this.logger.error(
        {
          err: error,
          stream: `${entry.streamType}:${entry.streamId}`,
          action: entry.action,
        },
        'AUDIT TRAIL WRITE FAILED',
      );
    }
  }

  /**
   * Names are snapshotted, not joined at read time: deleting the user must not
   * erase who did it. The lookup happens once, inside the same transaction.
   *
   * Unit tests inject hand-rolled transaction stubs without `user`, so this
   * checks the delegate exists rather than assuming a full client.
   */
  private async resolveActor(
    tx: Prisma.TransactionClient,
    entry: TrailEntryInput,
  ): Promise<{ actorType: string; actorName: string | null; actorRole: string | null }> {
    const actorType: string = entry.actorType ?? (entry.actorId ? 'user' : 'system');
    if (!entry.actorId || (entry.actorName && entry.actorRole)) {
      return {
        actorType,
        actorName: entry.actorName ?? null,
        actorRole: entry.actorRole ?? null,
      };
    }

    const delegate = (
      tx as unknown as {
        user?: {
          findUnique?: (args: unknown) => Promise<{ displayName: string; role: string } | null>;
        };
      }
    ).user;
    if (typeof delegate?.findUnique !== 'function') {
      return { actorType, actorName: entry.actorName ?? null, actorRole: entry.actorRole ?? null };
    }

    const user = await delegate.findUnique({
      where: { id: entry.actorId },
      select: { displayName: true, role: true },
    });
    return {
      actorType,
      actorName: entry.actorName ?? user?.displayName ?? null,
      actorRole: entry.actorRole ?? user?.role ?? null,
    };
  }

  // ─────────────── reads ───────────────

  async list(params: TrailListParams) {
    const page = Math.max(params.page ?? 1, 1);
    const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
    const where = this.whereFor(params);

    const [rows, total] = await Promise.all([
      this.prisma.auditTrail.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: SELECT_ROW,
      }),
      this.prisma.auditTrail.count({ where }),
    ]);

    const items = this.shape(rows);
    // Platform reads span tenants, and an id alone is not readable.
    if (params.tenantId === undefined) {
      const ids = [...new Set(items.map((i) => i.tenantId).filter((id): id is string => !!id))];
      const tenants = ids.length
        ? await this.prisma.tenant.findMany({
            where: { id: { in: ids } },
            select: { id: true, name: true },
          })
        : [];
      const names = new Map(tenants.map((t) => [t.id, t.name]));
      for (const item of items) {
        item.tenantName = item.tenantId ? (names.get(item.tenantId) ?? null) : null;
      }
    }

    return { items, total, page, pageSize };
  }

  /** One business object's history, oldest first, plus a chain verification. */
  async stream(streamType: string, streamId: string, tenantId?: string | null) {
    const where: Prisma.AuditTrailWhereInput = { streamType, streamId };
    if (tenantId !== undefined) where.tenantId = tenantId;

    const rows = await this.prisma.auditTrail.findMany({
      where,
      orderBy: { seq: 'asc' },
      take: 500,
      select: SELECT_ROW,
    });

    return {
      stream: { type: streamType, id: streamId },
      items: this.shape(rows),
      ...this.verify(rows),
    };
  }

  async getOne(id: string, tenantId?: string | null) {
    const where: Prisma.AuditTrailWhereInput = { id };
    if (tenantId !== undefined) where.tenantId = tenantId;
    const row = (await this.prisma.auditTrail.findFirst({
      where,
      select: SELECT_ROW,
    })) as TrailRow | null;
    if (!row) throw new NotFoundException('Trail entry not found');

    const item = this.shape([row]).at(0);
    if (!item) throw new NotFoundException('Trail entry not found');
    if (row.tenantId) {
      item.tenantName =
        (
          await this.prisma.tenant.findUnique({
            where: { id: row.tenantId },
            select: { name: true },
          })
        )?.name ?? null;
    }
    return item;
  }

  async stats(tenantId?: string | null) {
    const where: Prisma.AuditTrailWhereInput = {};
    if (tenantId !== undefined) where.tenantId = tenantId;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const [total, today, money, pii, byStream] = await Promise.all([
      this.prisma.auditTrail.count({ where }),
      this.prisma.auditTrail.count({ where: { ...where, occurredAt: { gte: todayStart } } }),
      this.prisma.auditTrail.count({ where: { ...where, amountMinor: { not: null } } }),
      this.prisma.auditTrail.count({ where: { ...where, action: { startsWith: 'pii.' } } }),
      this.prisma.auditTrail.groupBy({
        by: ['streamType'],
        where,
        _count: { _all: true },
      }),
    ]);

    return {
      total,
      today,
      money,
      pii,
      streams: byStream
        .map((row) => ({ type: row.streamType, count: row._count._all }))
        .sort((a, b) => b.count - a.count),
    };
  }

  // ─────────────── integrity ───────────────

  /**
   * Re-walks one stream: every `prevHash` must be the previous entry's `hash`
   * and every `hash` must recompute. `brokenAt` is the seq of the first bad
   * row, so a verifier can point at the damage.
   */
  private verify(rows: TrailRow[]): { ok: boolean; brokenAt: number | null } {
    let prev = GENESIS_HASH;
    for (const row of rows) {
      const expected = chainHash(
        row.prevHash,
        chainPayload({
          ...row,
          amountMinor: row.amountMinor === null ? null : row.amountMinor.toString(),
        }),
      );
      if (row.prevHash !== prev || row.hash !== expected) {
        return { ok: false, brokenAt: row.seq };
      }
      prev = row.hash;
    }
    return { ok: true, brokenAt: null };
  }

  private whereFor(params: TrailListParams): Prisma.AuditTrailWhereInput {
    const where: Prisma.AuditTrailWhereInput = {};
    if (params.tenantId !== undefined) where.tenantId = params.tenantId;
    if (params.streamType) where.streamType = params.streamType;
    if (params.streamId) where.streamId = params.streamId;
    if (params.actorId) where.actorId = params.actorId;
    if (params.action) where.action = { startsWith: params.action };
    if (params.moneyOnly) where.amountMinor = { not: null };
    if (params.piiOnly) where.action = { startsWith: 'pii.' };
    if (params.from || params.to) {
      where.occurredAt = {
        ...(params.from ? { gte: params.from } : {}),
        ...(params.to ? { lte: params.to } : {}),
      };
    }
    if (params.search) {
      const search = params.search;
      where.OR = [
        { action: { contains: search, mode: 'insensitive' } },
        { actorName: { contains: search, mode: 'insensitive' } },
        { actorRole: { contains: search, mode: 'insensitive' } },
        { streamId: { contains: search, mode: 'insensitive' } },
        { reason: { contains: search, mode: 'insensitive' } },
      ];
    }
    return where;
  }

  private shape(rows: TrailRow[]): TrailEntry[] {
    return rows.map((row) => ({
      ...row,
      amountMinor: row.amountMinor === null ? null : row.amountMinor.toString(),
    }));
  }
}
