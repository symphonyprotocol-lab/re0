-- 0108_bounty_overlap_threshold: the bounty 查重 setting (docs/design/bounties.md §11.2) on bounty_settings,
-- `overlap_threshold_pct`, set in the console. Nullable with no default: until an administrator sets it,
-- the review and appeal pages flag nothing by reference-answer similarity.
--
-- The version already running is not affected: it neither reads nor writes the column. ADD COLUMN and
-- DROP/ADD CONSTRAINT take an exclusive lock on bounty_settings (one row); the check is added NOT VALID
-- and then validated. Every statement can run again, in one transaction or one at a time.
ALTER TABLE "bounty_settings" ADD COLUMN IF NOT EXISTS "overlap_threshold_pct" smallint;
--> statement-breakpoint
ALTER TABLE "bounty_settings" DROP CONSTRAINT IF EXISTS "bounty_settings_overlap_check";
--> statement-breakpoint
ALTER TABLE "bounty_settings" ADD CONSTRAINT "bounty_settings_overlap_check" CHECK (overlap_threshold_pct is null or overlap_threshold_pct between 1 and 100) NOT VALID;
--> statement-breakpoint
ALTER TABLE "bounty_settings" VALIDATE CONSTRAINT "bounty_settings_overlap_check";
