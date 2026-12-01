'use client';

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { PublishButton } from '@/components/my-rees/publish-button';
import { ReesTabs } from '@/components/my-rees/rees-page-head';
import { ReeStateBadge } from '@/components/my-rees/state-badge';
import { useStuck } from '@/components/my-rees/use-stuck';
import { DefaultCover } from '@/components/rees/default-cover';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Pagination } from '@/components/ui/kit/choices';
import { ConfirmDialog } from '@/components/ui/kit/dialog';
import { Menu } from '@/components/ui/kit/menu';
import { Button, buttonClass, Checkbox, Input, Note, ReeMarkAvatar, Select, StateCard } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { api } from '@/lib/client/upload';
import { REE_PAGE_SIZES } from '@/lib/constants';
import type { ListResult } from '@/lib/domain/list';
import { MY_REE_FILTERS, myReesHref, REE_SORT_PARAMS, reeReadiness, reeState, type MyReesQuery } from '@/lib/domain/my-rees';
import { REE_BATCH_MAX, visibilityPlan, type VisibilityPlan, type VisibilityRow } from '@/lib/domain/ree';
import type { MyReeFigures, ReeFigures } from '@/lib/services/my-rees';
import type { ReeListItem, ReeSelectionItem, ReeSort } from '@/lib/services/rees';

type SortKey = 'name' | 'sources' | 'answers';
type Selected = Map<string, { name: string; isPublic: boolean; moderated: boolean }>;
/** A Ree made while the page was being read has no figures yet. */
const NO_FIGURES: ReeFigures = { processing: 0, failed: 0, weekAnswers: 0, monthIncome: null };
const picked = (ree: ReeListItem) => ({ name: ree.name, isPublic: ree.isPublic, moderated: Boolean(ree.moderatedAt) });
const iconButton = 'ui-icon-btn is-flat';

