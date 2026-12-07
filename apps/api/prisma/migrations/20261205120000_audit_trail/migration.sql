-- Append-only, hash-chained business trail. Separate from "AuditLog", which
-- remains the cheap fire-and-forget operational log.

CREATE TABLE "AuditTrail" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "streamType" TEXT NOT NULL,
    "streamId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "actorType" TEXT NOT NULL,
    "actorId" TEXT,
    "actorName" TEXT,
    "actorRole" TEXT,
    "reason" TEXT,
    "before" JSONB,
    "after" JSONB,
    "amountMinor" BIGINT,
    "currency" TEXT,
    "refs" JSONB,
    "ip" TEXT,
    "userAgent" TEXT,
    "requestId" TEXT,
    "idempotencyKey" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "prevHash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,

    CONSTRAINT "AuditTrail_pkey" PRIMARY KEY ("id")
);

-- One entry per position in a stream: two concurrent writers cannot fork it.
CREATE UNIQUE INDEX "AuditTrail_streamType_streamId_seq_key"
    ON "AuditTrail"("streamType", "streamId", "seq");

CREATE INDEX "AuditTrail_tenantId_occurredAt_idx"
    ON "AuditTrail"("tenantId", "occurredAt");
CREATE INDEX "AuditTrail_streamType_streamId_idx"
    ON "AuditTrail"("streamType", "streamId");
CREATE INDEX "AuditTrail_actorId_occurredAt_idx"
    ON "AuditTrail"("actorId", "occurredAt");
CREATE INDEX "AuditTrail_action_occurredAt_idx"
    ON "AuditTrail"("action", "occurredAt");

-- Immutability. A GRANT/REVOKE only bites when the application runs as a
-- different role than the table owner, which is the production arrangement;
-- the trigger holds regardless of who is connected. Corrections are new
-- entries (a reversal), never edits.
CREATE OR REPLACE FUNCTION audit_trail_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit trail is append-only: % on % is not allowed', TG_OP, TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditTrail_immutable"
    BEFORE UPDATE OR DELETE ON "AuditTrail"
    FOR EACH ROW EXECUTE FUNCTION audit_trail_immutable();

-- TRUNCATE bypasses row triggers, so it needs its own guard.
CREATE OR REPLACE FUNCTION audit_trail_no_truncate() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit trail is append-only: TRUNCATE is not allowed';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditTrail_no_truncate"
    BEFORE TRUNCATE ON "AuditTrail"
    FOR EACH STATEMENT EXECUTE FUNCTION audit_trail_no_truncate();
