/**
 * A Ree's usage statistics in the console (the mockup's r-st): the
 * reporting period, four figures, the trend of answers or income (the
 * kit's BarChart, ToggleChips to switch), then the saved answers or the
 * income records with a search and their pages. Fed by the same
 * `reeStatistics` as the product's own statistics page; every link is
 * `base` + `keep` (the tab and the way back) + the view's state.
 */
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { LIST_PAGE_SIZES } from '@/lib/constants';
import { locatorLabel } from '@/lib/domain/answer';
import { periodParams, reportingDate } from '@/lib/domain/statistics';
import type { ReeStatistics } from '@/lib/services/statistics';
import type { Locale, Messages } from '@/i18n';
import { fill, formatDay, formatNumber } from '@/i18n/format';
import { hrefFor } from '@/components/statistics/shared';
import { StateCard } from '@/components/ui/kit/parts';
import { BarChart, FilterBar, Panel, RowTitle, SearchField, StatGrid, ToggleChips, textActionClass } from '@/components/ui/kit/records';
import { LinkPager, RecordsTable } from '@/components/admin/list-kit';
import { ReeStatisticsPeriod } from '@/components/admin/ree-statistics-period';
import '@/components/admin/cn-rees.css';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export function ReeStatisticsPage({
  t,
  locale,
  data,
  base,
  keep,
  sourcesHref,
}: {
  t: Messages;
  locale: Locale;
  name?: string;
  data: ReeStatistics;
  base: string;
  keep: Record<string, string>;
  sourcesHref: string;
}) {
  const s = t.statistics;
  const d = s.detail;
  const st = t.consoleRees.ree.stats;
  const query = data.query;
  const view = query.view;
  const income = view === 'income';
  const ranged = query.period !== 'all';
  const n = (value: number) => formatNumber(value, locale);
  const period = periodParams(query);
  const href = (patch: Partial<{ view: string; q: string; size: number; page: number }>) => {
    const next = { view, q: query.q, size: query.size, page: query.page, ...patch };
    return hrefFor(base, {
      ...keep,
      ...(ranged ? period : {}),
      view: next.view === 'answers' ? null : next.view,
      q: next.q,
      size: next.size === LIST_PAGE_SIZES[0] ? null : next.size,
      page: next.page > 1 ? next.page : null,
    });
  };
  /* Nothing ever happened on this Ree: one card, as the mockup's r-st0. */
  if (!ranged && !query.q && !data.answers && !data.saved && !data.income) return <StateCard icon="chart" title={st.none} />;
  const list = income ? data.incomeList : data.answerList;
  const total = list?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / query.size));
  const current = Math.min(Math.max(1, list?.page ?? 1), pages);
  const filtered = Boolean(query.q) || ranged;
  const toAnswers = href({ view: 'answers', q: '', page: 1 });
  const toIncome = href({ view: 'income', q: '', page: 1 });
  const empty = filtered ? d.emptyFilteredBody : income ? d.emptyIncomeBody : d.emptyAnswersBody;
  const table = income ? (
    <RecordsTable
      t={t}
      label={st.incomeTitle}
      empty={empty}
      widths={[2, 1, 1]}
      head={[st.incomeColumns.record, st.incomeColumns.credits, st.incomeColumns.time]}
      rows={(data.incomeList?.items ?? []).map((entry) => [entry.note || d.incomeFallback, `+${n(entry.amount)}`, formatDay(entry.createdAt)])}
    />
  ) : (
    <RecordsTable
      t={t}
      label={d.table}
      empty={empty}
      widths={[2, 1, 1]}
      head={[st.answerColumns.qa, st.answerColumns.source, st.answerColumns.time]}
      rows={(data.answerList?.items ?? []).map((record) => {
        const where = record.citation ? locatorLabel(record.citation.locator, locale) : '';
        return [
          <RowTitle key="qa">
            {record.question || d.noQuestion}
            <details className="cn-rees-fold">
              <summary>{st.readAnswer}</summary>
              <div>{record.answer}</div>
            </details>
          </RowTitle>,
          record.citation ? (
            <span key="source">
              {record.citation.title}
              {where && <small className="cn-rees-sub">{where}</small>}
            </span>
          ) : (
            d.noSource
          ),
          formatDay(record.createdAt),
        ];
      })}
    />
  );
  const body = (
    <>
      {/* A plain GET form: searching starts again at page 1. */}
      <FilterBar as="form" action={base} method="get" id="admin-ree-statistics-filter" role="search">
        {Object.entries({ ...keep, ...(ranged ? period : {}), ...(income ? { view } : {}), ...(query.size !== LIST_PAGE_SIZES[0] ? { size: String(query.size) } : {}) }).map(([key, value]) => (
          <input key={key} type="hidden" name={key} value={value} />
        ))}
        <SearchField name="q" defaultValue={query.q} maxLength={200} placeholder={income ? st.search.income : st.search.answers} />
        <Link className={textActionClass()} href={href({ q: '', page: 1 })}>
          {d.reset}
        </Link>
      </FilterBar>
      {table}
      <LinkPager t={t} page={current} total={total} size={query.size} sizes={[...LIST_PAGE_SIZES]} href={(page) => href({ page })} />
    </>
  );
  return (
    <>
      <ReeStatisticsPeriod
        filter={{ period: query.period, date: query.date, start: query.start, end: query.end }}
        base={base}
        keep={{ ...keep, ...(income ? { view } : {}), ...(query.q ? { q: query.q } : {}), ...(query.size !== LIST_PAGE_SIZES[0] ? { size: String(query.size) } : {}) }}
      />
      <StatGrid
        items={[
          { value: n(data.answers), label: st.answers, href: toAnswers },
          { value: n(data.saved), label: st.saved, href: toAnswers },
          { value: `${n(data.sources.ready)} / ${n(data.sources.total)}`, label: st.sources, href: sourcesHref },
          { value: n(data.income), label: st.income, href: toIncome },
        ]}
      />
      {data.trend && (
        <Trend
          t={t}
          locale={locale}
          trend={data.trend}
          period={query.period}
          income={income}
          toggles={[
            { key: 'answers', label: st.answers, pressed: !income, href: toAnswers },
            { key: 'income', label: st.income, pressed: income, href: toIncome },
          ]}
        />
      )}
      {income ? (
        <Panel title={st.incomeTitle} className="cn-rees-list">
          {body}
        </Panel>
      ) : (
        <section className="cn-stack">{body}</section>
      )}
      <p className="ui-fine">{st.fine}</p>
    </>
  );
}

