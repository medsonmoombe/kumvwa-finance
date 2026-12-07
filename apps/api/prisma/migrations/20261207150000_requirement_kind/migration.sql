-- How a borrower answers a lender's own field.
ALTER TABLE "LenderRequirement" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'text';
