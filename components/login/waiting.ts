import { askDraftKey, HOME_DRAFT } from '@/components/ask/drafts';
import { stripLocale } from '@/i18n/paths';

/** What signing in goes back to: a question kept in this tab (`key` is where, components/ask/drafts.ts), or a redeem code to confirm. */
export type Waiting = { kind: 'draft'; key: string } | { kind: 'redeem'; code: string };

/**
 * What may be waiting at `returnTo` (already a safe path, `safeReturnTo`).
 * The question itself is never in an address: only where to look for it
 * follows from one. 首页 and the post window (`?compose=`, over any page)
 * share a draft; a Ree's page and its share page share that Ree's. A redeem
 * code is in the balance page's address, as `/redeem` puts it there.
 */
export function waitingAt(returnTo: string): Waiting | null {
  const url = new URL(returnTo, 'https://re0.invalid');
  const path = stripLocale(url.pathname);
  if (path === '/settings') {
    const code = url.searchParams.get('code')?.trim().slice(0, 60);
    return url.searchParams.get('tab') === 'balance' && code && /^[\w\s-]+$/.test(code) ? { kind: 'redeem', code } : null;
  }
  if (path === '/' || url.searchParams.has('compose')) return { kind: 'draft', key: HOME_DRAFT };
  const slug = /^\/[rs]\/([^/]+)$/.exec(path)?.[1];
  if (!slug) return null;
  try {
    return { kind: 'draft', key: askDraftKey(decodeURIComponent(slug)) };
  } catch {
    return null;
  }
}
