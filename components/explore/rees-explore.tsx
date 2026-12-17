'use client';

import { useCallback, useEffect, useRef, useState, useTransition, type MouseEvent } from 'react';
import { REE_CATEGORIES, type ReeCategory } from '@/lib/constants';
import { explorePath, type ExploreQuery, type ExploreSort } from '@/lib/domain/explore';
import { AI_ANSWER_FEE, PRIVATE_POST_SUGGESTIONS } from '@/lib/domain/post';
import type { ExploreResult, ReeCard as Card } from '@/lib/services/explore';
import { afterRefusal, exploreSend, lookUpMatches, matchedFrom, quickAsker } from '@/components/ask/flow';
import { composeHref } from '@/components/ask/rules';
import { leaveForPost, sendName, sendNow, type SendNowParts } from '@/components/ask/send-now';
import { openingAsk } from '@/components/ask/compose-link';
import { useMore } from '@/components/content/use-more';
import { explorePageCount, explorePagePath } from '@/components/discover/explore-pages';
import { rememberExploreReturn, takePublicReturn } from '@/components/discover/public-visit';
import { ExploreReeCard, MatchCard } from '@/components/explore/cards';
import { ExploreBox, type BoxStatus } from '@/components/explore/explore-box';
import { ExploreHead } from '@/components/explore/explore-head';
import { SavedStrip, type ChipRee } from '@/components/explore/saved-strip';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { ArtEmpty, ChipBar, SortPill, TileGrid, TileSkeleton } from '@/components/ui/kit/discover';
import { buttonClass, Note, StateCard } from '@/components/ui/kit/parts';
import { Icon } from '@/components/ui/icons';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, plural } from '@/i18n/format';
import { localePath } from '@/i18n/paths';
import './explore.css';

/** What the list had when a card was opened, so coming back shows the same cards at the same place. It lasts as long as this tab's app. */
let kept: { path: string; scrollY: number; items: Card[]; next: string | null; favorites: string[] } | null = null;

/**
 * The category chips v47 draws. A Ree of another category is still listed
 * under 全部, and its category's page still works (a link, the sitemap):
 * there, its chip is shown too.
 */
const CHIPS: readonly ReeCategory[] = REE_CATEGORIES.filter((category) => category !== 'travel' && category !== 'literature');

/** The skeletons while another list loads. */
const LOADING_CARDS = 6;

export interface ReesExploreProps {
  query: ExploreQuery;
  result: ExploreResult;
  /** The numbered page (`?page=`) the server's batch is; the list goes on from it. */
  page: number;
  limited: boolean;
  favoriteIds?: string[];
  viewerId?: string;
  /** Every public Ree, for the tab and the empty search; null when it could not be counted. */
  total: number | null;
  /** The Rees the viewer saved, shown above the whole list. */
  saved: readonly ChipRee[];
  /** The page's heading, for screen readers and search engines; v47 draws none. */
  heading: string;
}

/** A search's question as its heading shows it: up to its first question mark. */
function shortQuestion(q: string, en: boolean): string {
  const first = q.split(/[？?]/)[0]?.trim();
  return first && first !== q.trim() ? `${first}${en ? '?' : '？'}` : q;
}

/**
 * Explore's Rees (v47). The search, the category and the order are the
 * address, so they can be shared, gone back to and crawled; the list loads
 * more as it scrolls, and each batch is also a numbered page (`?page=N`)
 * whose 加载更多 links to the next.
 */
