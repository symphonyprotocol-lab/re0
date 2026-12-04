import { oneAtATime } from '@/components/content/one-at-a-time';
import { clearMarker, hasMarker, writeMarker } from '@/components/ree-create/marker';
import { isUuid } from '@/lib/domain/list';
import type { ReeDraft, ReeFieldError } from '@/lib/domain/ree';

/** What `api()` answers. Status 0: there was no response. */
export type Answer = { ok: boolean; status: number; data: { id?: unknown; draft?: unknown; error?: string; step?: number } };

/**
 * What a request that may not simply be sent again says: done; refused, so
 * nothing was made; or unknown, where it may have been. Only an answer that
 * is certainly the server's own refusal is one. A 408 is a timeout.
 */
export type Outcome = { kind: 'done'; id: string } | { kind: 'refused'; code: string } | { kind: 'unknown' };

export function outcomeOf(answer: Answer): Outcome {
  if (answer.ok) return isUuid(answer.data.id) ? { kind: 'done', id: answer.data.id } : { kind: 'unknown' };
  if (answer.status >= 400 && answer.status < 500 && answer.status !== 408) return { kind: 'refused', code: answer.data.error ?? 'generic' };
  return { kind: 'unknown' };
}

/** Adding knowledge: its one refusal that is not a 4xx is a source that cannot be reached, found before anything is kept. */
export function addOutcomeOf(answer: Answer): Outcome {
  if (answer.status === 502 && answer.data.error === 'source_unreachable') return { kind: 'refused', code: 'source_unreachable' };
  return outcomeOf(answer);
}

/**
 * Whether the server now has exactly this draft. It shortens what is far too
 * long and answers what it kept, so a 200 alone does not say so.
 */
export function draftSaved(answer: Answer, draft: ReeDraft): boolean {
  if (!answer.ok || !answer.data.draft || typeof answer.data.draft !== 'object') return false;
  const kept = answer.data.draft as Record<string, unknown>;
  return (Object.keys(draft) as (keyof ReeDraft)[]).every((key) => JSON.stringify(kept[key]) === JSON.stringify(draft[key]));
}

export interface CreateSteps {
  /** PUTs the whole draft. */
  save: (draft: ReeDraft) => Promise<Answer>;
  /** POSTs /api/rees. */
  post: () => Promise<Answer>;
  /** Notes that a request is about to go out. False: it could not be noted. */
  mark: () => boolean;
  unmark: () => void;
}

export type CreateResult =
  | { kind: 'created'; id: string }
  /** The server's answer: no Ree was made. */
  | { kind: 'refused'; code: string }
  /** The draft was not certainly saved, so nothing was asked of the server. */
  | { kind: 'unsaved' }
  /** It could not be noted, so nothing was asked: after a reload nobody could tell that it had been. */
  | { kind: 'unmarked' }
  /** There may be a Ree. Nothing may be saved or sent until its owner says so: both would make another. */
  | { kind: 'unknown' };

/**
 * One attempt to make a Ree: save all of the draft, note that the request
 * is going out, send it once. The note stays only while the result is not
 * known. Nothing here tries again.
 */
export async function createRee(draft: ReeDraft, steps: CreateSteps): Promise<CreateResult> {
  if (!draftSaved(await steps.save(draft), draft)) return { kind: 'unsaved' };
  if (!steps.mark()) return { kind: 'unmarked' };
  const outcome = outcomeOf(await steps.post());
  if (outcome.kind === 'unknown') return { kind: 'unknown' };
  steps.unmark();
  return outcome.kind === 'done' ? { kind: 'created', id: outcome.id } : { kind: 'refused', code: outcome.code };
}

export type LockManagerLike = { request: <T>(name: string, options: { ifAvailable: true }, run: (lock: unknown) => Promise<T>) => Promise<T> };

/**
 * Runs `run` unless another tab of this browser is creating for the same
 * account (`'busy'`). It cannot see other browsers or devices; a browser
 * without Web Locks just runs.
 */
export async function inOneTab<T>(owner: string, run: () => Promise<T>, locks: LockManagerLike | undefined): Promise<T | 'busy'> {
  if (!locks) return run();
  return locks.request<T | 'busy'>(`re0:create-ree:${owner}`, { ifAvailable: true }, async (lock) => (lock ? run() : 'busy'));
}

/**
 * What pressing 创建 does. Nothing is saved or sent while this account has
 * an attempt here whose result is not known.
 */
export async function attemptCreate(owner: string, draft: ReeDraft, request: Pick<CreateSteps, 'save' | 'post'>, locks: LockManagerLike | undefined): Promise<CreateResult | { kind: 'busy' }> {
  const result = await inOneTab<CreateResult>(owner, async () => {
    if (hasMarker(owner)) return { kind: 'unknown' };
    const attempt = crypto.randomUUID();
    return createRee(draft, { ...request, mark: () => writeMarker(owner, attempt), unmark: () => clearMarker(owner, attempt) });
  }, locks);
  return result === 'busy' ? { kind: 'busy' } : result;
}

/**
 * What a press of 创建 does: one attempt at a time, and none at all once a
 * Ree has been made. `'pressed'`: this press did nothing, because another one
 * is running or has already made it (another tab is `{ kind: 'busy' }`).
 */
export function createPress() {
  const run = oneAtATime();
  let made = false;
  return async function press(attempt: () => Promise<CreateResult | { kind: 'busy' }>): Promise<CreateResult | { kind: 'busy' } | 'pressed'> {
    if (made) return 'pressed';
    let result: CreateResult | { kind: 'busy' } | undefined;
    const ran = await run(async () => {
      result = await attempt();
      if (result.kind === 'created') made = true;
    });
    return ran && result ? result : 'pressed';
  };
}

/** The fields this step does not show, each with the refusals that are about it. */
export type HiddenField = 'description' | 'tags' | 'prompt' | 'fee';
const HIDDEN: Partial<Record<ReeFieldError, HiddenField>> = { description: 'description', length: 'tags', limit: 'tags', prompt: 'prompt', fee: 'fee' };

/** The hidden field a refusal is about, to show it with its saved value; null for one already shown. */
export function hiddenFieldFor(code: string): HiddenField | null {
  return HIDDEN[code as ReeFieldError] ?? null;
}
