import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { hrefFor } from '@/components/statistics/shared';
import { OwnerListPager } from '@/components/statistics/owner/filters';
import { OwnerPeriod } from '@/components/statistics/owner/period';
import { DataTable } from '@/components/ui/kit/data-table';
import { FilterBar } from '@/components/ui/kit/filter-bar';
import { Badge, buttonClass, Field, Input, Note, StateCard } from '@/components/ui/kit/parts';
import { StatTiles } from '@/components/ui/kit/stat-tiles';
import type { Messages } from '@/i18n';
import { fill, formatNumber } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import { LIST_PAGE_SIZES } from '@/lib/constants';
import { locatorLabel } from '@/lib/domain/answer';
import type { ListResult } from '@/lib/domain/list';
import { periodParams, reportingDate } from '@/lib/domain/statistics';
import type { AnswerRecord, AnswerSummaryRow, WorkspaceQuery } from '@/lib/services/statistics';
import { WorkspaceHead } from './head';
import './workspace-lists.css';

/** v47 `wsAnswers`: the summary's and the records' grid columns. */
const SUMMARY = 'minmax(0,1.6fr) .8fr .8fr 1.6fr';
const RECORDS = 'minmax(0,2fr) minmax(0,1.1fr) minmax(0,1fr) .7fr';

export interface WorkspaceRee {
  id: string;
  name: string;
  /** Taken down by an administrator: 已下架. */
  moderated: boolean;
}

export interface WorkspaceAnswersData {
  query: WorkspaceQuery;
  rees: WorkspaceRee[];
  totals: { answers: number; saved: number };
  summary: ListResult<AnswerSummaryRow> | null;
  records: ListResult<AnswerRecord> | null;
}

/**
 * `/workspace/answers` (v47 `ws`: ans, rec, day, week, month, custom, range,
 * ans-none, ans-empty): the period, the two figures and what they count, the
 * search and Ree, 按 Ree / 逐条, then the table and its pager. An invalid
 * custom range shows only the period (workspace-lists.css). What the
 * figures count is in lib/services/statistics.ts.
 */
