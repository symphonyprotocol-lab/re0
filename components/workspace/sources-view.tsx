import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { hrefFor } from '@/components/statistics/shared';
import { OwnerListPager } from '@/components/statistics/owner/filters';
import { DataTable } from '@/components/ui/kit/data-table';
import { FilterBar } from '@/components/ui/kit/filter-bar';
import { Badge, buttonClass, Field, Input, StateCard } from '@/components/ui/kit/parts';
import { StatTiles } from '@/components/ui/kit/stat-tiles';
import type { Messages } from '@/i18n';
import { formatNumber, formatTodayOrDate } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import { LIST_PAGE_SIZES } from '@/lib/constants';
import type { ListResult } from '@/lib/domain/list';
import { WORKSPACE_KINDS, WORKSPACE_SOURCE_STATES, type WorkspaceQuery, type WorkspaceSource } from '@/lib/services/statistics';
import type { WorkspaceRee } from './answers-view';
import { WorkspaceHead } from './head';
import './workspace-lists.css';

/** v47 `wsPage`'s sources table. */
const COLUMNS = 'minmax(0,1.8fr) minmax(0,1.2fr) .7fr .8fr 1.3fr';
const TONES = { ready: 'ok', processing: 'info', failed: 'err', paused: 'mute' } as const;

export interface WorkspaceSourcesData {
  query: WorkspaceQuery;
  rees: WorkspaceRee[];
  list: ListResult<WorkspaceSource> & { all: number };
}

/**
 * `/workspace/sources` (v47 `ws`: src, failed, src-none, src-empty): every
 * current source across my Rees, the trash left out -- the two figures, the
 * filters (applied with 应用筛选), the table and its pager.
 */
/** `now`: what 今天 is measured from (the request's time; a test's own). */
export function WorkspaceSourcesView({ t, locale, data, now = Date.now() }: { t: Messages; locale: Locale; data: WorkspaceSourcesData; now?: number }) {
  const w = t.statistics.workspace;
  const s = w.sources;
  const { query, rees, list } = data;
  const n = (value: number) => formatNumber(value, locale);
  const moderated = new Set(rees.filter((ree) => ree.moderated).map((ree) => ree.id));
  const size = query.size === LIST_PAGE_SIZES[0] ? null : query.size;
  const knowledge = (source: WorkspaceSource) => `/rees/${source.reeId}/knowledge`;
  const preview = (source: WorkspaceSource) => `${knowledge(source)}/${source.id}`;
  const manage = (source: WorkspaceSource) => `${knowledge(source)}${query.status !== 'all' ? `?status=${query.status}` : ''}`;

  const body = list.total ? (
    <DataTable
      className="wsl-t"
      label={s.title}
      columns={COLUMNS}
      head={[s.heads.source, s.heads.ree, s.heads.status, s.heads.updated, s.heads.actions]}
      rows={list.items.map((source) => ({
        key: source.id,
        cells: [
          {
            content: (
              <>
                <b>
                  <Link href={preview(source)}>{source.title}</Link>
                </b>
                <small>{s.kinds[source.kind as keyof typeof s.kinds] ?? source.kind}</small>
              </>
            ),
            wide: true,
            className: 'wsl-cell',
          },
          {
            content: (
              <>
                <Link href={knowledge(source)} className="wsl-link">
                  {source.reeName}
                </Link>
                {moderated.has(source.reeId) && (
                  <>
                    {' '}
                    <Badge tone="err">{w.takenDown}</Badge>
                  </>
                )}
              </>
            ),
            label: s.heads.ree,
          },
          { content: <Badge tone={TONES[source.state]}>{s.statuses[source.state]}</Badge>, label: s.heads.status },
          { content: formatTodayOrDate(source.updatedAt, now, locale), label: s.heads.updated },
          {
            content: (
              <span className="wsl-acts">
                <Link href={preview(source)} className="ui-page-step">
                  {s.preview}
                </Link>
                <Link href={manage(source)} className="ui-page-step">
                  {s.manage}
                </Link>
              </span>
            ),
            label: s.heads.actions,
          },
        ],
      }))}
    />
  ) : list.all ? (
    <StateCard icon="search" title={s.empty} body={s.emptyBody} />
  ) : (
    <StateCard
      icon="book"
      title={s.none}
      body={s.noneBody}
      actions={
        <Link href="/rees" className={buttonClass('primary', { small: true })}>
          {t.rees.title}
        </Link>
      }
    />
  );

  const select = (id: string, name: string, label: string, value: string, options: readonly (readonly [string, string])[]) => (
    <Field id={id} label={label}>
      <select id={id} name={name} className="ui-input" defaultValue={value}>
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <div className="wsl">
      <WorkspaceHead t={t} title={s.title} lede={s.lede} />
      <div className="wsl-body">
        <StatTiles
          label={s.title}
          className="wsl-tot"
          items={[
            { value: n(list.all), label: s.all },
            { value: n(list.total), label: s.matching },
          ]}
        />
        <FilterBar
          action="/workspace/sources"
          label={s.title}
          keep={{ size }}
          reset={{ href: hrefFor('/workspace/sources', { size }), label: t.statistics.detail.reset }}
          apply={t.statistics.detail.apply}
        >
          <Field id="wsl-q" label={w.search}>
            <Input id="wsl-q" name="q" type="search" maxLength={200} placeholder={s.search} defaultValue={query.q} />
          </Field>
          {select('wsl-ree', 'ree', w.ree, query.ree, [['all', w.allRees], ...rees.map((ree) => [ree.id, ree.name] as const)])}
          {select('wsl-kind', 'kind', s.kind, query.kind, WORKSPACE_KINDS.map((kind) => [kind, s.kinds[kind]] as const))}
          {select('wsl-status', 'status', s.status, query.status, WORKSPACE_SOURCE_STATES.map((state) => [state, s.statuses[state]] as const))}
        </FilterBar>
        {body}
        <OwnerListPager page={list.page} size={query.size} total={list.total} sizeLabel={t.statistics.detail.size} />
      </div>
    </div>
  );
}
