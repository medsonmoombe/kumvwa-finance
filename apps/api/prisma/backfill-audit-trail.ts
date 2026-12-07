/**
 * One-off: import the operational log's history into the append-only trail.
 *
 * The trail shipped after these events happened, so anything recorded before
 * then exists only in `AuditLog`. This replays that history through the same
 * stream mapping the live mirror uses, keeping the original timestamps.
 *
 *   pnpm prisma:backfill-trail            dry run: counts and a sample
 *   pnpm prisma:backfill-trail --apply    write the entries
 *
 * A trail is append-only, so this refuses to run when entries already exist
 * unless `--force` is passed: a second import would duplicate history.
 */
import { PrismaClient } from '@prisma/client';

import { AuditTrailService } from '../src/modules/audit-trail/audit-trail.service';
import { amountFromDiff, trailTarget } from '../src/modules/audit-trail/trail-mapping';

const prisma = new PrismaClient();
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const force = args.includes('--force');

function reasonOf(diff: unknown): string | null {
  const raw = (diff as { reason?: unknown } | null | undefined)?.reason;
  return typeof raw === 'string' ? raw : null;
}

async function main(): Promise<void> {
  const trail = new AuditTrailService(prisma as never);

  const [existing, logs] = await Promise.all([
    prisma.auditTrail.count(),
    prisma.auditLog.findMany({ orderBy: { createdAt: 'asc' } }),
  ]);

  console.log(`Log rows: ${logs.length}. Trail rows: ${existing}.`);

  if (existing > 0 && !force) {
    console.log(
      'The trail already has entries. Re-running the import would duplicate history, so it is refused. Pass --force if you really mean it.',
    );
    process.exitCode = 1;
    return;
  }

  const byStream = new Map<string, number>();
  for (const log of logs) {
    const target = trailTarget(log, log.createdAt);
    const key = `${target.streamType}:${target.streamId}`;
    byStream.set(key, (byStream.get(key) ?? 0) + 1);
  }

  console.log(`Streams touched: ${byStream.size}.`);
  for (const [key, count] of [...byStream.entries()].slice(0, 10)) {
    console.log(`  ${key} — ${count}`);
  }
  console.log('Sample of the first three entries:');
  for (const log of logs.slice(0, 3)) {
    const target = trailTarget(log, log.createdAt);
    console.log(
      `  ${log.createdAt.toISOString()} ${target.streamType}:${target.streamId} ${log.action}`,
    );
  }

  if (!apply) {
    console.log('Dry run. Re-run with --apply to write these entries.');
    return;
  }

  let written = 0;
  for (const log of logs) {
    const target = trailTarget(log, log.createdAt);
    const amountMinor = amountFromDiff(log.diff);

    await prisma.$transaction((tx) =>
      trail.recordInTx(tx, {
        tenantId: log.tenantId,
        streamType: target.streamType,
        streamId: target.streamId,
        action: log.action,
        actorType: log.actorId ? 'user' : 'system',
        actorId: log.actorId,
        reason: reasonOf(log.diff),
        after: log.diff ?? null,
        amountMinor,
        currency: amountMinor === null ? null : 'ZMW',
        ip: log.ip,
        userAgent: log.userAgent,
        occurredAt: log.createdAt,
        refs: { auditLogId: log.id, source: 'audit_log_backfill' },
      }),
    );
    written += 1;
  }

  console.log(`Wrote ${written} trail entries.`);
}

main()
  .catch((error: unknown) => {
    console.error('Backfill failed:', error);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
