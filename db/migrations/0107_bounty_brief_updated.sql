-- 0107_bounty_brief_updated: when a published bounty's brief last changed (docs/design/bounties.md §9,
-- §11.3), so its public page can say 「于 … 更新」. One nullable column, no default, nothing rewritten:
-- the version already running neither reads nor writes it. ADD COLUMN takes a brief exclusive lock on
-- bounty. The statement can run again, in one transaction or on its own.
ALTER TABLE "bounty" ADD COLUMN IF NOT EXISTS "brief_updated_at" timestamp with time zone;
