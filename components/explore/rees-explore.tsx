'use client';

import { Fragment, useCallback, useEffect, useRef, useState, useTransition, type MouseEvent, type ReactNode } from 'react';
import { EXPLORE_RESULTS, REE_CATEGORIES } from '@/lib/constants';
import { explorePath, type ExploreQuery, type ExploreSort } from '@/lib/domain/explore';
import type { ExploreResult, ReeCard as Card } from '@/lib/services/explore';
import { ListFoot } from '@/components/content/post-list';
import { ReeCard } from '@/components/content/ree-card';
import { useMore } from '@/components/content/use-more';
import { explorePageCount, explorePagePath } from '@/components/discover/explore-pages';
import { rememberExploreReturn, takePublicReturn } from '@/components/discover/public-visit';
import { ExploreHead } from '@/components/explore/explore-head';
import { MatchCard } from '@/components/explore/match-card';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Pagination } from '@/components/ui/kit/choices';
import { Button, IconButton, Loading, Note, Select, StateCard } from '@/components/ui/kit/parts';
import { Icon } from '@/components/ui/icons';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import './explore.css';

/** What the list had when a card was opened, so coming back shows the same cards at the same place. It lasts as long as this tab's app. */
let kept: { path: string; scrollY: number; items: Card[]; next: string | null; favorites: string[] } | null = null;

export interface ReesExploreProps {
  query: ExploreQuery;
  result: ExploreResult;
  /** The numbered page (`?page=`) the server's batch is; the list goes on from it. */
  page: number;
  limited: boolean;
  favoriteIds?: string[];
  viewerId?: string;
  now: number;
  intro: { title: string; body: string };
  /** Under the bar on the plain list: the Rees the viewer saved. */
  saved?: ReactNode;
  /** Above a search's results: ask them all. */
  together?: ReactNode;
  /** In place of the results when there are none. */
  next?: ReactNode;
  /** At the end. */
  footer?: ReactNode;
}

/**
 * Explore's Rees. The search, the category and the order are the address,
 * so they can be shared, gone back to and crawled; the list loads more as
 * it scrolls, and each batch is also a numbered page with plain links.
 */
