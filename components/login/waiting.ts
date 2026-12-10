import { askDraftKey, HOME_DRAFT, windowDraft } from '@/components/ask/drafts';
import { stripLocale } from '@/i18n/paths';
import { movedPostsPath } from '@/lib/domain/posts-view';

/** What signing in goes back to: a question kept in this tab (`key` is where, components/ask/drafts.ts), or a redeem code to confirm. */
export type Waiting = { kind: 'draft'; key: string } | { kind: 'redeem'; code: string };

/** Where the post window does not stay open: a share page has none, and the others go to another address without `compose`. The posts feed's old addresses keep it (middleware.ts). */
const NO_WINDOW = /^\/(?:s\/.*|dashboard|workspace|videos|chats(?:\/.*)?|talk|rees\/(?!new$)[^/]+(?:\/video)?)$/;

/**
 * The draft the post window puts back at this address, by the window's own
 * rule (`windowDraft`, as components/ask/ask-dialog.tsx calls it): a
 * handoff, else 首页's question unless the address names a Ree, quotes,
 * brings its own Rees or carries its text in `ask`.
 */
function windowWaiting(path: string, params: URLSearchParams): Waiting | null {
  const compose = params.get('compose');
  if ((compose !== 'public' && compose !== 'private') || NO_WINDOW.test(path)) return null;
  const { key } = windowDraft(params, Boolean(params.get('ree') || params.get('quote') || params.get('rees')));
  return key ? { kind: 'draft', key } : null;
}

/**
 * What may be waiting at `returnTo` (already a safe path, `safeReturnTo`),
 * and only what is put back there. The question itself is never in an
 * address: only where to look for it follows from one.
 *
 * - With `compose`, only the post window puts a question back, or nothing
 *   does: neither 首页's box nor a Ree's does then.
 * - 首页, unless its address is an old one of the posts feed, which goes to Explore.
 * - A Ree's page and its share page share that Ree's question.
 * - A redeem code is in the 兑换 tab's address, as `/redeem` puts it there.
 */
export function waitingAt(returnTo: string): Waiting | null {
  const { pathname, searchParams } = new URL(returnTo, 'https://re0.invalid');
  const path = stripLocale(pathname);
  if (path === '/settings') {
    const code = searchParams.get('code')?.trim().slice(0, 60);
    return searchParams.get('tab') === 'redeem' && code && /^[\w\s-]+$/.test(code) ? { kind: 'redeem', code } : null;
  }
  if (searchParams.has('compose')) return windowWaiting(path, searchParams);
  if (path === '/') return movedPostsPath(path, searchParams) ? null : { kind: 'draft', key: HOME_DRAFT };
  const slug = /^\/[rs]\/([^/]+)$/.exec(path)?.[1];
  if (!slug) return null;
  try {
    return { kind: 'draft', key: askDraftKey(decodeURIComponent(slug)) };
  } catch {
    return null;
  }
}