/** A Ree's card: its state, sources, this week's answers, what people thought of them and what it earned this month. */
function ReeCard({ ree, figures }: { ree: ReeListItem; figures: ReeFigures }) {
  const { t, locale } = useI18n();
  const r = t.rees;
  const c = t.myRees.card;
  const n = (value: number) => formatNumber(value, locale);
  const state = reeState(ree);
  const base = `/rees/${ree.id}`;
  const readiness = reeReadiness({ sources: ree.sources, ready: ree.readySources, processing: figures.processing, failed: figures.failed });
  const waiting = readiness === 'failed' ? figures.failed : readiness === 'processing' ? figures.processing : ree.sources;
  const look = { empty: ['is-muted', 'file'], partial: ['is-muted', 'pause'], ready: ['is-ok', 'check'], processing: ['is-info', 'refresh'], failed: ['is-err', 'info'] } as const;
  return (
    <article className="ui-card is-link myr-card" aria-label={ree.name}>
      <Link href={`${base}/settings`} className="myr-cover" aria-label={fill(r.openLabel, { name: ree.name })}>
        {ree.coverBlob ? (
          // eslint-disable-next-line @next/next/no-img-element -- /media serves it at its own size
          <img src={`/media/${ree.coverBlob}`} alt="" loading="lazy" decoding="async" />
        ) : (
          <DefaultCover name={ree.name} color={ree.color} />
        )}
        <span className="myr-cover-badge">
          <ReeStateBadge state={state} t={t} />
        </span>
      </Link>
      <div className="myr-card-body">
        <div className="myr-card-id">
          <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} size={48} />
          <div>
            <h2 className="ui-h3">{ree.name}</h2>
            <p className="ui-small">{t.common.categories[ree.category as keyof typeof t.common.categories] ?? ree.category}</p>
          </div>
        </div>
        {ree.description && <p className="myr-clamp">{ree.description}</p>}
        {state === 'moderated' && (
          <p className="myr-ready is-err">
            <Icon name="shield" className="" />
            {c.moderated}
          </p>
        )}
        <Link href={`${base}/knowledge${readiness === 'failed' ? '?status=failed' : readiness === 'processing' ? '?status=processing' : ''}`} className={`myr-ready ${look[readiness][0]}`} aria-label={`${fill(r.rowLabels.knowledge, { name: ree.name })}: ${fill(c[readiness], { ready: n(ree.readySources), total: n(ree.sources), n: n(waiting) })}`}>
          <Icon name={look[readiness][1]} className="" />
          {fill(c[readiness], { ready: n(ree.readySources), total: n(ree.sources), n: n(waiting) })}
        </Link>
        <Link href={`${base}/statistics`} className="myr-figures" aria-label={fill(r.rowLabels.statistics, { name: ree.name })}>
          <Figure value={n(figures.weekAnswers)} label={c.week} />
          <Figure value={n(ree.answers)} label={c.total} />
          <Figure value={ree.positiveRate === null ? '—' : `${ree.positiveRate}%`} label={c.helpful} />
          {figures.monthIncome !== null && <Figure value={n(figures.monthIncome)} label={c.income} />}
        </Link>
        <div className="myr-card-foot">
          {state === 'unpublished' && <PublishButton ree={ree} look="dark" />}
          <Link href={`${base}/knowledge`} className={buttonClass('secondary', { small: true })}>
            {t.myRees.tabs.knowledge}
          </Link>
          {state !== 'unpublished' && (
            <Link href={`${base}/statistics`} className={buttonClass('secondary', { small: true })}>
              {t.myRees.tabs.stats}
            </Link>
          )}
          <span className="myr-grow" />
          <Link href={`${base}/settings`} className={iconButton} aria-label={fill(c.settingsOf, { name: ree.name })} title={fill(c.settingsOf, { name: ree.name })}>
            <Icon name="settings" className="" />
          </Link>
          <Menu label={fill(c.more, { name: ree.name })} trigger={<Icon name="dots" className="" />} triggerClassName={iconButton} className="myr-card-menu">
            <Link role="menuitem" className="ui-menu-item" href={`${base}/chat`}>
              <Icon name="chat" className="" />
              <span>{t.reeSetup.tabs.chat}</span>
            </Link>
            <Link role="menuitem" className="ui-menu-item" href={`${base}/preview`}>
              <Icon name="user" className="" />
              <span>{c.preview}</span>
            </Link>
            {state === 'published' && (
              <Link role="menuitem" className="ui-menu-item" href={`/r/${ree.slug}`}>
                <Icon name="globe" className="" />
                <span>{r.publicPage}</span>
              </Link>
            )}
            {state === 'unpublished' && (
              <Link role="menuitem" className="ui-menu-item" href={`${base}/statistics`}>
                <Icon name="chart" className="" />
                <span>{t.myRees.tabs.stats}</span>
              </Link>
            )}
          </Menu>
        </div>
      </div>
    </article>
  );
}

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <span>
      <b>{value}</b>
      <small>{label}</small>
    </span>
  );
}

/** The unfinished Ree (one per account). Discarding clears only the draft: no Ree exists yet. */
function DraftCard({ draft, onDiscard }: { draft: { name: string; step: number }; onDiscard: () => void }) {
  const { t } = useI18n();
  const d = t.myRees.draft;
  return (
    <section className="myr-draft" aria-labelledby="myr-draft-title">
      <div>
        <h2 id="myr-draft-title" className="ui-h3">
          {d.title}
        </h2>
        <p className="ui-small">{fill(draft.name ? d.named : d.body, { step: draft.step, name: draft.name })}</p>
      </div>
      <div className="myr-draft-actions">
        <Link href="/rees/new" className={buttonClass('dark', { small: true })}>
          {d.resume}
        </Link>
        <Button small look="white" onClick={onDiscard}>
          {d.discard}
        </Button>
      </div>
    </section>
  );
}

/**
 * `/rees`: the server filters, sorts and pages; this writes the choice into
 * the address, so refresh and back restore it. A filter, sort or page size
 * starts again at page 1, and an out-of-range page follows the server's.
 *
 * Only the list view can select. The selection survives paging, sorting and
 * the page size, and is cleared when the search, the filter or the view
 * changes, so nothing hidden is changed by mistake.
 */
