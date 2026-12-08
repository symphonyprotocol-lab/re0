-- 0111_bounty_closed_entries: an entry still `entered` when its bounty ends or is cancelled is
-- `closed` (docs/design/bounties.md §2.2), so its Ree is free to enter another bounty: until now it
-- stayed `entered` for ever and `bounty_entry_ree_open_key` kept the Ree out.
-- - The status check takes `closed`. Added NOT VALID, then validated: validating holds only a
--   SHARE UPDATE EXCLUSIVE lock, so entries are written meanwhile. The version already running never
--   writes `closed`.
-- - Entries already stuck are closed: `entered`, their bounty ended or cancelled, no run of theirs
--   queued, running or being graded. One with a run going is closed by the runner when that run
--   ends without a pass, as the new version does; a pass goes to review as before.
-- Every statement can run again, in one transaction or on its own.
ALTER TABLE "bounty_entry" DROP CONSTRAINT IF EXISTS "bounty_entry_status_check";--> statement-breakpoint
ALTER TABLE "bounty_entry" ADD CONSTRAINT "bounty_entry_status_check" CHECK (status in ('entered', 'pending_review', 'approved', 'awarded', 'rejected', 'withdrawn', 'disqualified', 'closed')) NOT VALID;--> statement-breakpoint
ALTER TABLE "bounty_entry" VALIDATE CONSTRAINT "bounty_entry_status_check";--> statement-breakpoint
UPDATE "bounty_entry" AS e
SET "status" = 'closed'
FROM "bounty" AS b
WHERE b.id = e.bounty_id
  AND e.status = 'entered'
  AND b.status IN ('ended', 'cancelled')
  AND NOT EXISTS (
    SELECT 1 FROM "bounty_run" AS r
    WHERE r.entry_id = e.id AND r.status IN ('queued', 'running', 'grading')
  );