export function ReesExplore(props: ReesExploreProps) {
  const { query, result, page, limited, viewerId, total, saved, heading } = props;
  const { t, locale } = useI18n();
  const x = t.explore;
  const n = (value: number) => formatNumber(value, locale);
  const router = useRouter();
  const signedIn = Boolean(viewerId);

  /* Another search, category or order is a new address. Meanwhile the old list stays, marked busy; the router drops an answer to one that was left. */
  const [pending, startList] = useTransition();
  const [pendingQ, setPendingQ] = useState('');
  const go = (changes: Partial<ExploreQuery>) => {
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
  const searched = result.mode === 'search' && !limited;
  const status: BoxStatus = !searched ? { kind: 'idle' } : result.items.length > 0 ? { kind: 'found', n: n(result.items.length), count: result.items.length } : { kind: 'none' };
  /* Signing in comes back to this list in this language. */
  const loginHref = `/login?returnTo=${encodeURIComponent(localePath(locale, current))}`;

  /* 发送 asks (`exploreSend`): in public, once, and the post opens. */
  const [asking, setAsking] = useState(false);
  const [ask] = useState(() => quickAsker({ fetch: (url, init) => fetch(url, init), mint: () => crypto.randomUUID() }));
  const [problem, setProblem] = useState<{ text: string; tone: 'err' | 'warn'; topUp: boolean } | null>(null);
  const shown = searched ? { q: query.q, found: result.items.length } : null;
  /* What is being sent, while it is: the box's text when it was pressed. */
  const sending = useRef('');
  const parts = useRef<SendNowParts>(null!);
  parts.current = {
    plan: (matched) => exploreSend({ q: sending.current, signedIn, shown, matched }),
    look: async () => matchedFrom(await lookUpMatches(sending.current, { fetch })),
    ask,
    busy: setAsking,
    clear: () => setProblem(null),
    refused: (_form, refusal) => setProblem(afterRefusal(t, locale, [], refusal ?? {}).problem),
    requote: () => undefined,
    asked: leaveForPost({ locale, push: (href) => router.push(href) }),
    /* No Ree for it, or it could not be known: the search, and nothing is charged. */
    follow: () => go({ q: sending.current.trim() }),
  };
  const [press] = useState(() => sendNow(() => parts.current));
  const send = (q: string) => {
    if (press.pressed) return;
    sending.current = q;
    void press.press();
  };
  /* While 发送 asks, no second post from the window. */
  const waitForSend = (event: MouseEvent<HTMLAnchorElement>) => {
    if (asking || press.pressed) return event.preventDefault();
    openingAsk(event);
  };

  const filters = searched || limited ? undefined : (
    <>
      <ChipBar label={x.categories}>
        {[null, ...CHIPS, ...(query.category && !CHIPS.includes(query.category) ? [query.category] : [])].map((category) => (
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
      </ChipBar>
      <SortPill
        label={x.sort}
        value={query.sort}
        options={(['active', 'answers', 'free'] as const).map((sort) => ({ key: sort, label: t.discover.explore.sorts[sort] }))}
        onChange={(sort) => go({ sort })}
      />
    </>
  );

  let body;
  if (limited) {
    body = (
      <StateCard
        icon="clock"
        error={false}
        title={x.limited}
        actions={
          /* The same address again: the search, if there is room for it now. */
          <button type="button" className={buttonClass('secondary')} aria-busy={pending || undefined} disabled={pending} onClick={() => startList(() => router.refresh())}>
            {x.retry}
          </button>
        }
      />
    );
  } else if (searched && result.items.length > 0) {
    const top = result.items.slice(0, PRIVATE_POST_SUGGESTIONS);
    const credits = top.reduce((sum, ree) => sum + ree.price, 0);
    const params = new URLSearchParams({ q: query.q });
    body = (
      <>
        <div className="xpl-shead">
          <b>{fill(plural(result.items.length, x.searchHeadCount), { q: shortQuestion(query.q, locale === 'en'), n: n(result.items.length) })}</b>
          <small>{x.searchNote}</small>
        </div>
        <div className="xpl-rt">
          <span className="xpl-rt-ic">
            <Icon name="users" className="" />
          </span>
          <div className="xpl-rt-t">
            <b>{fill(x.togetherTitle, { n: top.length })}</b>
            <small>{fill(x.togetherBody, { credits: n(credits) })}</small>
          </div>
          <span className="xpl-sp" />
          {signedIn ? (
            <>
              <Link href={composeHref('/explore', params, { compose: 'private', rees: top.map((ree) => ree.id).join(','), ask: query.q })} scroll={false} className={buttonClass('primary', { small: true })} aria-disabled={asking || undefined} onClick={waitForSend}>
                <Icon name="chat" className="" />
                {fill(x.together, { n: top.length })}
              </Link>
              <Link href={composeHref('/explore', params, { compose: 'public', ask: query.q })} scroll={false} className={buttonClass('secondary', { small: true })} aria-disabled={asking || undefined} onClick={waitForSend}>
                <Icon name="globe" className="" />
                {x.searchPublic}
              </Link>
            </>
          ) : (
            <Link rel="nofollow" href={loginHref} className={buttonClass('primary', { small: true })}>
              <Icon name="door" className="" />
              {fill(x.togetherLogin, { n: top.length })}
            </Link>
          )}
        </div>
        <div className="xpl-results" data-busy={pending || undefined} aria-busy={pending}>
          <Results key={list} {...props} current={current} />
        </div>
      </>
    );
  } else if (searched) {
    const params = new URLSearchParams({ q: query.q });
    body = (
      <>
        <ArtEmpty
          question={query.q}
          title={x.emptyTitle}
          body={fill(x.emptyBody, { n: total === null ? '' : n(total), q: query.q })}
          actions={
            <button type="button" className={buttonClass('secondary', { small: true })} onClick={() => go({ q: '', category: null, sort: 'active' })}>
              <Icon name="undo" className="" />
              {x.reset}
            </button>
          }
        />
        <div className="xpl-two">
          <Link href={signedIn ? '/rees/new' : `/login?returnTo=${encodeURIComponent('/rees/new')}`} rel={signedIn ? undefined : 'nofollow'} className="xpl-opt">
            <b>
              <Icon name="plus" className="" />
              {x.buildTitle}
            </b>
            <span>{x.buildBody}</span>
            <span className="xpl-go-l">
              {signedIn ? x.buildGo : x.login}
              <Icon name="arrow" className="" />
            </span>
          </Link>
          <Link
            href={signedIn ? composeHref('/explore', params, { compose: 'public', ask: query.q }) : loginHref}
            rel={signedIn ? undefined : 'nofollow'}
            scroll={signedIn ? false : undefined}
            className="xpl-opt"
            onClick={signedIn ? openingAsk : undefined}
          >
            <b>
              <Icon name="globe" className="" />
              {x.postTitle}
            </b>
            <span>{fill(x.postBody, { fee: AI_ANSWER_FEE })}</span>
            <span className="xpl-go-l">
              {signedIn ? x.postGo : x.login}
              <Icon name="arrow" className="" />
            </span>
          </Link>
        </div>
      </>
    );
  } else if (pending && !searching) {
    body = (
      <TileGrid busy label={x.loading}>
        {Array.from({ length: LOADING_CARDS }, (_, index) => (
          <TileSkeleton key={index} />
        ))}
      </TileGrid>
    );
  } else {
    const category = query.category ? t.common.categories[query.category] : null;
    body = (
      <>
        <p className="xpl-lnote">{category ? fill(plural(result.total, x.categoryNote), { category, n: n(result.total) }) : fill(plural(result.total, x.browseNote), { n: n(result.total) })}</p>
        {!query.category && page === 1 && saved.length > 0 && <SavedStrip rees={saved} />}
        {result.items.length > 0 ? (
          <div className="xpl-results" data-busy={pending || undefined} aria-busy={pending}>
            <Results key={list} {...props} current={current} />
          </div>
        ) : (
          <StateCard
            title={t.discover.explore.emptyTitle}
            body={t.discover.explore.emptyBody}
            actions={
              <button type="button" className={buttonClass('secondary')} onClick={() => go({ q: '', category: null, sort: 'active' })}>
                <Icon name="undo" className="" />
                {x.reset}
              </button>
            }
          />
        )}
      </>
    );
  }

  return (
    <>
      <h1 className="sr-only">{heading}</h1>
      <ExploreHead current="rees" total={total} box={
          <ExploreBox
            value={query.q}
            busy={searching || asking}
            locked={asking}
            status={status}
            onSearch={send}
            sendLabel={signedIn ? (q) => sendName(t, exploreSend({ q, signedIn, shown })) : undefined}
            problem={
              problem && (
                <Note tone={problem.tone} role="alert">
                  {problem.text} {problem.topUp && <Link href="/settings?tab=balance">{t.posts.composer.topUpGo}</Link>}
                </Note>
              )
            }
          />
        } filters={filters} />
      {body}
    </>
  );
}

/** One list. A new one is a new component, so nothing of the last one's loading is left in it. */
function Results({ query, result, page, limited, favoriteIds, viewerId, current }: ReesExploreProps & { current: string }) {
  const { t, locale } = useI18n();
  const x = t.explore;
  const n = (value: number) => formatNumber(value, locale);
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
    const head = document.querySelector('.xpl-stick')?.getBoundingClientRect().height ?? 0;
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
  /* Once the list has grown it is no longer this one page. */
  const next = !foot.grew && page < pages ? explorePagePath(query, page + 1) : null;
  return (
    <div ref={top} className="xpl-list" onClickCapture={keep}>
      {searched ? (
        <div id="explore-results" className="xpl-mlist" role="group" aria-label={t.discover.explore.list} aria-busy={foot.loading || undefined}>
          {list.items.map((ree, index) => (
            <MatchCard key={ree.id} ree={ree} best={index === 0} returnTo={localePath(locale, current)} favorite={favoriteIds && saved.has(ree.id)} onFavorite={marked(ree.id)} viewerId={viewerId} />
          ))}
        </div>
      ) : (
        <TileGrid id="explore-results" label={t.discover.explore.list} busy={foot.loading}>
          {list.items.map((ree) => (
            <ExploreReeCard key={ree.id} ree={ree} returnTo={localePath(locale, current)} favorite={favoriteIds && saved.has(ree.id)} onFavorite={marked(ree.id)} viewerId={viewerId} />
          ))}
        </TileGrid>
      )}
      {!searched && (
        <div ref={foot.sentinel} className="xpl-lend">
          {!foot.more ? (
            <p>{fill(plural(result.total, x.end), { n: n(result.total) })}</p>
          ) : foot.failed ? (
            <>
              <p role="alert">{x.loadFailed}</p>
              <button type="button" className={buttonClass('secondary', { small: true })} onClick={foot.onMore}>
                {x.retry}
              </button>
            </>
          ) : (
            <>
              <TileGrid>
                <TileSkeleton />
                <TileSkeleton />
                <TileSkeleton />
              </TileGrid>
              <p role="status">{foot.loading ? x.loadingMore : fill(x.shown, { n: n(list.items.length) })}</p>
              {next ? (
                /* Still this one page: 加载更多 is also the link to the next, for whoever does not run the script (a crawler). */
                <Link
                  rel="next"
                  href={next}
                  scroll={false}
                  className={buttonClass('secondary', { small: true })}
                  aria-disabled={foot.loading || undefined}
                  onClick={(event) => {
                    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    if (!foot.loading) foot.onMore();
                  }}
                >
                  {x.loadMore}
                </Link>
              ) : (
                <button type="button" className={buttonClass('secondary', { small: true })} disabled={foot.loading} onClick={foot.onMore}>
                  {x.loadMore}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
