/**
 * The bounty's money (docs/design/bounties.md §5): a blind test's fee, held
 * when the run starts and settled or given back when it ends, and the
 * reward re0 pays a winner, minted as withdrawable earned credits marked
 * `bounty_funded`, with the one way to take it back. Every function runs in
 * the caller's transaction, beside the state change it pays for.
 */
import { and, eq } from 'drizzle-orm';
import { schema, type Tx } from '@/lib/infra/db';
import { addGrant, clawBackGrant, placeHold, recountAwarded, releaseHold, settleHold } from '@/lib/services/credits';

/**
 * Holds a run's fee from the person's spendable credits (Plan, then welcome,
 * then Pack: earned credits are never spent, O6), written `bounty_run_hold`
 * against the run; a run holds once (`credit_hold_bounty_run_key`). Throws
 * `InsufficientCredits` and holds nothing when the balance is short.
 */
export async function holdRunFee(tx: Tx, input: { userId: string; runId: string; reeId: string; fee: number; bountyTitle: string }, now = new Date()): Promise<string> {
  return placeHold(tx, { userId: input.userId, kind: 'bounty_run', amount: input.fee, refId: input.runId, reeId: input.reeId, note: input.bountyTitle }, now);
}

export interface RunHold {
  holdId: string;
  runId: string;
  reeId: string;
  bountyTitle: string;
}

/** The run's own fee hold, locked; anything else is a caller's mistake. */
async function runHold(tx: Tx, input: RunHold) {
  const [hold] = await tx
    .select({ amount: schema.creditHold.amount, kind: schema.creditHold.kind, refId: schema.creditHold.refId })
    .from(schema.creditHold)
    .where(eq(schema.creditHold.id, input.holdId))
    .for('update');
  if (hold && (hold.kind !== 'bounty_run' || hold.refId !== input.runId)) throw new Error('not this run’s fee hold');
  return hold ?? null;
}

/**
 * A graded run, passed or failed: the whole fee goes to re0, written
 * `bounty_run_fee` with delta 0 beside its hold, named after the bounty and
 * the Ree (so the balance page counts it as spent). Null when the hold was
 * already closed.
 */
export async function chargeRunFee(tx: Tx, input: RunHold, now = new Date()): Promise<number | null> {
  const hold = await runHold(tx, input);
  if (!hold) return null;
  const settled = await settleHold(tx, input.holdId, hold.amount, { note: input.bountyTitle, reeId: input.reeId }, now);
  return settled ? settled.charged : null;
}

/** A run re0 could not finish (`error`, `cancelled`): the whole fee back to the grants it came from, written `bounty_run_refund`. Null when the hold was already closed. */
export async function refundRunFee(tx: Tx, input: RunHold, now = new Date()): Promise<number | null> {
  if (!(await runHold(tx, input))) return null;
  return releaseHold(tx, input.holdId, { note: input.bountyTitle, reeId: input.reeId }, now);
}

/**
 * The reward for an approved entry (§5.2): a new earned grant, withdrawable
 * at once and marked `bounty_funded`, written `bounty_reward` against the
 * entry. An open refund debt of the winner's is paid from it first, as with
 * any earned credits (`addGrant`). Paid once per entry: called again, it
 * returns the grant already paid (`created: false`), and two at once cannot
 * both write (`credit_entry_bounty_reward_key`). The caller has checked the
 * budget and records the grant on the entry.
 */
export async function grantReward(
  tx: Tx,
  input: { userId: string; entryId: string; reeId: string; amount: number; bountyTitle: string },
  now = new Date(),
): Promise<{ grantId: string; offset: number; created: boolean }> {
  const [paid] = await tx
    .select({ allocations: schema.creditEntry.allocations, userId: schema.creditEntry.userId })
    .from(schema.creditEntry)
    .where(and(eq(schema.creditEntry.refId, input.entryId), eq(schema.creditEntry.reason, 'bounty_reward')));
  if (paid) {
    if (paid.userId !== input.userId) throw new Error('this entry’s reward went to someone else');
    return { grantId: paid.allocations[0]!.grantId, offset: 0, created: false };
  }
  const granted = await addGrant(
    tx,
    { userId: input.userId, source: 'earned', amount: input.amount, reason: 'bounty_reward', refId: input.entryId, reeId: input.reeId, note: input.bountyTitle, withdrawableAt: now, fundingPurchaseId: null, bountyFunded: true },
    now,
  );
  return { ...granted, created: true };
}

/**
 * Takes back what is left of an entry's reward (§5.4, after a takedown for
 * a violation): only the reward's own grant, only what is still in it, and
 * whatever comes back into it later. The caller releases any open payout
 * drawing on it first, so those credits are back in the grant. Adds what it
 * took to `bounty_entry.clawed_back_credits`, then sets the bounty's
 * `awarded_credits` again from its entries (credits.ts `recountAwarded`):
 * the caller holds the bounty's lock.
 */
export async function clawBackReward(tx: Tx, entryId: string, note: string | null = null, now = new Date()): Promise<number> {
  const [entry] = await tx.select({ grantId: schema.bountyEntry.awardGrantId, bountyId: schema.bountyEntry.bountyId }).from(schema.bountyEntry).where(eq(schema.bountyEntry.id, entryId));
  if (!entry?.grantId) return 0;
  const taken = await clawBackGrant(tx, entry.grantId, entryId, note, now);
  await recountAwarded(tx, entry.bountyId);
  return taken;
}
