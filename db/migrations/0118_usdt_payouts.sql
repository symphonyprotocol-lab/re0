-- 0118_usdt_payouts: USDT on Tron (TRC20) as a second payout method beside PayPal.
-- The user row gains the USDT address and when it was last set (USDT payouts wait seven days after
-- it, the first address too). A payout row gains its method (existing rows are PayPal by the
-- default), the network and the address at request time, the tax declaration a USDT request makes
-- (PayPal's stays on the identity record) and the Tron transaction hash an administrator records.
-- paypal_email may now be null (USDT rows); every existing row keeps one, so the checks hold.
-- No data is changed. Payouts stay manual: no key or wallet is stored anywhere.
--
-- The version already running is not affected: it writes no USDT rows, and the new columns are
-- nullable or default to PayPal. The checks are added NOT VALID and then validated. Every statement
-- can run again, in one transaction or one at a time.
ALTER TABLE "payout" ALTER COLUMN "paypal_email" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "payout" ADD COLUMN IF NOT EXISTS "method" text DEFAULT 'paypal' NOT NULL;
--> statement-breakpoint
ALTER TABLE "payout" ADD COLUMN IF NOT EXISTS "network" text;
--> statement-breakpoint
ALTER TABLE "payout" ADD COLUMN IF NOT EXISTS "wallet_address" text;
--> statement-breakpoint
ALTER TABLE "payout" ADD COLUMN IF NOT EXISTS "tax_form" text;
--> statement-breakpoint
ALTER TABLE "payout" ADD COLUMN IF NOT EXISTS "tax_declared_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "payout" ADD COLUMN IF NOT EXISTS "tx_hash" text;
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "usdt_address" text;
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "usdt_address_changed_at" timestamp with time zone;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "payout_tx_hash_key" ON "payout" USING btree ("tx_hash") WHERE tx_hash is not null;
--> statement-breakpoint
ALTER TABLE "payout" DROP CONSTRAINT IF EXISTS "payout_method_check";
--> statement-breakpoint
ALTER TABLE "payout" ADD CONSTRAINT "payout_method_check" CHECK (method in ('paypal', 'usdt')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "payout" DROP CONSTRAINT IF EXISTS "payout_destination_check";
--> statement-breakpoint
ALTER TABLE "payout" ADD CONSTRAINT "payout_destination_check" CHECK ((method = 'paypal' and paypal_email is not null and network is null and wallet_address is null and tx_hash is null) or (method = 'usdt' and paypal_email is null and transfer_id is null and network is not null and network = 'trc20' and wallet_address is not null and wallet_address ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$' and tax_form is not null and tax_form in ('W-8BEN', 'W-9') and tax_declared_at is not null)) NOT VALID;
--> statement-breakpoint
ALTER TABLE "payout" DROP CONSTRAINT IF EXISTS "payout_tx_hash_check";
--> statement-breakpoint
ALTER TABLE "payout" ADD CONSTRAINT "payout_tx_hash_check" CHECK (tx_hash is null or tx_hash ~ '^[0-9a-f]{64}$') NOT VALID;
--> statement-breakpoint
ALTER TABLE "payout" DROP CONSTRAINT IF EXISTS "payout_paid_check";
--> statement-breakpoint
ALTER TABLE "payout" ADD CONSTRAINT "payout_paid_check" CHECK ((status = 'paid') = (paid_cents is not null and (transfer_id is not null or tx_hash is not null))) NOT VALID;
--> statement-breakpoint
ALTER TABLE "user" DROP CONSTRAINT IF EXISTS "user_usdt_address_check";
--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_usdt_address_check" CHECK (usdt_address is null or usdt_address ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$') NOT VALID;
--> statement-breakpoint
ALTER TABLE "payout" VALIDATE CONSTRAINT "payout_method_check";
--> statement-breakpoint
ALTER TABLE "payout" VALIDATE CONSTRAINT "payout_destination_check";
--> statement-breakpoint
ALTER TABLE "payout" VALIDATE CONSTRAINT "payout_tx_hash_check";
--> statement-breakpoint
ALTER TABLE "payout" VALIDATE CONSTRAINT "payout_paid_check";
--> statement-breakpoint
ALTER TABLE "user" VALIDATE CONSTRAINT "user_usdt_address_check";
