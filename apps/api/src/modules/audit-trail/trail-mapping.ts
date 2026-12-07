/**
 * Mapping from an operational log entry (entity + entityId) onto a trail
 * stream. Shared by the live mirror in `AuditService.record` and the one-off
 * backfill, so both produce identical stream identities.
 */

/** 'LoanRequest' → 'loan_request', the trail's stream naming. */
export function streamTypeFor(entity: string): string {
  return entity
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .toLowerCase();
}

export interface TrailTargetInput {
  entity?: string | null;
  entityId?: string | null;
  actorId?: string | null;
}

/**
 * The business object is the stream when there is one; otherwise the actor, so
 * "what did this person do" still works for sign-ins. Anonymous events land on
 * a dated platform stream: one bounded stream per day instead of a single hot
 * one that every unauthenticated request would contend on.
 */
export function trailTarget(
  entry: TrailTargetInput,
  occurredAt: Date,
): { streamType: string; streamId: string } {
  const day = `day-${occurredAt.toISOString().slice(0, 10)}`;
  const entity = entry.entity?.trim();
  if (entity) {
    // An event with no object id must not pile into one unbounded stream.
    return {
      streamType: streamTypeFor(entity),
      streamId: entry.entityId ?? entry.actorId ?? day,
    };
  }
  if (entry.actorId) return { streamType: 'user', streamId: entry.actorId };
  return { streamType: 'platform', streamId: day };
}

/** Money events carry the amount in their diff; the trail stores it typed. */
export function amountFromDiff(diff: unknown): bigint | null {
  const raw = (diff as { amountMinor?: unknown } | null | undefined)?.amountMinor;
  if (typeof raw === 'bigint') return raw;
  if (typeof raw === 'number' && Number.isSafeInteger(raw)) return BigInt(raw);
  if (typeof raw === 'string' && /^\d+$/.test(raw)) return BigInt(raw);
  return null;
}
