import { LIST_PAGE_SIZES } from '@/lib/constants';
import { KNOWLEDGE_KIND_LIST } from '@/lib/domain/knowledge';
import type { KnowledgeTab } from '@/lib/services/knowledge';

export const LIBRARY_TABS = ['all', 'ready', 'processing', 'failed', 'paused'] as const satisfies readonly KnowledgeTab[];
export const LIBRARY_SORTS = ['new', 'old', 'title'] as const;
/** Older links' names for the sorts. */
const SORT_ALIASES: Record<string, (typeof LIBRARY_SORTS)[number]> = { recent: 'new', oldest: 'old', name: 'title' };

/** What the library's address asks for; defaults are left out of it. */
export function libraryQuery(search: URLSearchParams) {
  const sort = SORT_ALIASES[search.get('sort') ?? ''] ?? search.get('sort') ?? 'new';
  return {
    q: search.get('q') ?? '',
    status: LIBRARY_TABS.find((tab) => tab === search.get('status')) ?? ('all' as KnowledgeTab),
    kind: (KNOWLEDGE_KIND_LIST as readonly string[]).includes(search.get('kind') ?? '') ? search.get('kind')! : 'all',
    sort: (LIBRARY_SORTS as readonly string[]).includes(sort) ? sort : 'new',
    size: (LIST_PAGE_SIZES as readonly number[]).includes(Number(search.get('size'))) ? Number(search.get('size')) : 20,
    page: Math.max(1, Number(search.get('page')) || 1),
    folder: search.get('folder') || 'all',
    trash: search.get('view') === 'trash',
    preview: search.get('preview'),
  };
}
export type LibraryQuery = ReturnType<typeof libraryQuery>;

export function libraryParams(query: Omit<LibraryQuery, 'preview'> & { preview?: string | null }): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  if (query.kind !== 'all') params.set('kind', query.kind);
  if (query.folder !== 'all') params.set('folder', query.folder);
  if (query.status !== 'all' && !query.trash) params.set('status', query.status);
  if (query.sort !== 'new') params.set('sort', query.sort);
  if (query.size !== 20) params.set('size', String(query.size));
  if (query.page > 1) params.set('page', String(query.page));
  if (query.trash) params.set('view', 'trash');
  if (query.preview) params.set('preview', query.preview);
  return params;
}
