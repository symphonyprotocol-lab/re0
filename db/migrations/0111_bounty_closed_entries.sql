-- 0111_bounty_closed_entries: an entry still `entered` when its bounty ends or is cancelled is
-- `closed` (docs/design/bounties.md §2.2), so its Ree is free to enter another bounty: until now it
-- stayed `entered` for ever and `bounty_entry_ree_open_key` kept the Ree out.
-- - The status check takes `closed`, and there is never a moment without one: the new check is
--   added under a temporary name, NOT VALID, then validated (a SHARE UPDATE EXCLUSIVE lock only, so
--   entries are written meanwhile), and then, in one statement, the old one is dropped and the new
--   one takes its name. The version already running never writes `closed`.
-- - Entries already stuck are closed: `entered`, their bounty ended or cancelled, no run of theirs
--   queued, running or being graded. One with a run going is closed when that run ends without a
--   pass. Any the running version leaves behind until the new one is live are closed by the cron's
--   sweep (`closeLeftoverEntries`), so nothing has to be run by hand after the deploy.
-- Every statement can run again, in one transaction or on its own: each step checks what is there.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'bounty_entry'::regclass AND conname = 'bounty_entry_status_check_0111')
    AND NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = 'bounty_entry'::regclass AND conname = 'bounty_entry_status_check' AND pg_get_constraintdef(oid) LIKE '%''closed''%'
    )
  THEN
    ALTER TABLE "bounty_entry" ADD CONSTRAINT "bounty_entry_status_check_0111" CHECK (status in ('entered', 'pending_review', 'approved', 'awarded', 'rejected', 'withdrawn', 'disqualified', 'closed')) NOT VALID;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'bounty_entry'::regclass AND conname = 'bounty_entry_status_check_0111') THEN
    ALTER TABLE "bounty_entry" VALIDATE CONSTRAINT "bounty_entry_status_check_0111";
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'bounty_entry'::regclass AND conname = 'bounty_entry_status_check_0111') THEN
    ALTER TABLE "bounty_entry" DROP CONSTRAINT IF EXISTS "bounty_entry_status_check";
    ALTER TABLE "bounty_entry" RENAME CONSTRAINT "bounty_entry_status_check_0111" TO "bounty_entry_status_check";
  END IF;
END $$;--> statement-breakpoint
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
