/**
 * The blind test's grader (docs/design/bounties.md §3.4): one grading of one
 * answer by the bounty's grading model. This is the `reference` mode of the
 * shared grader (docs/design/self-test.md §5.2); when that module lands,
 * `gradeReference` moves into it and this file keeps only the model choice.
 * There, `swap` (reference and rubric read in the other order) belongs to
 * the reference mode alone. Whether a question passes stays with the bounty
 * (`questionVerdict` in lib/domain/bounty.ts): it applies the bounty's own
 * pass marks and the two-or-three gradings rule, which the grader knows
 * nothing about.
 */
import { generateText } from 'ai';
import { eq } from 'drizzle-orm';
import { gradeInstructions, gradeMaterial, readGrade, UnreadableGrade, type ReadGrade, type ReferenceGradeInput } from '@/lib/domain/bounty-grading';
import type { CallPurpose } from '@/lib/domain/model-calls';
import { db, schema } from '@/lib/infra/db';
import { consoleEndpoint, languageModel, modelFor, type ModelEndpoint } from '@/lib/infra/ai/models';
import type { LanguageModel } from 'ai';

export interface BountyModel {
  model: LanguageModel;
  endpoint: ModelEndpoint;
}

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

/** Reads asked of the grader before it counts as unavailable: a reply that is not a grading is asked again. */
const READS = 2;

/** One grading. Throws when the model fails or never writes a grading; the run then waits for the grader (§3.4). */
export async function gradeReference(input: ReferenceGradeInput, grader: BountyModel, swap: boolean): Promise<ReadGrade & { model: string }> {
  let last: unknown = null;
  for (let read = 0; read < READS; read += 1) {
    const { text, response } = await generateText({
      model: grader.model,
      instructions: gradeInstructions(input.kind, input.lang),
      prompt: gradeMaterial(input, swap),
      maxOutputTokens: 800,
      temperature: 0,
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(Math.max(grader.endpoint.timeoutMs, 30_000) * 2),
    });
    try {
      return { ...readGrade(text), model: response.modelId || grader.endpoint.model };
    } catch (error) {
      if (!(error instanceof UnreadableGrade)) throw error;
      last = error;
    }
  }
  throw last;
}
