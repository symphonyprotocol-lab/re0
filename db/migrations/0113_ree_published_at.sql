-- 0113_ree_published_at: when a Ree's current publish happened, for 「11 月 30 日发布」 on its settings
-- page (mock-up v47). Every publish sets it and anything that stops the Ree being published clears it
-- (lib/services/rees.ts, admin-rees.ts); the version already running neither reads nor writes it.
-- A Ree published now takes the time of its latest publish check (`ree_publish_check`, since 0107),
-- the record every publish through the check leaves; one published before 0107 has none and stays
-- null, which the page shows as no date. ADD COLUMN takes a brief exclusive lock on the table. Both
-- statements can run again, in one transaction or on their own: the backfill fills only empty ones.
ALTER TABLE "ree" ADD COLUMN IF NOT EXISTS "published_at" timestamp with time zone;--> statement-breakpoint
UPDATE "ree" AS r
SET "published_at" = c.latest
FROM (
  SELECT ree_id, max(created_at) AS latest
  FROM "ree_publish_check"
  GROUP BY ree_id
) AS c
WHERE c.ree_id = r.id
  AND r.is_published
  AND r.published_at IS NULL;
