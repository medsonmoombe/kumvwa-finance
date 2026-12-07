-- ───────────────────────── security hardening (v1) ─────────────────────────
-- 1. A loan extension is only valid once its fee has actually been collected,
--    so it gets its own payment purpose. `ALTER TYPE ... ADD VALUE` cannot be
--    rolled back inside a transaction, which is why it is the first statement.
ALTER TYPE "PaymentPurpose" ADD VALUE IF NOT EXISTS 'loan_rollover';

-- 2. Invites remember the address they were sent to. `resend` previously
--    derived it from the email outbox, where a phone number match could return
--    ANOTHER lender's invite and leak a borrower's name and code.
ALTER TABLE "Invite" ADD COLUMN "email" TEXT;

-- 3. One live payout per loan. `activeKey` holds the loan id while the payout
--    is in flight or settled, and is cleared on failure/expiry so a retry can
--    create a fresh payout. The unique index makes a double disbursement
--    impossible even when two approvals race.
ALTER TABLE "Payout" ADD COLUMN "activeKey" TEXT;
CREATE UNIQUE INDEX "Payout_activeKey_key" ON "Payout"("activeKey");
