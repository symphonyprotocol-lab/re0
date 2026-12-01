import { FEED_TABS } from '@/lib/domain/post';

/** The feed's tabs: the three orders, then 频道 (its `?q=` searches channel names; elsewhere `?q=` searches posts). */
export const POSTS_TABS = [...FEED_TABS, 'channels'] as const;
export type PostsTab = (typeof POSTS_TABS)[number];

export interface PostsView {
  tab: PostsTab;
  q: string | null;
}

type Params = Record<string, string | string[] | undefined>;

/**
 * Explore's 帖子 tab is `/explore?posts=<tab>`, with `&q=` for a search.
 *
 * Not `?tab=`: Explore used to send `?tab=posts` and `?tab=unanswered` to
 * `/` for good (308). A browser or search engine that remembers it would go
 * back and forth between the old address and the new one. `posts` has never
 * been redirected, and must never be.
 */
export const POSTS_PARAM = 'posts';

/** What a search of posts is sorted by: it has no order of its own. */
const SEARCH_TAB: PostsTab = 'latest';

/** At most 200 units, never ending on half of an emoji. */
const searchOf = (params: Params) => (typeof params.q === 'string' ? params.q.trim().slice(0, 200).replace(/[\uD800-\uDBFF]$/, '') : '') || null;

/** What Explore's address asks for; null for its Rees. An unknown tab is 为你推荐. */
export function postsView(params: Params): PostsView | null {
  if (params[POSTS_PARAM] === undefined) return null;
  const tab = POSTS_TABS.find((key) => key === params[POSTS_PARAM]) ?? 'for_you';
  const q = searchOf(params);
  return q && tab !== 'channels' ? { tab: SEARCH_TAB, q } : { tab, q };
}

export function postsHref(tab: PostsTab, q?: string | null): string {
  return `/explore?${new URLSearchParams({ [POSTS_PARAM]: tab, ...(q ? { q } : {}) })}`;
}

/**
 * Where an old address of the feed is now, or null when `path` (without its
 * language) is not one. They were `/?tab=…`, `/?q=…` and, before those,
 * Explore's `?tab=posts` and `?tab=unanswered`. Every other parameter is
 * kept (`?compose=…`, campaign tags).
 *
 * `/?tab=` and `/?q=` only count where they opened the feed: anything else
 * at `/` (a parameter given twice, an unknown tab, an empty search) is 首页.
 */
export function movedPostsPath(path: string, search: URLSearchParams): string | null {
  const one = (name: string) => (search.getAll(name).length === 1 ? search.get(name)! : undefined);
  const q = searchOf({ q: one('q') });
  let tab: PostsTab | undefined;
  if (path === '/') {
    tab = POSTS_TABS.find((key) => key === one('tab'));
    if (q && tab !== 'channels') tab = SEARCH_TAB;
  } else if (path === '/explore' && !search.has(POSTS_PARAM)) {
    if (one('tab') === 'posts') tab = q ? SEARCH_TAB : 'for_you';
    if (one('tab') === 'unanswered') tab = 'unanswered';
    /* With nothing to search for, the first `tab` always decided. */
    if (search.get('tab') === 'posts' && !search.get('q')?.trim()) tab = 'for_you';
  }
  if (!tab) return null;
  const next = new URLSearchParams(search);
  next.delete('tab');
  next.delete('q');
  next.delete(POSTS_PARAM);
  /* 待回答 in Explore never searched. */
  const kept = path === '/explore' && tab === 'unanswered' ? null : q;
  return `${postsHref(tab, kept)}${next.size ? `&${next}` : ''}`;
}
