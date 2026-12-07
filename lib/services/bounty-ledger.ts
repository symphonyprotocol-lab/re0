/**
 * The bounty's money (docs/design/bounties.md §5): a blind test's fee, held
 * when the run starts and settled or given back when it ends, and the
 * reward re0 pays a winner, minted as withdrawable earned credits marked
 * `bounty_funded`, with the one way to take it back. Every function runs in
 * the caller's transaction, beside the state change it pays for.
 */
import { eq, sql } from 'drizzle-orm';
import { schema, type Tx } from '@/lib/infra/db';
import { addGrant, clawBackGrant, placeHold, releaseHold, settleHold } from '@/lib/services/credits';

/**
 * Holds a run's fee from the person's spendable credits (Plan, then welcome,
 * then Pack: earned credits are never spent, O6), written `bounty_run_hold`
 * against the run. Throws `InsufficientCredits` and holds nothing when the
 * balance is short.
 */
export async function holdRunFee(tx: Tx, input: { userId: string; runId: string; reeId: string; fee: number; bountyTitle: string }, now = new Date()): Promise<string> {
  return placeHold(tx, { userId: input.userId, kind: 'bounty_run', amount: input.fee, refId: input.runId, reeId: input.reeId, note: input.bountyTitle }, now);
}

/** A graded run, passed or failed: the whole fee goes to re0, written `bounty_run_fee` with delta 0 beside its hold. Null when the hold was already closed. */
export async function chargeRunFee(tx: Tx, holdId: string, now = new Date()): Promise<number | null> {
  const [hold] = await tx.select({ amount: schema.creditHold.amount }).from(schema.creditHold).where(eq(schema.creditHold.id, holdId));
  if (!hold) return null;
  const settled = await settleHold(tx, holdId, hold.amount, {}, now);
  return settled ? settled.charged : null;
}

/** A run re0 could not finish (`error`, `cancelled`): the whole fee back to the grants it came from, written `bounty_run_refund`. Null when the hold was already closed. */
export async function refundRunFee(tx: Tx, holdId: string, note: string | null = null, now = new Date()): Promise<number | null> {
  return releaseHold(tx, holdId, { note }, now);
}

/**
 * The reward for an approved entry (§5.2): a new earned grant, withdrawable
 * at once and marked `bounty_funded`, written `bounty_reward` against the
 * entry. An open refund debt of the winner's is paid from it first, as with
 * any earned credits (`addGrant`). The caller has checked the budget and
 * records the grant on the entry.
 */
export async function grantReward(tx: Tx, input: { userId: string; entryId: string; reeId: string; amount: number; bountyTitle: string }, now = new Date()): Promise<{ grantId: string; offset: number }> {
  return addGrant(
    tx,
    { userId: input.userId, source: 'earned', amount: input.amount, reason: 'bounty_reward', refId: input.entryId, reeId: input.reeId, note: input.bountyTitle, withdrawableAt: now, fundingPurchaseId: null, bountyFunded: true },
    now,
  );
}

/**
 * Takes back what is left of an entry's reward (§5.4, after a takedown for
 * a violation): only the reward's own grant, only what is still in it. The
 * caller releases any open payout drawing on it first, so those credits are
 * back in the grant. Adds what it took to `bounty_entry.clawed_back_credits`.
 */
export async function clawBackReward(tx: Tx, entryId: string, note: string | null = null, now = new Date()): Promise<number> {
  const [entry] = await tx
    .select({ grantId: schema.bountyEntry.awardGrantId })
    .from(schema.bountyEntry)
    .where(eq(schema.bountyEntry.id, entryId))
    .for('update');
  if (!entry?.grantId) return 0;
  const taken = await clawBackGrant(tx, entry.grantId, entryId, note, now);
  if (taken > 0) {
    await tx
      .update(schema.bountyEntry)
      .set({ clawedBackCredits: sql`${schema.bountyEntry.clawedBackCredits} + ${taken}` })
      .where(eq(schema.bountyEntry.id, entryId));
  }
  return taken;
}
