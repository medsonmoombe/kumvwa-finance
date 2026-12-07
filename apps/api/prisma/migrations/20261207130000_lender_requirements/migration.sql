-- What a lender requires a borrower to have on file before applying.
CREATE TABLE "LenderRequirement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LenderRequirement_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LenderRequirement_tenantId_field_key" ON "LenderRequirement"("tenantId", "field");

CREATE INDEX "LenderRequirement_tenantId_idx" ON "LenderRequirement"("tenantId");

ALTER TABLE "LenderRequirement" ADD CONSTRAINT "LenderRequirement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
