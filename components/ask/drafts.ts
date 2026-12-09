import { POST_QUESTION_MAX } from '@/lib/domain/post';
import type { AskVisibility } from '@/components/ask/rules';

/**
 * What someone has typed but not sent, and who may see it. It waits in this
 * tab's session storage, across signing in and from 首页's box to the post
 * window, and never in an address: addresses end up in the browser's
 * history, in server logs and in links people share. It is put back, never
 * sent: sending always takes a press.
 *
 * A draft belongs to whoever typed it: `owner` is an account's id, or null
 * for a visitor -- never a name or an email. Everything that keeps or puts
 * back a draft goes through here, so the owner is always checked first.
 */
export interface AskDraft {
  text: string;
  visibility: AskVisibility;
}

/** The account looking at the page: its id, or null for a visitor. */
export type AskOwner = string | null;

const DRAFT_PREFIX = 're0.ask';
/** A little more than can be sent, so the box can say it is too long. */
const DRAFT_MAX = POST_QUESTION_MAX + 50;
/** 首页's box and the post window opened from it. */
export const HOME_DRAFT = `${DRAFT_PREFIX}:home`;
/** A question another page passes to the post window (`handOffAsk`). Only `draft=handoff` opens it. */
export const HANDOFF_DRAFT = `${DRAFT_PREFIX}:handoff`;
/** The post window's `draft` parameter for it. A fixed word: an address never names a key, and never holds the text. */
export const HANDOFF = 'handoff';

/** A Ree's box, by its slug: its share page and its Ree page share it. */
export function askDraftKey(slug: string): string {
  return `${DRAFT_PREFIX}.${slug}`;
}

type Stored = AskDraft & { owner: AskOwner };

/** What was stored, or null when it is not a draft whose owner is known. */
function parse(raw: string): Stored | null {
  try {
    const value = JSON.parse(raw) as Partial<Stored> | null;
    if (!value || typeof value.text !== 'string' || !(value.owner === null || (typeof value.owner === 'string' && value.owner))) return null;
    return { text: value.text.slice(0, DRAFT_MAX), visibility: value.visibility === 'private' ? 'private' : 'public', owner: value.owner };
  } catch {
    return null;
  }
}

/**
 * The draft kept under `key`, if this viewer may see it:
 *
 * - their own;
 * - a visitor's, for someone now signed in: they typed it before signing
 *   in. It becomes theirs, so nobody after them gets it;
 * - never another account's, which is removed, and never one with no known
 *   owner, also removed;
 * - never an account's, for a visitor. It stays, unseen, for that account
 *   to come back to (a session that ended); a different one removes it.
 */
export function readAskDraft(key: string, viewer: AskOwner): AskDraft | null {
  try {
    const storage = window.sessionStorage;
    const raw = storage.getItem(key);
    if (raw === null) return null;
    const stored = parse(raw);
    if (!stored || (stored.owner !== null && viewer !== null && stored.owner !== viewer)) {
      storage.removeItem(key);
      return null;
    }
    if (stored.owner !== null && viewer === null) return null;
    const { text, visibility } = stored;
    if (stored.owner !== viewer) storage.setItem(key, JSON.stringify({ text, visibility, owner: viewer }));
    return { text, visibility };
  } catch {
    return null;
  }
}

/** Nothing to keep. A Ree's box remembers 私密 with nothing typed, so that it outlives signing in; 首页's goes back to 公开 once it is empty, and an empty handoff is none. */
function isEmpty(key: string, draft: AskDraft | null): boolean {
  return !draft || (!draft.text.trim() && (key === HOME_DRAFT || key === HANDOFF_DRAFT || draft.visibility === 'public'));
}

/** Keeps the draft as this viewer's, or drops it: null, or nothing in it to keep. A visitor with nothing to keep leaves an account's draft where it is. */
export function keepAskDraft(key: string, viewer: AskOwner, draft: AskDraft | null): void {
  try {
    const storage = window.sessionStorage;
    if (draft && !isEmpty(key, draft)) return storage.setItem(key, JSON.stringify({ text: draft.text, visibility: draft.visibility, owner: viewer } satisfies Stored));
    const raw = storage.getItem(key);
    if (raw !== null && (viewer !== null || !parse(raw)?.owner)) storage.removeItem(key);
  } catch {
    /* Storage blocked (a private window): the draft just is not kept. */
  }
}