export function MyRees({ result, totals, figures, query, draft }: {
  result: ListResult<ReeListItem>;
  totals: { rees: number; public: number; private: number; sources: number; readySources: number; answers: number };
  figures: MyReeFigures;
  query: MyReesQuery;
  draft: { name: string; step: number } | null;
}) {
  const { t, locale } = useI18n();
  const r = t.rees;
  const router = useNavigationRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [q, setQ] = useState(query.q);
  const [selected, setSelected] = useState<Selected>(() => new Map());
  const [review, setReview] = useState<{ isPublic: boolean; plan: VisibilityPlan } | null>(null);
  const [saving, setSaving] = useState(false);
  const [selectingAll, setSelectingAll] = useState(false);
  const [discarding, setDiscarding] = useState<'ask' | 'busy' | null>(null);
  const marker = useRef<HTMLDivElement>(null);
  const stuck = useStuck(marker);
  useEffect(() => setQ(query.q), [query.q]);
  const n = (value: number) => formatNumber(value, locale);
  const list = query.view === 'list';
  const hrefFor = (changes: Partial<MyReesQuery>) => myReesHref({ ...query, ...changes });
  const go = (changes: Partial<MyReesQuery>) => start(() => router.push(hrefFor(changes), { scroll: false }));

  const shownHref = hrefFor({ page: result.page });
  useEffect(() => {
    if (query.page !== result.page) router.replace(shownHref, { scroll: false });
  }, [query.page, result.page, shownHref, router]);

  const scope = JSON.stringify([query.view, query.q, query.visibility]);
  const lastScope = useRef(scope);
  useEffect(() => {
    if (lastScope.current === scope) return;
    lastScope.current = scope;
    setSelected(new Map());
  }, [scope]);

  /* ------------------------------------------------------------ selection */

  const rows: VisibilityRow[] = [...selected].map(([id, ree]) => ({ id, isPublic: ree.isPublic, moderated: ree.moderated }));
  const publicPlan = visibilityPlan(rows, selected.keys(), true);
  const privatePlan = visibilityPlan(rows, selected.keys(), false);
  const onPage = result.items.filter((ree) => selected.has(ree.id)).length;
  const allOnPage = result.items.length > 0 && onPage === result.items.length;

  const select = (rees: ReeListItem[], checked: boolean) =>
    setSelected((current) => {
      const next = new Map(current);
      for (const ree of rees) {
        if (checked) next.set(ree.id, picked(ree));
        else next.delete(ree.id);
      }
      return next;
    });

  async function selectAllResults() {
    setSelectingAll(true);
    const params = new URLSearchParams({ select: '1' });
    if (query.q) params.set('q', query.q);
    if (query.visibility !== 'all') params.set('status', query.visibility);
    const response = await api<{ items?: ReeSelectionItem[] }>(`/api/rees?${params}`);
    setSelectingAll(false);
    if (!response.ok || !response.data.items) return toast(t.common.errors.generic);
    if (response.data.items.length < result.total) toast(fill(r.selection.tooMany, { n: n(REE_BATCH_MAX) }));
    setSelected(new Map(response.data.items.map((ree) => [ree.id, { name: ree.name, isPublic: ree.isPublic, moderated: ree.moderated }])));
  }

  async function confirmBatch() {
    if (!review || saving) return;
    setSaving(true);
    const response = await api<VisibilityPlan>('/api/rees/batch', { method: 'POST', json: { ids: [...selected.keys()], isPublic: review.isPublic } });
    setSaving(false);
    setReview(null);
    if (!response.ok) return toast(r.batch.failed);
    const skipped = response.data.blocked.length;
    toast(fill(skipped ? r.batch.doneSkipped : r.batch.done, { n: n(response.data.changes.length), label: review.isPublic ? r.batch.labels.public : r.batch.labels.private, skipped: n(skipped) }));
    setSelected(new Map());
    start(() => router.refresh());
  }

  async function discardDraft() {
    setDiscarding('busy');
    const response = await api('/api/rees/draft', { method: 'DELETE' });
    setDiscarding(null);
    if (!response.ok) return toast(t.common.errors.generic);
    toast(t.myRees.draft.discarded);
    start(() => router.refresh());
  }

  /* ---------------------------------------------------------------- parts */

  const stats: [string, string, string][] = [
    [n(totals.public), t.myRees.figures.published, '/rees?visibility=published'],
    [n(figures.weekAnswers), fill(t.myRees.figures.week, { total: n(totals.answers) }), '/workspace/answers'],
    ...(figures.monthIncome === null ? [] : ([[n(figures.monthIncome), t.myRees.figures.income, '/settings?tab=balance']] as [string, string, string][])),
    [fill(t.myRees.figures.readyOf, { ready: n(totals.readySources), total: n(totals.sources) }), t.myRees.figures.sources, '/workspace/sources'],
  ];

  const heading = (key: SortKey, label: string) => {
    const by = REE_SORT_PARAMS[query.sort];
    const order = by.sort === key ? by.order : null;
    const next = order ? (order === 'asc' ? 'desc' : 'asc') : key === 'name' ? 'asc' : 'desc';
    const name = fill(next === 'asc' ? r.sortAsc : r.sortDesc, { field: r.sortBy[key] });
    return (
      <th scope="col" aria-sort={order === 'asc' ? 'ascending' : order === 'desc' ? 'descending' : 'none'}>
        <button type="button" className="myr-sort" aria-label={name} title={name} onClick={() => go({ sort: `${key}_${next}` as ReeSort, page: 1 })}>
          {label}
          <Icon name={order ? 'chevronDown' : 'sort'} className={order === 'asc' ? 'myr-up' : ''} />
        </button>
      </th>
    );
  };

  const selectionBar = (
    <div className="myr-selection">
      {/* The kit's Checkbox takes no ref, which its mixed state needs. */}
      <label className="ui-check">
        <input
          type="checkbox"
          aria-label={r.selection.pageAll}
          checked={allOnPage}
          disabled={!result.items.length}
          ref={(node) => {
            if (node) node.indeterminate = onPage > 0 && !allOnPage;
          }}
          onChange={(event) => select(result.items, event.target.checked)}
        />
        <span>{r.selection.page}</span>
      </label>
      <span role="status">
        {fill(r.selection.selected, { n: n(selected.size) })}
        {selected.size > onPage && <small> {fill(r.selection.otherPages, { n: n(selected.size - onPage) })}</small>}
      </span>
      {selected.size > 0 && (
        <button type="button" className="ui-link" onClick={() => setSelected(new Map())}>
          {r.selection.clear}
        </button>
      )}
      <span className="myr-grow" />
      {selected.size > 0 && selected.size < result.total && (
        <button type="button" className="ui-link" disabled={selectingAll} onClick={() => void selectAllResults()}>
          {fill(r.selection.all, { n: n(result.total) })}
        </button>
      )}
      <Button small icon="globe" disabled={!publicPlan.changes.length} onClick={() => setReview({ isPublic: true, plan: publicPlan })}>
        {r.selection.makePublic}
      </Button>
      <Button small icon="lock" disabled={!privatePlan.changes.length} onClick={() => setReview({ isPublic: false, plan: privatePlan })}>
        {r.selection.makePrivate}
      </Button>
    </div>
  );

  const table = (
    <div className="ui-card myr-table-card">
      <table className="myr-table">
        <caption className="ui-sr">{r.caption}</caption>
        <thead>
          <tr>
            <th scope="col">
              <span className="ui-sr">{r.selection.page}</span>
            </th>
            {heading('name', r.columns.name)}
            <th scope="col">{r.columns.visibility}</th>
            {heading('sources', r.columns.sources)}
            {heading('answers', r.columns.answers)}
            <th scope="col">{r.columns.actions}</th>
          </tr>
        </thead>
        <tbody>
          {result.items.map((ree) => (
            <tr key={ree.id} className={selected.has(ree.id) ? 'is-selected' : undefined}>
              <td className="myr-cell-check">
                <Checkbox aria-label={fill(r.selection.row, { name: ree.name })} checked={selected.has(ree.id)} onChange={(event) => select([ree], event.target.checked)}>
                  {null}
                </Checkbox>
              </td>
              <td className="myr-cell-name">
                <Link href={`/rees/${ree.id}/settings`} className="myr-row-link" aria-label={fill(r.openLabel, { name: ree.name })}>
                  <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} />
                  <span>
                    <b>{ree.name}</b>
                    {ree.description && <small title={ree.description}>{ree.description}</small>}
                  </span>
                </Link>
              </td>
              <td data-label={r.columns.visibility}>
                <ReeStateBadge state={reeState(ree)} t={t} />
              </td>
              <td data-label={r.columns.sources}>
                <Link href={`/rees/${ree.id}/knowledge`} className="ui-link" aria-label={fill(r.rowLabels.knowledge, { name: ree.name })}>
                  {n(ree.sources)}
                </Link>
                <small>{fill(r.readyCount, { ready: n(ree.readySources) })}</small>
              </td>
              <td data-label={r.columns.answers}>
                <Link href={`/rees/${ree.id}/statistics`} className="ui-link" aria-label={fill(r.rowLabels.statistics, { name: ree.name })}>
                  {n(ree.answers)}
                </Link>
              </td>
              <td className="myr-cell-actions">
                <PublishButton ree={ree} />
                <Link href={`/rees/${ree.id}/knowledge`} className={buttonClass('secondary', { small: true })} aria-label={fill(r.rowLabels.knowledge, { name: ree.name })}>
                  {t.myRees.tabs.knowledge}
                </Link>
                <Link href={`/rees/${ree.id}/settings`} className={iconButton} aria-label={fill(r.rowLabels.settings, { name: ree.name })} title={fill(r.rowLabels.settings, { name: ree.name })}>
                  <Icon name="settings" className="" />
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  let shown: ReactNode;
  if (!result.items.length) {
    shown = (
      <StateCard
        icon={totals.rees ? 'search' : 'upload'}
        title={totals.rees ? r.emptyTitle : r.firstTitle}
        body={totals.rees ? r.emptyBody : r.firstBody}
        actions={
          totals.rees ? (
            <Link href={hrefFor({ q: '', visibility: 'all', page: 1 })} scroll={false} className={buttonClass('secondary')}>
              {r.clearFilters}
            </Link>
          ) : (
            /* 新建 Ree above is the page's one primary button. */
            <Link href="/rees/new" className={buttonClass('dark')}>
              {r.firstCreate}
            </Link>
          )
        }
      />
    );
  } else if (list) {
    shown = table;
  } else {
    shown = (
      <div className="myr-grid">
        {result.items.map((ree) => (
          <ReeCard key={ree.id} ree={ree} figures={figures.rees[ree.id] ?? NO_FIGURES} />
        ))}
      </div>
    );
  }

  const pages = Math.max(1, Math.ceil(result.total / result.size));
  const unfiltered = !query.q && query.visibility === 'all';

  return (
    <>
      {totals.rees > 0 && (
        <nav className={`myr-stats is-${stats.length}`} aria-label={t.myRees.figures.label}>
          {stats.map(([value, label, href]) => (
            <Link key={href} href={href} className="myr-stat">
              <b>{value}</b>
              <span>{label}</span>
            </Link>
          ))}
        </nav>
      )}

      <div ref={marker} aria-hidden="true" />
      <section className={`ui-sticky myr-bar${stuck && totals.rees ? ' is-stuck' : ''}`} aria-label={r.toolbar}>
        <div className="myr-bar-tabs">
          <ReesTabs t={t} created={totals.rees} current="created" />
        </div>
        {totals.rees > 0 && (
          <div className="myr-tools">
            <div className="myr-chips" role="group" aria-label={r.filters.label}>
              {MY_REE_FILTERS.map((value) => (
                <button key={value} type="button" className="ui-chip" aria-pressed={query.visibility === value} onClick={() => go({ visibility: value, page: 1 })}>
                  {r.filters[value]}
                </button>
              ))}
            </div>
            <form
              className="myr-search"
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                go({ q: q.trim(), page: 1 });
              }}
            >
              <Icon name="search" className="" />
              <Input round type="search" name="q" value={q} maxLength={200} aria-label={r.searchLabel} placeholder={r.search} enterKeyHint="search" onChange={(event) => setQ(event.target.value)} />
              <button type="submit" className={iconButton} aria-label={r.searchSubmit} title={r.searchSubmit}>
                <Icon name="arrow" className="" />
              </button>
            </form>
            <Select className="myr-hide-stuck" aria-label={r.sortAria} label={r.sortLabel} value={query.sort} onChange={(event) => go({ sort: event.target.value as ReeSort, page: 1 })}>
              {(Object.keys(REE_SORT_PARAMS) as ReeSort[]).map((value) => (
                <option key={value} value={value}>
                  {r.sorts[value]}
                </option>
              ))}
            </Select>
            <div className="myr-views myr-hide-stuck" role="group" aria-label={r.views.label}>
              {(['cards', 'list'] as const).map((view) => {
                const label = view === 'cards' ? r.views.cardsLabel : r.views.listLabel;
                return (
                  <button key={view} type="button" aria-pressed={query.view === view} aria-label={label} title={label} onClick={() => go({ view })}>
                    <Icon name={view === 'cards' ? 'grid' : 'list'} className="" />
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {list && totals.rees > 0 && (
        <>
          {selectionBar}
          {publicPlan.blocked.length > 0 && <Note tone="warn">{fill(r.selection.blockedNote, { n: n(publicPlan.blocked.length) })}</Note>}
        </>
      )}

      <div className="myr-results" aria-busy={pending || undefined}>
        {shown}
      </div>

      {/* Last, as v45 has it: on the last page of the unfiltered list. */}
      {draft && unfiltered && result.page === pages && <DraftCard draft={draft} onDiscard={() => setDiscarding('ask')} />}

      {totals.rees > 0 && (
        <div className="myr-foot">
          <p className="ui-small">
            {fill(r.total, { total: n(result.total) })}
            {result.total > 0 && fill(r.range, { from: n((result.page - 1) * result.size + 1), to: n(Math.min(result.page * result.size, result.total)) })}
            {query.q && ` · ${fill(r.searchEcho, { q: query.q })}`}
          </p>
          <Pagination page={result.page} pages={pages} hrefs={{ previous: result.page > 1 ? hrefFor({ page: result.page - 1 }) : null, next: result.page < pages ? hrefFor({ page: result.page + 1 }) : null }} />
          {pages > 1 && (
            <form
              className="myr-jump"
              onSubmit={(event) => {
                event.preventDefault();
                const page = Math.floor(Number(new FormData(event.currentTarget).get('page'))) || 1;
                go({ page: Math.min(pages, Math.max(1, page)) });
              }}
            >
              <label htmlFor="myr-jump">{r.pager.jump}</label>
              <Input key={result.page} id="myr-jump" name="page" type="number" min={1} max={pages} defaultValue={result.page} aria-label={r.pager.jumpLabel} required />
              <Button small type="submit">
                {r.pager.go}
              </Button>
            </form>
          )}
          <Select label={t.common.pager.perPage} aria-label={r.perPageLabel} value={query.size} onChange={(event) => go({ size: Number(event.target.value), page: 1 })}>
            {REE_PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </Select>
        </div>
      )}

      <ConfirmDialog
        open={review !== null}
        icon={review?.isPublic ? 'globe' : 'lock'}
        title={review ? fill(review.isPublic ? r.batch.titlePublic : r.batch.titlePrivate, { n: n(review.plan.changes.length) }) : ''}
        body={
          review && (
            <div className="myr-review">
              <p>{fill(r.batch.summary, { selected: n(selected.size), n: n(review.plan.changes.length) })}</p>
              <ul>
                {review.plan.changes.slice(0, 5).map((id) => (
                  <li key={id}>{selected.get(id)?.name}</li>
                ))}
              </ul>
              {review.plan.changes.length > 5 && <p>{fill(r.batch.more, { n: n(review.plan.changes.length - 5) })}</p>}
              {review.plan.unchanged.length > 0 && <p>{fill(r.batch.unchanged, { n: n(review.plan.unchanged.length) })}</p>}
              {review.plan.blocked.length > 0 && <p>{fill(r.batch.blocked, { n: n(review.plan.blocked.length) })}</p>}
              <Note>{review.isPublic ? r.batch.publicNote : r.batch.privateNote}</Note>
            </div>
          )
        }
        confirmLabel={review?.isPublic ? r.batch.confirmPublic : r.batch.confirmPrivate}
        busy={saving}
        onClose={() => !saving && setReview(null)}
        onConfirm={() => void confirmBatch()}
      />
      <ConfirmDialog
        open={discarding !== null}
        icon="trash"
        danger
        title={t.reeSetup.wizard.restartTitle}
        body={<p>{t.reeSetup.wizard.restartBody}</p>}
        confirmLabel={t.myRees.draft.discard}
        busy={discarding === 'busy'}
        onClose={() => discarding !== 'busy' && setDiscarding(null)}
        onConfirm={() => void discardDraft()}
      />
    </>
  );
}
