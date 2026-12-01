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
/** 首页's box and the post window opened from it. */
export const HOME_DRAFT = `${DRAFT_PREFIX}:home`;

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
    return { text: value.text.slice(0, POST_QUESTION_MAX + 50), visibility: value.visibility === 'private' ? 'private' : 'public', owner: value.owner };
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

/** Whether the draft under `key` is private, whoever's it is. It says nothing else about it, and changes nothing. */
export function hasPrivateDraft(key: string): boolean {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw !== null && parse(raw)?.visibility === 'private';
  } catch {
    return false;
  }
}

/** Nothing to keep. A Ree's box remembers 私密 with nothing typed, so that it outlives signing in; 首页's goes back to 公开 once it is empty. */
function isEmpty(key: string, draft: AskDraft | null): boolean {
  return !draft || (!draft.text.trim() && (key === HOME_DRAFT || draft.visibility === 'public'));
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
