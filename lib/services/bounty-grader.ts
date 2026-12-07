/**
 * The model a bounty answers and grades with (docs/design/bounties.md
 * §3.4). The grading itself is the shared grader's `reference` mode
 * (`gradeReference`, lib/services/answer-grader.ts); whether a question
 * passes stays with the bounty (`questionVerdict` in lib/domain/bounty.ts),
 * which applies the bounty's own pass marks and the two-or-three gradings
 * rule.
 */
import { eq } from 'drizzle-orm';
import type { CallPurpose } from '@/lib/domain/model-calls';
import { db, schema } from '@/lib/infra/db';
import { consoleEndpoint, languageModel, modelFor } from '@/lib/infra/ai/models';
import type { GraderModel } from '@/lib/services/answer-grader';

/** A bounty's model: the shared grader's `GraderModel`. */
export type BountyModel = GraderModel;

/**
 * The model a bounty answers or grades with: the console entry fixed when it
 * was published (`bounty.answer_model`, `grade_model`), so one bounty never
 * changes model half way; the Free list when none was fixed (a draft's trial
 * run, or a deployment without console entries) or that entry was deleted.
 */
export async function bountyModel(configId: string | null, purpose: CallPurpose, userId: string | null = null): Promise<BountyModel> {
  const context = { purpose, ...(userId ? { userId } : {}) };
  if (configId) {
    const [row] = await db().select().from(schema.modelConfig).where(eq(schema.modelConfig.id, configId)).limit(1);
    if (row && row.kind === 'generation') {
      const endpoint = await consoleEndpoint({ ...row, kind: 'generation' });
      return { model: languageModel(endpoint, { ...context, audience: 'free' }), endpoint };
    }
  }
  return modelFor('generation', 'free', context);
}