export function WorkspaceAnswersView({ t, locale, data }: { t: Messages; locale: Locale; data: WorkspaceAnswersData }) {
  const w = t.statistics.workspace;
  const a = w.answers;
  const { query, rees, totals } = data;
  const n = (value: number) => formatNumber(value, locale);
  const all = query.period === 'all';
  const records = query.view === 'records';
  const moderated = new Set(rees.filter((ree) => ree.moderated).map((ree) => ree.id));
  const size = query.size === LIST_PAGE_SIZES[0] ? null : query.size;
  const href = (patch: Partial<{ ree: string; view: 'summary' | 'records'; q: string }>) => {
    const next = { ree: query.ree, view: query.view, q: query.q, ...patch };
    return hrefFor('/workspace/answers', {
      ...periodParams(query),
      ree: next.ree === 'all' ? null : next.ree,
      view: next.view === 'summary' ? null : next.view,
      q: next.q,
      size,
    });
  };
  const statistics = (id: string) => `/rees/${id}/statistics`;
  const takenDown = (id: string) =>
    moderated.has(id) ? (
      <>
        {' '}
        <Badge tone="err">{w.takenDown}</Badge>
      </>
    ) : null;
  const answersLabel = all ? a.answers : a.answersPeriod;
  const list = data.records ?? data.summary;
  const total = list?.total ?? 0;

  const table = records ? (
    <DataTable
      className="wsl-t"
      label={a.views.records}
      columns={RECORDS}
      head={[a.heads.qa, a.heads.answering, a.heads.source, a.heads.time]}
      rows={(data.records?.items ?? []).map((record) => ({
        key: record.id,
        cells: [
          {
            content: (
              <>
                <b>{record.question || t.statistics.detail.noQuestion}</b>
                <details>
                  <summary>{t.statistics.detail.readAnswer}</summary>
                  <p>{record.answer}</p>
                </details>
              </>
            ),
            wide: true,
            className: 'wsl-cell',
          },
          {
            content: (
              <Link href={statistics(record.reeId)} className="wsl-link">
                {record.reeName}
              </Link>
            ),
            label: a.heads.answering,
          },
          {
            content: record.citation ? [record.citation.title, locatorLabel(record.citation.locator, locale)].filter(Boolean).join(' · ') : t.statistics.detail.noSource,
            label: a.heads.source,
          },
          { content: reportingDate(new Date(record.createdAt)), label: a.heads.time },
        ],
      }))}
    />
  ) : (
    <DataTable
      className="wsl-t"
      label={a.views.summary}
      columns={SUMMARY}
      head={[a.heads.ree, answersLabel, a.heads.saved, a.heads.actions]}
      rows={(data.summary?.items ?? []).map((row) => ({
        key: row.reeId,
        cells: [
          {
            content: (
              <>
                <b>{row.name}</b>
                {takenDown(row.reeId)}
              </>
            ),
            wide: true,
            className: 'wsl-cell',
          },
          { content: n(row.answers), label: answersLabel },
          { content: n(row.saved), label: a.heads.saved },
          {
            content: (
              <span className="wsl-acts">
                {row.saved ? (
                  <Link href={href({ ree: row.reeId, view: 'records', q: '' })} className="ui-page-step">
                    {a.viewRecords}
                  </Link>
                ) : (
                  <span className="wsl-quiet">{a.noRecords}</span>
                )}
                <Link href={statistics(row.reeId)} className="ui-page-step">
                  {a.openRee}
                </Link>
              </span>
            ),
            label: a.heads.actions,
          },
        ],
      }))}
    />
  );

  const nothingYet = !totals.answers && all && query.ree === 'all' && !query.q;
  const body = total ? (
    table
  ) : nothingYet ? (
    <StateCard
      icon="msg"
      title={a.none}
      body={a.noneBody}
      actions={
        <Link href="/rees" className={buttonClass('primary', { small: true })}>
          {t.rees.title}
        </Link>
      }
    />
  ) : (
    <StateCard icon="search" title={a.empty} body={a.emptyBody} />
  );

  return (
    <div className="wsl">
      <WorkspaceHead t={t} title={a.title} lede={a.lede} />
      <OwnerPeriod filter={{ period: query.period, date: query.date, start: query.start, end: query.end }} />
      <div className="wsl-body">
        <StatTiles
          label={a.title}
          className="wsl-tot"
          items={[
            { value: n(totals.answers), label: answersLabel },
            { value: n(totals.saved), label: a.saved },
          ]}
        />
        <Note icon="help">{a.explanation}</Note>
        <FilterBar
          action="/workspace/answers"
          label={a.title}
          keep={{ ...periodParams(query), view: records ? 'records' : null, size }}
          reset={{ href: href({ ree: 'all', q: '' }), label: t.statistics.detail.reset }}
        >
          <Field id="wsl-q" label={w.search}>
            <Input id="wsl-q" name="q" type="search" maxLength={200} placeholder={records ? a.searchRecords : a.searchSummary} defaultValue={query.q} />
          </Field>
          <Field id="wsl-ree" label={w.ree}>
            <select id="wsl-ree" name="ree" className="ui-input" defaultValue={query.ree}>
              <option value="all">{w.allRees}</option>
              {rees.map((ree) => (
                <option key={ree.id} value={ree.id}>
                  {ree.name}
                </option>
              ))}
            </select>
          </Field>
        </FilterBar>
        <div className="wsl-views" role="group" aria-label={a.view}>
          {(['summary', 'records'] as const).map((view) => (
            <Link key={view} href={href({ view })} scroll={false} className="ui-chip" aria-current={query.view === view ? 'page' : undefined}>
              {a.views[view]}
            </Link>
          ))}
          <Badge tone="ok">{fill(a.fixed, { period: t.statistics.period.names[query.period] })}</Badge>
        </div>
        {body}
        <OwnerListPager page={list?.page ?? 1} size={query.size} total={total} sizeLabel={t.statistics.detail.size} />
      </div>
    </div>
  );
}
