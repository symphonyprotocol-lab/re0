/**
 * The self-test's money (docs/design/self-test.md §7): its fee, held from
 * the owner's spendable credits when it starts (earned credits are never
 * spent), settled in full once it is graded, whatever it found, and given
 * back whole when re0 could not finish it. Every function runs in the
 * caller's transaction, beside the state change it pays for.
 */
import { eq } from 'drizzle-orm';
import { schema, type Tx } from '@/lib/infra/db';
import { placeHold, releaseHold, settleHold } from '@/lib/services/credits';

export interface SelfTestHold {
  holdId: string;
  testId: string;
  reeId: string;
  /** The Ree's name, the ledger row's note. */
  reeName: string;
}

/** Holds the fee against the test (`credit_hold_self_test_key`: once). Throws `InsufficientCredits` and holds nothing when the balance is short. */
export async function holdSelfTestFee(tx: Tx, input: { userId: string; testId: string; reeId: string; reeName: string; fee: number }, now = new Date()): Promise<string> {
  return placeHold(tx, { userId: input.userId, kind: 'self_test', amount: input.fee, refId: input.testId, reeId: input.reeId, note: input.reeName }, now);
}

/** The test's own fee hold, locked; anything else is a caller's mistake. */
async function testHold(tx: Tx, input: SelfTestHold) {
  const [hold] = await tx
    .select({ amount: schema.creditHold.amount, kind: schema.creditHold.kind, refId: schema.creditHold.refId })
    .from(schema.creditHold)
    .where(eq(schema.creditHold.id, input.holdId))
    .for('update');
  if (hold && (hold.kind !== 'self_test' || hold.refId !== input.testId)) throw new Error('not this self-test’s fee hold');
  return hold ?? null;
}

/** A graded test, passed or failed: the whole fee to re0, written `self_test_fee` with delta 0 beside its hold. Null when the hold was already closed. */
export async function chargeSelfTestFee(tx: Tx, input: SelfTestHold, now = new Date()): Promise<number | null> {
  const hold = await testHold(tx, input);
  if (!hold) return null;
  const settled = await settleHold(tx, input.holdId, hold.amount, { note: input.reeName, reeId: input.reeId }, now);
  return settled ? settled.charged : null;
}

/** A test re0 could not finish (`error`, `cancelled`): the whole fee back to the grants it came from, written `self_test_refund`. Null when the hold was already closed. */
export async function refundSelfTestFee(tx: Tx, input: SelfTestHold, now = new Date()): Promise<number | null> {
  if (!(await testHold(tx, input))) return null;
  return releaseHold(tx, input.holdId, { note: input.reeName, reeId: input.reeId }, now);
}
