-- A wallet belongs to exactly one tenant, and the database enforces it. The
-- application no longer has to be the only thing standing between a wallet and
-- a tenant id that does not exist.

ALTER TABLE "Wallet"
    ADD CONSTRAINT "Wallet_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
