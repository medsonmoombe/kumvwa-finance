-- Lipila is a single aggregator rail covering every Zambian mobile wallet.
-- Adding the value to the existing enum keeps PaymentIntent/Payout rows and the
-- ledger unchanged: only the provider a new intent names is new.

ALTER TYPE "PaymentProvider" ADD VALUE IF NOT EXISTS 'lipila';