export function ReesExplore(props: ReesExploreProps) {
  const { query, result, page, limited, intro, saved, together, next, footer } = props;
  const { t, locale } = useI18n();
  const e = t.discover.explore;
  const n = (value: number) => formatNumber(value, locale);
  const router = useRouter();

  /* The box follows the address (back, forward, a new search), unless something was typed since the last search. */
  const [q, setQ] = useState(query.q);
  const typed = useRef(false);
  useEffect(() => {
    if (!typed.current) setQ(query.q);
  }, [query.q]);

  /* Another search, category or order is a new address. Meanwhile the old list stays, marked busy; the router drops an answer to one that was left. */
  const [pending, startList] = useTransition();
  const [pendingQ, setPendingQ] = useState('');
  const go = (changes: Partial<ExploreQuery>) => {
    typed.current = false;
    setPendingQ({ ...query, ...changes }.q);
    startList(() => router.push(explorePath(query, changes), { scroll: false }));
  };
  const searching = pending && Boolean(pendingQ);
  /* A plain click changes the list in place; any other opens the link. */
  const follow = (event: MouseEvent, changes: Partial<ExploreQuery>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(changes);
  };

  /* An old link's `size` no longer means anything: show the page's own address. */
  const current = explorePagePath(query, page);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('size')) router.replace(current, { scroll: false });
  }, [current, router]);

  /* Another address is another list, and so is a search that could not run and now has. Saving a Ree only refreshes this one: what had loaded stays. */
  const list = [current, result.mode, limited].join(' ');
  const searched = result.mode === 'search';

  return (
    <>
      <header className="xpl-intro">
        <h1 className="ui-h2">{intro.title}</h1>
        <p className="ui-small">{intro.body}</p>
      </header>
      <ExploreHead
        current="rees"
        search={
          <form
            role="search"
            action="/explore"
            className="xpl-box"
            onSubmit={(event) => {
              event.preventDefault();
              go({ q: q.trim() });
            }}
          >
            <Icon name="search" className="" />
            <input
              id="explore-input"
              name="q"
              value={q}
              maxLength={4000}
              autoComplete="off"
              enterKeyHint="search"
              aria-label={e.label}
              placeholder={e.placeholder}
              onChange={(event) => {
                typed.current = true;
                setQ(event.target.value);
              }}
            />
            {query.q && <IconButton icon="close" flat label={e.clear} onClick={() => go({ q: '' })} />}
            <Button type="submit" look="primary" busy={searching && q.trim() === pendingQ}>
              {e.submit}
            </Button>
          </form>
        }
        filters={
          <>
            <nav className="xpl-chips" aria-label={e.categoriesLabel}>
              {[null, ...REE_CATEGORIES].map((category) => (
                <Link
                  key={category ?? 'all'}
                  href={explorePath({ category })}
                  scroll={false}
                  className="ui-chip"
                  aria-current={query.category === category ? 'page' : undefined}
                  onClick={(event) => follow(event, { category })}
                >
                  {category ? t.common.categories[category] : t.discover.allCategories}
                </Link>
              ))}
            </nav>
            <Select label={e.sort} aria-label={e.sort} value={query.sort} onChange={(event) => go({ sort: event.target.value as ExploreSort })}>
              {(['active', 'answers', 'free'] as const).map((sort) => (
                <option key={sort} value={sort}>
                  {e.sorts[sort]}
                </option>
              ))}
            </Select>
          </>
        }
      />

      {limited && (
        <Note tone="warn" icon="clock" role="alert">
          {e.limited}{' '}
          {/* The same address again: the search, if there is room for it now. */}
          <Button small look="white" busy={pending} onClick={() => startList(() => router.refresh())}>
            {e.retry}
          </Button>
        </Note>
      )}
      <div role="status" aria-live="polite" className="xpl-count">
        {searching ? (
          <Loading>{fill(e.searching, { q: pendingQ })}</Loading>
        ) : (
          <>
            {query.q && !limited && <b>{fill(t.explore.searchHead, { q: query.q })}</b>}
            <span>{fill(e.results, { n: n(result.total) })}</span>
            <small>{searched ? fill(e.searchNote, { n: EXPLORE_RESULTS }) : e.browseNote}</small>
          </>
        )}
      </div>
      {/* These come from the server ready made, without a key: each in a fragment of its own. */}
      <Fragment>{!query.q && !query.category && page === 1 && saved}</Fragment>
      <Fragment>{searched && together}</Fragment>

      <div className="xpl-results" data-busy={pending || undefined} aria-busy={pending}>
        {result.items.length > 0 ? (
          <Results key={list} {...props} current={current} />
        ) : (
          <>
            <StateCard
              title={e.emptyTitle}
              body={e.emptyBody}
              actions={
                <Button look="white" icon="refresh" onClick={() => go({ q: '', category: null, sort: 'active' })}>
                  {e.reset}
                </Button>
              }
            />
            <Fragment>{query.q && next}</Fragment>
          </>
        )}
      </div>
      <Fragment>{footer}</Fragment>
    </>
  );
}

