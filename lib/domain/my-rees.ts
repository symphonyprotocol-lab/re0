/** What `/rees` and a Ree's header say about its state, and the list's addresses. */
import { REE_PAGE_SIZES } from '@/lib/constants';
import { param } from '@/lib/domain/list';
import type { ReeSort, ReeVisibility } from '@/lib/services/rees';

export type ReeState = 'published' | 'unpublished' | 'private' | 'moderated';

/** Taken down wins over everything the owner chose. */
export function reeState(ree: { isPublic?: boolean; isPublished?: boolean; moderatedAt?: Date | string | null }): ReeState {
  return ree.moderatedAt ? 'moderated' : !ree.isPublic ? 'private' : ree.isPublished ? 'published' : 'unpublished';
}

export type ReeReadiness = 'empty' | 'failed' | 'processing' | 'ready' | 'partial';

/** The one line a card says about its sources, what needs the owner first. `partial`: the rest are paused. */
export function reeReadiness({ sources, ready, processing, failed }: { sources: number; ready: number; processing: number; failed: number }): ReeReadiness {
  if (!sources) return 'empty';
  if (failed) return 'failed';
  if (processing) return 'processing';
  return ready >= sources ? 'ready' : 'partial';
}

/** A Ree's live sources (not paused, not in the trash) by status (lib/services/ree-page.ts): the Ree page's 知识已就绪, for its owner only. */
export interface KnowledgeState {
  total: number;
  ready: number;
  processing: number;
  failed: number;
}

export type KnowledgeReadiness = 'none' | 'ready' | 'processing' | 'failed';

/** What the page says of its knowledge: a failure first, then work still running; 知识已就绪 only when every live source is ready. */
export function knowledgeReadiness({ total, ready, processing, failed }: KnowledgeState): KnowledgeReadiness {
  if (!total) return 'none';
  if (failed) return 'failed';
  if (processing || ready < total) return 'processing';
  return 'ready';
}

/** How `/rees` writes a sort in its address. */
export const REE_SORT_PARAMS: Record<ReeSort, { sort?: string; order?: string }> = {
  default: {},
  name_asc: { sort: 'name', order: 'asc' },
  name_desc: { sort: 'name', order: 'desc' },
  sources_desc: { sort: 'sources', order: 'desc' },
  sources_asc: { sort: 'sources', order: 'asc' },
  answers_desc: { sort: 'answers', order: 'desc' },
  answers_asc: { sort: 'answers', order: 'asc' },
};

export const MY_REE_FILTERS = ['all', 'public', 'private', 'published', 'unpublished'] as const satisfies readonly ReeVisibility[];

export interface MyReesQuery {
  q: string;
  visibility: ReeVisibility;
  sort: ReeSort;
  size: number;
  page: number;
  view: 'cards' | 'list';
}

type Search = Record<string, string | string[] | undefined>;

/** `q`, `visibility`, `sort=name|sources|answers` + `order`, `view=list`, `size`, `page`; anything else is its default. */
export function myReesQuery(search: Search): MyReesQuery {
  const visibility = MY_REE_FILTERS.find((value) => value === param(search, 'visibility')) ?? 'all';
  const by = param(search, 'sort');
  const order = param(search, 'order');
  const sort: ReeSort =
    by === 'name' ? (order === 'desc' ? 'name_desc' : 'name_asc')
    : by === 'sources' ? (order === 'asc' ? 'sources_asc' : 'sources_desc')
    : by === 'answers' ? (order === 'asc' ? 'answers_asc' : 'answers_desc')
    : 'default';
  const size = Number(param(search, 'size'));
  const page = Number(param(search, 'page'));
  return {
    q: param(search, 'q').trim().slice(0, 200),
    visibility,
    sort,
    size: (REE_PAGE_SIZES as readonly number[]).includes(size) ? size : REE_PAGE_SIZES[0],
    page: Number.isInteger(page) && page > 0 ? page : 1,
    view: param(search, 'view') === 'list' ? 'list' : 'cards',
  };
}

/** The address of a query: defaults are left out. */
export function myReesHref(query: MyReesQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  if (query.visibility !== 'all') params.set('visibility', query.visibility);
  const { sort, order } = REE_SORT_PARAMS[query.sort];
  if (sort) params.set('sort', sort);
  if (order) params.set('order', order);
  if (query.view === 'list') params.set('view', 'list');
  if (query.size !== REE_PAGE_SIZES[0]) params.set('size', String(query.size));
  if (query.page > 1) params.set('page', String(query.page));
  const value = params.toString();
  return value ? `/rees?${value}` : '/rees';
}

export function favoriteReesHref(page = 1): string {
  return page > 1 ? `/rees?tab=favorites&page=${page}` : '/rees?tab=favorites';
}
