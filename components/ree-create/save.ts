import type { ReeFormState } from '@/components/ree-form/fields';
import { validateReeFields, type ReeFieldError } from '@/lib/domain/ree';
import type { Ree } from '@/lib/services/rees';

/**
 * Every field `PATCH /api/rees/[id]` would otherwise empty: it replaces
 * them, so each save sends them all. The cover and what only 设置 edits
 * stay as they are when they are not sent.
 */
export const MAIN_FIELDS = ['name', 'description', 'avatarBlob', 'color', 'category', 'tags', 'systemPrompt', 'sampleQuestions', 'isPublic', 'queryFee'] as const;
type MainField = (typeof MAIN_FIELDS)[number];
export type MainForm = Pick<ReeFormState, MainField>;

/** A stored Ree as the form edits it. */
export function mainFormOf(ree: Pick<Ree, MainField>): MainForm {
  return {
    name: ree.name,
    description: ree.description,
    avatarBlob: ree.avatarBlob,
    color: ree.color as MainForm['color'],
    category: ree.category as MainForm['category'],
    tags: ree.tags,
    systemPrompt: ree.systemPrompt,
    sampleQuestions: ree.sampleQuestions.join('\n'),
    isPublic: ree.isPublic,
    queryFee: ree.queryFee,
  };
}

/** The fields changed here since they were loaded or last saved. */
export function changedFields(form: MainForm, base: MainForm): MainField[] {
  return MAIN_FIELDS.filter((key) => JSON.stringify(form[key]) !== JSON.stringify(base[key]));
}

/**
 * All the main fields to send: the Ree as it is now, with only what was
 * changed here on top, so a step keeps what it does not edit and what
 * another page saved. The server checks no version: an edit saved elsewhere
 * between reading and sending is still overwritten, as in 设置.
 */
export function mergeForSave(latest: MainForm, form: MainForm, base: MainForm): MainForm {
  return { ...latest, ...Object.fromEntries(changedFields(form, base).map((key) => [key, form[key]])) };
}

export type SaveAnswer = { ok: boolean; status: number; data: { ree?: Ree; error?: string } };
export type SaveResult =
  | { kind: 'saved'; ree: Ree }
  /** Not saved: these fields, or the server's own refusal. */
  | { kind: 'refused'; code: string }
  /** Deleted meanwhile. */
  | { kind: 'gone' }
  /** Published or taken down meanwhile: it is edited in 设置 now. */
  | { kind: 'elsewhere' }
  /** It could not be read, so nothing was sent; or sent, with no certain answer. The same save may be sent again. */
  | { kind: 'failed' };

/** One save: read the Ree as it is now, put the edits on top, send all of it. */
export async function saveRee(form: MainForm, base: MainForm, request: {
  load: () => Promise<SaveAnswer>;
  /** PATCHes; `coverBlob` is added there when it was edited. */
  patch: (fields: MainForm) => Promise<SaveAnswer>;
}): Promise<SaveResult> {
  /* Before anything is sent: an emptied fee would reach the server as 0. */
  const own = validateReeFields(form, 3);
  if (own) return { kind: 'refused', code: own.error };
  const latest = await request.load();
  if (latest.status === 404) return { kind: 'gone' };
  if (!latest.ok || !latest.data.ree) return { kind: 'failed' };
  if (latest.data.ree.isPublished || latest.data.ree.moderatedAt) return { kind: 'elsewhere' };
  const fields = mergeForSave(mainFormOf(latest.data.ree), form, base);
  const invalid = validateReeFields(fields, 3);
  if (invalid) return { kind: 'refused', code: invalid.error satisfies ReeFieldError };
  const saved = await request.patch(fields);
  if (saved.ok && saved.data.ree) return { kind: 'saved', ree: saved.data.ree };
  if (saved.status === 404) return { kind: 'gone' };
  if (saved.status >= 400 && saved.status < 500 && saved.status !== 408) return { kind: 'refused', code: saved.data.error ?? 'generic' };
  return { kind: 'failed' };
}

/** `?step=` after creating: 1 to 3, anything else (or more than one) the first. */
export function stepOf(value: unknown): 1 | 2 | 3 {
  return value === '2' ? 2 : value === '3' ? 3 : 1;
}

/** The same, from the address in the browser: the server's first page and the browser's must agree. */
export function stepIn(search: { getAll: (name: string) => string[] }): 1 | 2 | 3 {
  const values = search.getAll('step');
  return stepOf(values.length === 1 ? values[0] : undefined);
}
