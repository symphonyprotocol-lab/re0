'use client';

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import type { McpConnect } from '@/components/my-rees/mcp-dialog';
import { McpButton } from '@/components/my-rees/mcp-dialog';
import { DraftCard, McpCard, OwnerReeCard } from '@/components/my-rees/owner-card';
import { ReesTabs } from '@/components/my-rees/rees-page-head';
import { ReeStateBadge } from '@/components/my-rees/state-badge';
import { useStuck } from '@/components/my-rees/use-stuck';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { DataTable } from '@/components/ui/kit/data-table';
import { ConfirmDialog } from '@/components/ui/kit/dialog';
import { ListPager } from '@/components/ui/kit/list-pager';
import { Button, buttonClass, Note, ReeMarkAvatar, Select, StateCard } from '@/components/ui/kit/parts';
import { StatTiles } from '@/components/ui/kit/stat-tiles';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { api } from '@/lib/client/upload';
import { REE_PAGE_SIZES } from '@/lib/constants';
import type { ListResult } from '@/lib/domain/list';
import { MY_REE_FILTERS, myReesHref, REE_SORT_PARAMS, reeState, type MyReesQuery } from '@/lib/domain/my-rees';
import { REE_BATCH_MAX, visibilityPlan, type VisibilityPlan, type VisibilityRow } from '@/lib/domain/ree';
import type { MyReeFigures, ReeFigures } from '@/lib/services/my-rees';
import type { ReeListItem, ReeSelectionItem, ReeSort } from '@/lib/services/rees';

type SortKey = 'name' | 'sources' | 'answers';
type Selected = Map<string, { name: string; isPublic: boolean; moderated: boolean }>;
/** A Ree made while the page was being read has no figures yet. */
const NO_FIGURES: ReeFigures = { processing: 0, failed: 0, weekAnswers: 0, monthIncome: null };
const picked = (ree: ReeListItem) => ({ name: ree.name, isPublic: ree.isPublic, moderated: Boolean(ree.moderatedAt) });