/** One list. A new one is a new component, so nothing of the last one's loading is left in it. */
function Results({ query, result, page, limited, favoriteIds, viewerId, now, current }: ReesExploreProps & { current: string }) {
  const { t, locale } = useI18n();
  const e = t.discover.explore;
  const searched = result.mode === 'search';
  const [favorites, setFavorites] = useState(() => favoriteIds ?? []);
  const listPath = explorePath(limited ? { ...query, q: '' } : query);
  const { page: list, setPage, foot } = useMore<Card>(
    { items: result.items, next: result.nextCursor },
    async (cursor) => {
      const params = new URLSearchParams(listPath.split('?')[1] ?? '');
      params.set('cursor', cursor);
      const response = await fetch(`/api/explore?${params}`, { headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(String(response.status));
      const more = (await response.json()) as ExploreResult & { favoriteIds?: string[] };
      setFavorites((before) => [...before, ...(more.favoriteIds ?? [])]);
      return { items: more.items, next: more.nextCursor };
    },
    (ree) => ree.id,
  );

  const marked = (id: string) => (on: boolean) => setFavorites((before) => (on ? [...before, id] : before.filter((other) => other !== id)));

  /* The first batch's saved marks follow the server (saving refreshes the page); the later ones stay as they were loaded. */
  const firstIds = useRef(new Set(result.items.map((ree) => ree.id)));
  useEffect(() => {
    if (favoriteIds) setFavorites((before) => [...favoriteIds, ...before.filter((id) => !firstIds.current.has(id))]);
  }, [favoriteIds]);

  /* Back from a Ree's page: the cards that were loaded, where they were; with none kept, the start of the list. */
  const top = useRef<HTMLDivElement>(null);
  const toTop = useCallback(() => {
    const head = document.querySelector('.xpl-head')?.getBoundingClientRect().height ?? 0;
    if (top.current) window.scrollTo({ top: Math.max(0, window.scrollY + top.current.getBoundingClientRect().top - head - 12), behavior: 'instant' });
  }, []);
  useEffect(() => {
    if (!takePublicReturn(current)) return;
    const back = kept;
    if (!back || back.path !== current) {
      requestAnimationFrame(toTop);
      return;
    }
    /* The first batch is as the server has it now: one of them may have been saved on that page. */
    if (back.items.length > result.items.length) {
      setPage({ items: [...result.items, ...back.items.filter((ree) => !firstIds.current.has(ree.id))], next: back.next });
      setFavorites([...(favoriteIds ?? []), ...back.favorites.filter((id) => !firstIds.current.has(id))]);
    }
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({ top: back.scrollY, behavior: 'instant' })));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);
  /* Every way into a Ree's page from here keeps the list, and tells that page to come back to it. */
  const keep = (event: MouseEvent) => {
    const slug = (event.target as Element).closest?.('a[href]')?.getAttribute('href')?.match(/\/r\/([^/?#]+)/)?.[1];
    if (!slug) return;
    kept = { path: current, scrollY: window.scrollY, items: list.items, next: list.next, favorites };
    rememberExploreReturn(slug, current);
  };

  const saved = new Set(favorites);
  const pages = searched ? 1 : explorePageCount(result.total);
  return (
    <div ref={top} className="xpl-list" onClickCapture={keep}>
      <div id="explore-results" className={searched ? 'xpl-matches' : 'rcard-grid'} role="group" aria-label={e.list} aria-busy={foot.loading || undefined}>
        {list.items.map((ree, index) =>
          searched ? (
            <MatchCard key={ree.id} ree={ree} best={index === 0} returnTo={current} favorite={favoriteIds && saved.has(ree.id)} onFavorite={marked(ree.id)} viewerId={viewerId} />
          ) : (
            <ReeCard key={ree.id} ree={ree} returnTo={current} favorite={favoriteIds && saved.has(ree.id)} onFavorite={marked(ree.id)} viewerId={viewerId} pinned={ree.pinned && query.sort === 'active'} now={now} />
          ),
        )}
      </div>
      <ListFoot
        {...foot}
        labels={{ more: e.loadMore, loading: e.loading, failed: e.loadFailed, end: searched ? null : fill(e.end, { n: formatNumber(result.total, locale) }) }}
      />
      {/* For whoever does not scroll (a crawler). Once the list has grown it is no longer this one page. */}
      {!foot.grew && (
        <Pagination
          page={page}
          pages={pages}
          hrefs={{ previous: page > 1 ? explorePagePath(query, page - 1) : null, next: page < pages ? explorePagePath(query, page + 1) : null }}
        />
      )}
    </div>
  );
}
