/**
 * Changes to a bounty's hidden questions that the database alone does not
 * guard (docs/design/bounties.md §0.2, Q24). Phase 2's question editor builds
 * on these.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { schema, type Tx } from '@/lib/infra/db';

export type QuestionDeleteRefusal = 'not_found' | 'locked';

/**
 * Deletes one question, only while its bounty is a draft nobody has entered
 * (`locked_at` is null) and no person's run has used it. Its admin trial
 * runs' answers go with it (`bounty_run_answer.question_id` cascades), so a
 * person's graded answers never can. Locks the bounty row first, like every
 * other bounty change.
 */
export async function deleteBountyQuestion(tx: Tx, questionId: string): Promise<{ ok: true } | { ok: false; reason: QuestionDeleteRefusal }> {
  const [question] = await tx.select({ bountyId: schema.bountyQuestion.bountyId }).from(schema.bountyQuestion).where(eq(schema.bountyQuestion.id, questionId));
  if (!question) return { ok: false, reason: 'not_found' };
  const [bounty] = await tx
    .select({ status: schema.bounty.status, lockedAt: schema.bounty.lockedAt })
    .from(schema.bounty)
    .where(eq(schema.bounty.id, question.bountyId))
    .for('update');
  if (!bounty || bounty.status !== 'draft' || bounty.lockedAt) return { ok: false, reason: 'locked' };
  const [personRun] = await tx
    .select({ id: schema.bountyRun.id })
    .from(schema.bountyRun)
    .where(and(eq(schema.bountyRun.bountyId, question.bountyId), isNull(schema.bountyRun.trialBy)))
    .limit(1);
  if (personRun) return { ok: false, reason: 'locked' };
  const deleted = await tx
    .delete(schema.bountyQuestion)
    .where(and(eq(schema.bountyQuestion.id, questionId), eq(schema.bountyQuestion.bountyId, question.bountyId)))
    .returning({ id: schema.bountyQuestion.id });
  return deleted.length > 0 ? { ok: true } : { ok: false, reason: 'not_found' };
}
