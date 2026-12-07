-- 0110_bounty_brief_updated: three additions for the bounty pages (docs/design/bounties.md):
-- - bounty.brief_updated_at: when a published bounty's brief last changed (§9, §11.3), so its public
--   page can say 「于 … 更新」;
-- - bounty_entry.terms_accepted_at and terms_version_at: when the person accepted the terms on
--   entering, and which version (the terms' confirmation time then) (§2.2, O1);
-- - bounty_settings.excluded_user_ids: site accounts that may not enter, whatever their email (O7).
-- Nullable columns and one constant default: nothing is rewritten, and the version already running
-- neither reads nor writes them. ADD COLUMN takes a brief exclusive lock on each table. Every
-- statement can run again, in one transaction or on its own.
ALTER TABLE "bounty" ADD COLUMN IF NOT EXISTS "brief_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bounty_entry" ADD COLUMN IF NOT EXISTS "terms_accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bounty_entry" ADD COLUMN IF NOT EXISTS "terms_version_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bounty_settings" ADD COLUMN IF NOT EXISTS "excluded_user_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;