/**
 * A box that only ever asks in public (the share page's) shares its key with
 * the Ree page's box, which can be 私密: it puts back only a public draft,
 * and never writes over a private one kept under that key.
 */
export function readPublicAskDraft(key: string, viewer: AskOwner): AskDraft | null {
  const kept = readAskDraft(key, viewer);
  return kept?.visibility === 'public' ? kept : null;
}

export function keepPublicAskDraft(key: string, viewer: AskOwner, text: string): void {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw !== null && parse(raw)?.visibility === 'private') return;
  } catch {
    return;
  }
  keepAskDraft(key, viewer, { text, visibility: 'public' });
}

/** The last handoff could not be kept. */
let handoffFailed = false;

/**
 * Passes a question to the post window: call it as a link to
 * `?compose=…&draft=handoff` is pressed, with the same visibility as its
 * `compose`. It replaces all of the last one, which goes first, so one that
 * cannot be kept never opens the one before it. `public` only where the
 * button says that it asks in public; what came from a private post stays
 * private.
 */
export function handOffAsk(viewer: AskOwner, draft: AskDraft): void {
  handoffFailed = false;
  if (isEmpty(HANDOFF_DRAFT, draft)) return keepAskDraft(HANDOFF_DRAFT, viewer, null);
  try {
    /* Whoever's it is: an account's would otherwise be what opens after signing in. */
    window.sessionStorage.removeItem(HANDOFF_DRAFT);
  } catch {
    /* Storage blocked: there is none. */
  }
  keepAskDraft(HANDOFF_DRAFT, viewer, draft);
  handoffFailed = readAskDraft(HANDOFF_DRAFT, viewer)?.text !== draft.text.slice(0, DRAFT_MAX);
}

/** Whether the window has to say that the question did not come with it: nothing is there, and this tab could not keep it. */
export function handoffLost(): boolean {
  try {
    const storage = window.sessionStorage;
    if (storage.getItem(HANDOFF_DRAFT) !== null) return false;
    if (handoffFailed) return true;
    /* After signing in, all that is left to ask is whether anything can be kept. */
    const probe = `${DRAFT_PREFIX}:probe`;
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return false;
  } catch {
    return true;
  }
}

/**
 * Which draft the post window opens on, and the text in its address. A
 * handoff goes before both `ask` and 首页's draft, even when there is
 * nothing in it. Any other `draft`, or more than one, is no handoff.
 * `about`: it names a Ree, quotes or brings its own Rees, so it is not
 * 首页's question.
 */
export function windowDraft(params: URLSearchParams, about: boolean): { key: string | null; ask: string; handoff: boolean } {
  const given = params.getAll('draft');
  if (given.length === 1 && given[0] === HANDOFF) return { key: HANDOFF_DRAFT, ask: '', handoff: true };
  const ask = params.get('ask') ?? '';
  return { key: about || ask ? null : HOME_DRAFT, ask, handoff: false };
}

/** Signing out: nothing typed is left in the tab for whoever signs in next. */
export function forgetAskDrafts(): void {
  try {
    for (const key of Object.keys(window.sessionStorage)) if (key.startsWith(DRAFT_PREFIX)) window.sessionStorage.removeItem(key);
  } catch {
    /* As above: there was nothing to keep it in. */
  }
}

/**
 * Which way the post window opens on 首页's draft. One saved as private
 * opens as private whatever opened the window, so the header's 发帖 cannot
 * turn it public; one saved as public never turns 私密提问 (`asked`)
 * public. 首页's own 公开问 saves the draft as public first: that is the
 * author choosing.
 */
export function windowVisibility(asked: AskVisibility, draft: AskDraft | null): AskVisibility {
  return asked === 'private' || draft?.visibility === 'private' ? 'private' : 'public';
}

/** 首页's draft after typing in its box: as private as it was, until the box is emptied. */
export function typedOnHome(before: AskVisibility, text: string): AskDraft {
  return { text, visibility: text.trim() ? before : 'public' };
}
