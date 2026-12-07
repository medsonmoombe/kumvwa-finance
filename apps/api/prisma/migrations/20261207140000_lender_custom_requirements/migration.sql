-- Lender-defined fields: label + custom marker on the requirement, and a
-- per-(client, tenant) store for the borrower's answers.
ALTER TABLE "LenderRequirement" ADD COLUMN "label" TEXT;
ALTER TABLE "LenderRequirement" ADD COLUMN "custom" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "ClientRequirementValue" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientRequirementValue_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClientRequirementValue_clientId_tenantId_field_key" ON "ClientRequirementValue"("clientId", "tenantId", "field");

CREATE INDEX "ClientRequirementValue_tenantId_idx" ON "ClientRequirementValue"("tenantId");

ALTER TABLE "ClientRequirementValue" ADD CONSTRAINT "ClientRequirementValue_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ClientRequirementValue" ADD CONSTRAINT "ClientRequirementValue_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
