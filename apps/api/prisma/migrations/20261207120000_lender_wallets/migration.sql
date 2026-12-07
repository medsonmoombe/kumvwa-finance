-- Lender wallets. A lender funds their own book; the platform never pays a
-- borrower out of float it cannot attribute to a lender.

-- New money purposes.
ALTER TYPE "PaymentPurpose" ADD VALUE IF NOT EXISTS 'wallet_topup';
ALTER TYPE "PaymentPurpose" ADD VALUE IF NOT EXISTS 'wallet_withdrawal';

-- Withdrawal destination, kept separate from the owner's login number.
ALTER TABLE "Tenant"
    ADD COLUMN "settlementPhone" TEXT,
    ADD COLUMN "settlementPhoneVerifiedAt" TIMESTAMP(3),
    ADD COLUMN "settlementPhoneChangedAt" TIMESTAMP(3);

-- Rail fee (passed through at cost) and the wallet an intent moves.
ALTER TABLE "PaymentIntent"
    ADD COLUMN "feeMinor" BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN "walletId" TEXT;

-- A payout is no longer always a loan disbursement: a wallet withdrawal has no
-- borrower and no loan.
ALTER TABLE "Payout"
    ALTER COLUMN "clientId" DROP NOT NULL,
    ALTER COLUMN "loanId" DROP NOT NULL,
    ADD COLUMN "walletId" TEXT,
    ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'loan_disbursement',
    ADD COLUMN "feeMinor" BIGINT NOT NULL DEFAULT 0;

CREATE TABLE "Wallet" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'ZMW',
    "balanceMinor" BIGINT NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Wallet_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Wallet_tenantId_key" ON "Wallet"("tenantId");

CREATE TABLE "WalletEntry" (
    "id" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "balanceAfterMinor" BIGINT NOT NULL,
    "intentId" TEXT,
    "payoutId" TEXT,
    "reference" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WalletEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WalletEntry_idempotencyKey_key" ON "WalletEntry"("idempotencyKey");
CREATE INDEX "WalletEntry_walletId_createdAt_idx" ON "WalletEntry"("walletId", "createdAt");
CREATE INDEX "WalletEntry_intentId_idx" ON "WalletEntry"("intentId");

CREATE TABLE "WalletHold" (
    "id" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "reason" TEXT NOT NULL,
    "intentId" TEXT,
    "payoutId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),

    CONSTRAINT "WalletHold_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WalletHold_walletId_status_idx" ON "WalletHold"("walletId", "status");
CREATE INDEX "WalletHold_intentId_idx" ON "WalletHold"("intentId");

ALTER TABLE "WalletEntry"
    ADD CONSTRAINT "WalletEntry_walletId_fkey"
    FOREIGN KEY ("walletId") REFERENCES "Wallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "WalletHold"
    ADD CONSTRAINT "WalletHold_walletId_fkey"
    FOREIGN KEY ("walletId") REFERENCES "Wallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Invariants the application cannot be trusted to keep on its own.
ALTER TABLE "Wallet"
    ADD CONSTRAINT "Wallet_balance_non_negative" CHECK ("balanceMinor" >= 0);
ALTER TABLE "WalletEntry"
    ADD CONSTRAINT "WalletEntry_amount_positive" CHECK ("amountMinor" > 0);
ALTER TABLE "WalletHold"
    ADD CONSTRAINT "WalletHold_amount_positive" CHECK ("amountMinor" > 0);
