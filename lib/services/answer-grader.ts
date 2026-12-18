/**
 * The answer grader's model calls (contract: lib/domain/answer-grade.ts):
 * one grading of one answer, in either mode, by the model the caller
 * chooses. A reply that is not a grading is asked once more; a provider
 * error, or a second unreadable reply, throws -- the caller decides
 * whether to wait (bounties §3.4) or stop and refund (self-test §5.2). A
 * caller grades one pass at a time and stores it (`regrade` says whether
 * another is due), so a run that stops half way resumes where it was.
 *
 * Models: a bounty's are fixed when it is published (`bountyModel` in
 * bounty-grader.ts); a self-test's grader is the `plan` generation chain
 * whoever the owner is -- one ruler for every Ree (self-test §3.3).
 */
import { generateText, type LanguageModel } from 'ai';
import {
  groundedInstructions,
  groundedMaterial,
  readGroundedGrade,
  readReferenceGrade,
  referenceInstructions,
  referenceMaterial,
  UnreadableGrade,
  type GroundedGrade,
  type GroundedGradeInput,
  type ReadGrade,
  type ReferenceGradeInput,
} from '@/lib/domain/answer-grade';
import { modelFor, type ModelEndpoint } from '@/lib/infra/ai/models';

/** The model a grading is asked of, and the entry it comes from. */
export interface GraderModel {
  model: LanguageModel;
  endpoint: ModelEndpoint;
}

/** Reads asked of the grader before it counts as unavailable: a reply that is not a grading is asked again. */
const READS = 2;
/** Room for a grading: a reasoning backup model thinks first, and at 800 its grading came back cut off. */
const GRADE_OUTPUT_TOKENS = 3_000;

/** The self-test's grader: the plan generation chain, logged as the owner's `self_test_grade` calls. */
export function selfTestGrader(ownerId: string): Promise<GraderModel> {
  return modelFor('generation', 'plan', { userId: ownerId, purpose: 'self_test_grade' });
}

async function ask<T>(grader: GraderModel, instructions: string, prompt: string, read: (reply: string) => T, signal?: AbortSignal): Promise<T & { model: string }> {
  let last: unknown = null;
  for (let attempt = 0; attempt < READS; attempt += 1) {
    const own = AbortSignal.timeout(Math.max(grader.endpoint.timeoutMs, 30_000) * 2);
    const { text, response } = await generateText({
      model: grader.model,
      instructions,
      prompt,
      maxOutputTokens: GRADE_OUTPUT_TOKENS,
      temperature: 0,
      maxRetries: 1,
      abortSignal: signal ? AbortSignal.any([own, signal]) : own,
    });
    try {
      return { ...read(text), model: response.modelId || grader.endpoint.model };
    } catch (error) {
      if (!(error instanceof UnreadableGrade)) throw error;
      last = error;
    }
  }
  throw last;
}

/** One reference grading (bounties). `swap`: rubric before reference. */
export function gradeReference(input: ReferenceGradeInput, grader: GraderModel, swap: boolean): Promise<ReadGrade & { model: string }> {
  return ask(grader, referenceInstructions(input.kind, input.lang), referenceMaterial(input, swap), readReferenceGrade);
}

/** One grounded grading (self-test). `swap`: passages, last first, before the answer. `signal` cuts it off (the run's request ending). */
export function gradeGrounded(input: GroundedGradeInput, grader: GraderModel, swap: boolean, signal?: AbortSignal): Promise<GroundedGrade & { model: string }> {
  return ask(grader, groundedInstructions(input.lang), groundedMaterial(input, swap), readGroundedGrade, signal);
}
