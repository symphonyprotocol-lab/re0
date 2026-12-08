-- 0112_bounty_clawback_budget: what is taken back from a bounty reward goes back to the bounty's
-- budget (docs/design/bounties.md §5.3, §5.4). `bounty.awarded_credits` is what its awarded entries
-- were paid, less what was taken back from them; from now on every takeback sets it again from the
-- entries in its own transaction (credits.ts `recountAwarded`). This brings the bounties whose rewards were taken back
-- before up to that. The figure is set from the entries, not subtracted, so the statement can run
-- again and changes nothing the second time; a bounty with an awarded entry whose reward grant is
-- missing is left as it is.
UPDATE "bounty" AS b
SET "awarded_credits" = s.net
FROM (
  SELECT e.bounty_id, sum(g.amount - e.clawed_back_credits)::bigint AS net
  FROM "bounty_entry" AS e
  LEFT JOIN "credit_grant" AS g ON g.id = e.award_grant_id
  WHERE e.status = 'awarded'
  GROUP BY e.bounty_id
  HAVING sum(e.clawed_back_credits) > 0 AND count(*) = count(g.id)
) AS s
WHERE s.bounty_id = b.id
  AND b.awarded_credits <> s.net
  AND s.net BETWEEN 0 AND b.budget_credits;