/** No Rees at all: what a Ree is, and the two ways to make one (mock-up `.mr .empty` + `.two`). TODO: Explore's ArtEmpty for the top part. */
function FirstRee({ connect }: { connect: McpConnect | null }) {
  const { t } = useI18n();
  const e = t.myRees.empty;
  return (
    <>
      <section className="myr-empty">
        <span className="myr-empty-art" aria-hidden="true">
          <Icon name="upload" className="" />
        </span>
        <h2>{e.title}</h2>
        <p>{e.body}</p>
      </section>
      <div className="myr-two">
        <Link href="/rees/new" className="myr-opt">
          <b>
            <Icon name="plus" className="" />
            {e.create.title}
          </b>
          <span>{e.create.body}</span>
          <span className="myr-go">
            {e.create.go}
            <Icon name="arrow" className="" />
          </span>
        </Link>
        <McpButton connect={connect} className="myr-opt">
          <b>
            <Icon name="terminal" className="" />
            {e.mcp.title}
          </b>
          <span>{e.mcp.body}</span>
          <span className="myr-go">
            {e.mcp.go}
            <Icon name="arrow" className="" />
          </span>
        </McpButton>
      </div>
    </>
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
export function MyRees({ result, totals, figures, query, draft, favorites, connect }: {
  result: ListResult<ReeListItem>;
  totals: { rees: number; public: number; private: number; sources: number; readySources: number; answers: number };
  figures: MyReeFigures;
  query: MyReesQuery;
  draft: { name: string; step: number } | null;
  favorites: number;
  connect: McpConnect | null;
}) {
  const { t, locale } = useI18n();
  const r = t.rees;
  const my = t.myRees;
  const router = useNavigationRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [q, setQ] = useState(query.q);
  const [selected, setSelected] = useState<Selected>(() => new Map());
  const [capped, setCapped] = useState(false);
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
    setCapped(false);
  }, [scope]);

  /* ------------------------------------------------------------ selection */

  const rows: VisibilityRow[] = [...selected].map(([id, ree]) => ({ id, isPublic: ree.isPublic, moderated: ree.moderated }));
  const publicPlan = visibilityPlan(rows, selected.keys(), true);
  const privatePlan = visibilityPlan(rows, selected.keys(), false);
  const onPage = result.items.filter((ree) => selected.has(ree.id)).length;
  const allOnPage = result.items.length > 0 && onPage === result.items.length;

  const select = (rees: ReeListItem[], checked: boolean) => {
    setCapped(false);
    setSelected((current) => {
      const next = new Map(current);
      for (const ree of rees) {
        if (checked) next.set(ree.id, picked(ree));
        else next.delete(ree.id);
      }
      return next;
    });
  };

  async function selectAllResults() {
    setSelectingAll(true);
    const params = new URLSearchParams({ select: '1' });
    if (query.q) params.set('q', query.q);
    if (query.visibility !== 'all') params.set('status', query.visibility);
    const response = await api<{ items?: ReeSelectionItem[] }>(`/api/rees?${params}`);
    setSelectingAll(false);
    if (!response.ok || !response.data.items) return toast(t.common.errors.generic);
    setCapped(response.data.items.length < result.total);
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
    setCapped(false);
    start(() => router.refresh());
  }

  async function discardDraft() {
    setDiscarding('busy');
    const response = await api('/api/rees/draft', { method: 'DELETE' });
    setDiscarding(null);
    if (!response.ok) return toast(t.common.errors.generic);
    toast(my.draft.discarded);
    start(() => router.refresh());
  }

  /* ---------------------------------------------------------------- parts */

  /* Only figures with a source; an official owner's income is only in the console. */
  const stats = [
    { value: n(totals.public), label: my.figures.published, href: '/rees?visibility=published' },
    { value: n(figures.weekAnswers), label: my.figures.week, href: '/workspace/answers' },
    ...(figures.monthIncome === null ? [] : [{ value: n(figures.monthIncome), label: my.figures.income, href: '/settings?tab=balance' }]),
    { value: fill(my.figures.readyOf, { ready: n(totals.readySources), total: n(totals.sources) }), label: my.figures.sources, href: '/workspace/sources' },
  ];

  const heading = (key: SortKey, label: string) => {
    const by = REE_SORT_PARAMS[query.sort];
    const order = by.sort === key ? by.order : null;
    const next = order ? (order === 'asc' ? 'desc' : 'asc') : key === 'name' ? 'asc' : 'desc';
    const name = fill(next === 'asc' ? r.sortAsc : r.sortDesc, { field: r.sortBy[key] });
    return {
      sort: order === 'asc' ? ('ascending' as const) : order === 'desc' ? ('descending' as const) : ('none' as const),
      content: (
        <button type="button" aria-label={name} title={name} onClick={() => go({ sort: `${key}_${next}` as ReeSort, page: 1 })}>
          {label}
          {order && <Icon name="chevronDown" className={order === 'asc' ? 'myr-up' : ''} />}
        </button>
      ),
    };
  };

  const selectionBar = (
    <div className="myr-selection">
      {/* Its mixed state needs a ref, which the kit's Checkbox does not take. */}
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
        <button
          type="button"
          className="ui-link"
          onClick={() => {
            setSelected(new Map());
            setCapped(false);
          }}
        >
          {r.selection.clear}
        </button>
      )}
      <span className="myr-grow" />
      {selected.size > 0 && selected.size < result.total && !capped && (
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
    <DataTable
      label={r.caption}
      className="myr-table"
      columns="30px minmax(0, 2.2fr) minmax(0, 1fr) minmax(0, 0.9fr) minmax(0, 0.8fr) minmax(0, 1.2fr)"
      head={[<span key="check" className="ui-sr">{r.selection.page}</span>, heading('name', r.columns.name), r.columns.visibility, heading('sources', r.columns.sources), heading('answers', r.columns.answers), r.columns.actions]}
      rows={result.items.map((ree) => ({
        key: ree.id,
        selected: selected.has(ree.id),
        cells: [
          <input key="check" type="checkbox" aria-label={fill(r.selection.row, { name: ree.name })} checked={selected.has(ree.id)} onChange={(event) => select([ree], event.target.checked)} />,
          {
            className: 'myr-cell-name',
            wide: true,
            content: (
              <Link href={`/rees/${ree.id}/settings`} className="myr-row-link" aria-label={fill(r.openLabel, { name: ree.name })}>
                <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} />
                <span>
                  <b>{ree.name}</b>
                  <small>{t.common.categories[ree.category as keyof typeof t.common.categories] ?? ree.category}</small>
                </span>
              </Link>
            ),
          },
          { label: r.columns.visibility, content: <ReeStateBadge state={reeState(ree)} t={t} /> },
          {
            label: r.columns.sources,
            content: (
              <>
                <Link href={`/rees/${ree.id}/knowledge`} className="ui-link" aria-label={fill(r.rowLabels.knowledge, { name: ree.name })}>
                  {n(ree.sources)}
                </Link>{' '}
                <small>{fill(r.readyCount, { ready: n(ree.readySources) })}</small>
              </>
            ),
          },
          {
            label: r.columns.answers,
            content: (
              <Link href={`/rees/${ree.id}/statistics`} className="ui-link" aria-label={fill(r.rowLabels.statistics, { name: ree.name })}>
                {n(ree.answers)}
              </Link>
            ),
          },
          {
            className: 'myr-cell-actions',
            wide: true,
            content: (
              <>
                <Link href={`/rees/${ree.id}/knowledge`} className={buttonClass('secondary', { small: true })} aria-label={fill(r.rowLabels.knowledge, { name: ree.name })}>
                  {my.card.knowledge}
                </Link>
                <Link href={`/rees/${ree.id}/settings`} className="ui-icon-btn is-flat" aria-label={fill(r.rowLabels.settings, { name: ree.name })} title={fill(r.rowLabels.settings, { name: ree.name })}>
                  <Icon name="pen" className="" />
                </Link>
              </>
            ),
          },
        ],
      }))}
    />
  );

  const pages = Math.max(1, Math.ceil(result.total / result.size));
  const unfiltered = !query.q && query.visibility === 'all';
  /* The unfinished Ree and the MCP card end the grid on its last unfiltered page, as the mock-up has them. */
  const extras = unfiltered && result.page === pages;

  let shown: ReactNode;
  if (!totals.rees) {
    shown = (
      <>
        {draft && (
          <div className="myr-grid">
            <DraftCard draft={draft} onDiscard={() => setDiscarding('ask')} />
          </div>
        )}
        <FirstRee connect={connect} />
      </>
    );
  } else if (!result.items.length) {
    shown = (
      <StateCard
        icon="search"
        title={r.emptyTitle}
        body={r.emptyBody}
        actions={
          <Link href={hrefFor({ q: '', visibility: 'all', page: 1 })} scroll={false} className={buttonClass('secondary')}>
            {r.clearFilters}
          </Link>
        }
      />
    );
  } else if (list) {
    shown = table;
  } else {
    shown = (
      <div className="myr-grid">
        {result.items.map((ree) => (
          <OwnerReeCard key={ree.id} ree={ree} figures={figures.rees[ree.id] ?? NO_FIGURES} />
        ))}
        {extras && draft && <DraftCard draft={draft} onDiscard={() => setDiscarding('ask')} />}
        {extras && <McpCard connect={connect} />}
      </div>
    );
  }

  return (
    <>
      {/* The marker is where the bar starts to stick: under the figures, inside their grid cell so it adds no gap. */}
      {totals.rees > 0 && (
        <div>
          <StatTiles label={my.figures.label} items={stats} />
          <div ref={marker} aria-hidden="true" />
        </div>
      )}
      <section className={`ui-sticky myr-bar${stuck && totals.rees ? ' is-stuck' : ''}`} aria-label={r.toolbar}>
        <div className="myr-bar-tabs">
          <ReesTabs t={t} created={totals.rees} favorites={favorites} current="created" />
        </div>
        {totals.rees > 0 && (
          <div className="myr-tools">
            {/* TODO: Explore's ChipBar and SortPill when they land. */}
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
              <input type="search" name="q" value={q} maxLength={200} aria-label={my.searchLabel} placeholder={my.search} enterKeyHint="search" onChange={(event) => setQ(event.target.value)} />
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

      {list && totals.rees > 0 && result.items.length > 0 && (
        <>
          {selectionBar}
          {publicPlan.blocked.length > 0 && <p className="myr-fine">{fill(r.selection.blockedNote, { n: n(publicPlan.blocked.length) })}</p>}
          {capped && (
            <Note tone="warn" role="status">
              {fill(r.selection.tooMany, { n: n(REE_BATCH_MAX) })}
            </Note>
          )}
        </>
      )}

      <div className="myr-results" aria-busy={pending || undefined}>
        {shown}
      </div>

      {totals.rees > 0 && (
        <ListPager
          page={result.page}
          size={result.size}
          total={result.total}
          sizes={REE_PAGE_SIZES}
          sizeLabel={r.perPageLabel}
          onPage={(page) => go({ page })}
          onSize={(size) => go({ size, page: 1 })}
        />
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
              {review.plan.unchanged.length > 0 && <p className="myr-fine">{fill(r.batch.unchanged, { n: n(review.plan.unchanged.length) })}</p>}
              {review.plan.blocked.length > 0 && <p className="myr-fine">{fill(r.batch.blocked, { n: n(review.plan.blocked.length) })}</p>}
              <Note icon={review.isPublic ? 'globe' : 'lock'}>{review.isPublic ? r.batch.publicNote : r.batch.privateNote}</Note>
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
        confirmLabel={my.draft.discard}
        busy={discarding === 'busy'}
        onClose={() => discarding !== 'busy' && setDiscarding(null)}
        onConfirm={() => void discardDraft()}
      />
    </>
  );
}
