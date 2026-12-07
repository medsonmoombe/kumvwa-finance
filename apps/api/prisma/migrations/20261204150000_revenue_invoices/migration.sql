-- Platform revenue: a flat monthly plan fee, one invoice per lender per
-- period, and the indexes the revenue dashboard reads through.

-- AlterTable
ALTER TABLE "BillingPlan" ADD COLUMN "basePriceMinor" BIGINT NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "SubscriptionInvoice" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "planId" TEXT,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "baseAmountMinor" BIGINT NOT NULL DEFAULT 0,
    "slotAmountMinor" BIGINT NOT NULL DEFAULT 0,
    "totalMinor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'ZMW',
    "status" TEXT NOT NULL DEFAULT 'open',
    "dueAt" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "voidedAt" TIMESTAMP(3),
    "voidNote" TEXT,
    "paymentIntentId" TEXT,
    "lines" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubscriptionInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionInvoice_number_key" ON "SubscriptionInvoice"("number");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionInvoice_paymentIntentId_key" ON "SubscriptionInvoice"("paymentIntentId");

-- CreateIndex
CREATE INDEX "SubscriptionInvoice_status_dueAt_idx" ON "SubscriptionInvoice"("status", "dueAt");

-- CreateIndex
CREATE INDEX "SubscriptionInvoice_periodStart_idx" ON "SubscriptionInvoice"("periodStart");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionInvoice_tenantId_periodStart_key" ON "SubscriptionInvoice"("tenantId", "periodStart");

-- CreateIndex (revenue reporting reads "platform accounts in this window")
CREATE INDEX "PaymentTransaction_account_createdAt_idx" ON "PaymentTransaction"("account", "createdAt");

-- CreateIndex
CREATE INDEX "ClientSlotPurchase_status_createdAt_idx" ON "ClientSlotPurchase"("status", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");

-- AddForeignKey
ALTER TABLE "SubscriptionInvoice" ADD CONSTRAINT "SubscriptionInvoice_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionInvoice" ADD CONSTRAINT "SubscriptionInvoice_planId_fkey" FOREIGN KEY ("planId") REFERENCES "BillingPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;
