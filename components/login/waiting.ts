import { askDraftKey, HOME_DRAFT } from '@/components/ask/drafts';
import { stripLocale } from '@/i18n/paths';
import { postsViewOf } from '@/lib/domain/posts-view';

/** What signing in goes back to: a question kept in this tab (`key` is where, components/ask/drafts.ts), or a redeem code to confirm. */
export type Waiting = { kind: 'draft'; key: string } | { kind: 'redeem'; code: string };

/** With any of these the post window opens on that instead of 首页's question (components/ask/ask-dialog.tsx). */
const OPENS_ON = ['ree', 'quote', 'rees', 'ask'] as const;

/** Where the post window does not stay open: a share page has none, and the others go to another address without `compose`. */
const NO_WINDOW = /^\/(?:s\/.*|dashboard|workspace|videos|chats(?:\/.*)?|talk|rees\/(?!new$)[^/]+(?:\/video)?)$/;

/** 首页's question, if the post window puts it back at this address: exactly its own rule, the first of a repeated value counting. */
function windowDraft(path: string, params: URLSearchParams): Waiting | null {
  const compose = params.get('compose');
  if ((compose !== 'public' && compose !== 'private') || OPENS_ON.some((name) => params.get(name)) || params.has('draft')) return null;
  const moved = NO_WINDOW.test(path) || (path === '/explore' && ['posts', 'unanswered'].includes(params.get('tab') ?? ''));
  return moved ? null : { kind: 'draft', key: HOME_DRAFT };
}

/**
 * What may be waiting at `returnTo` (already a safe path, `safeReturnTo`),
 * and only what is put back there. The question itself is never in an
 * address: only where to look for it follows from one.
 *
 * - With `compose`, only the post window puts a question back, or nothing
 *   does: neither 首页's box nor a Ree's does then.
 * - 首页, unless its address is the posts feed.
 * - A Ree's page and its share page share that Ree's question.
 * - A redeem code is in the balance page's address, as `/redeem` puts it there.
 */
export function waitingAt(returnTo: string): Waiting | null {
  const { pathname, searchParams } = new URL(returnTo, 'https://re0.invalid');
  const path = stripLocale(pathname);
  if (path === '/settings') {
    const code = searchParams.get('code')?.trim().slice(0, 60);
    return searchParams.get('tab') === 'balance' && code && /^[\w\s-]+$/.test(code) ? { kind: 'redeem', code } : null;
  }
  if (searchParams.has('compose')) return windowDraft(path, searchParams);
  if (path === '/') return postsViewOf(searchParams) ? null : { kind: 'draft', key: HOME_DRAFT };
  const slug = /^\/[rs]\/([^/]+)$/.exec(path)?.[1];
  if (!slug) return null;
  try {
    return { kind: 'draft', key: askDraftKey(decodeURIComponent(slug)) };
  } catch {
    return null;
  }
}