/**
 * The trend's bars: hours for a day, days for a week or month, days grouped
 * for a long custom range. Ticks are sparse; each bar carries its full
 * label for hover and screen readers.
 */
function Trend({
  t,
  locale,
  trend,
  period,
  income,
  toggles,
}: {
  t: Messages;
  locale: Locale;
  trend: NonNullable<ReeStatistics['trend']>;
  period: ReeStatistics['query']['period'];
  income: boolean;
  toggles: { key: string; label: string; pressed: boolean; href: string }[];
}) {
  const s = t.statistics.trend;
  const bars = trend.bars;
  const max = Math.max(1, ...bars.map((bar) => bar.value));
  const sum = bars.reduce((total, bar) => total + bar.value, 0);
  const label = income ? s.income : s.answers;
  const unit = income ? s.unitIncome : s.unitAnswers;
  const bucketDays = bars.length ? Math.round((bars[0]!.end - bars[0]!.start) / DAY) : 1;
  const grouping = trend.grouping === 'hour' ? s.hour : trend.grouping === 'days' ? fill(s.days, { n: bucketDays }) : s.day;
  const n = (value: number) => formatNumber(value, locale);
  const hour = (start: number) => String(new Date(start + 8 * HOUR).getUTCHours()).padStart(2, '0');
  const name = (bar: { start: number; end: number }) => {
    if (trend.grouping === 'hour') return `${reportingDate(bar.start)} ${hour(bar.start)}:00`;
    const first = reportingDate(bar.start);
    const last = reportingDate(bar.end - 1);
    return first === last ? first : `${first} — ${last}`;
  };
  const axis = (bar: { start: number }, index: number) => {
    const last = index === bars.length - 1;
    if (trend.grouping === 'hour') return index % 4 === 0 || last ? hour(bar.start) : '';
    const date = reportingDate(bar.start);
    if (period === 'week') return date.slice(5);
    if (period === 'month') return index % 5 === 0 || last ? date.slice(8) : '';
    return index % 5 === 0 || last ? date.slice(5) : '';
  };
  return (
    <Panel title={s.title} small={`${grouping} · ${n(sum)}${unit}`} actions={<ToggleChips label={t.consoleRees.ree.stats.chart} items={toggles} />}>
      <BarChart
        label={`${label} · ${n(sum)}${unit}`}
        bars={bars.map((bar, index) => ({ key: String(bar.start), share: bar.value / max, title: `${name(bar)} · ${n(bar.value)}${unit}`, tick: axis(bar, index) }))}
      />
      {!sum && <p className="ui-fine">{s.empty}</p>}
    </Panel>
  );
}
