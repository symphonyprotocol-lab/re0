import { FEED_TABS } from '@/lib/domain/post';

/** The feed's tabs: the three orders, then 频道 (its `?q=` searches channel names; elsewhere `?q=` searches posts). */
export const POSTS_TABS = [...FEED_TABS, 'channels'] as const;
export type PostsTab = (typeof POSTS_TABS)[number];

export interface PostsView {
  tab: PostsTab;
  q: string | null;
}

/**
 * Where the feed's page is (app/(product)/posts-feed). It is not an address:
 * the middleware serves it at `/?tab=…` and `/?q=…`, so the front page does
 * not load the feed's code and styles, and sends anyone who asks for it by
 * name to `/`.
 */
export const POSTS_FEED_ROUTE = '/posts-feed';

/** The same from a query string, a repeated parameter being a list as it is for a page. */
export function postsViewOf(search: URLSearchParams): PostsView | null {
  return postsView(Object.fromEntries([...new Set(search.keys())].map((key) => [key, search.getAll(key).length > 1 ? search.getAll(key) : search.get(key)!])));
}

/** What `/` was asked for: a tab, or a post search; null for 首页 itself. Anything else in the address (`?compose=…`) belongs to 首页. */
export function postsView(params: Record<string, string | string[] | undefined>): PostsView | null {
  const q = (typeof params.q === 'string' ? params.q.trim().slice(0, 200) : '') || null;
  const tab = POSTS_TABS.find((key) => key === params.tab);
  if (tab === 'channels') return { tab, q };
  /* A search has no order of its own: the newest first. */
  if (q) return { tab: 'latest', q };
  return tab ? { tab, q: null } : null;
}
