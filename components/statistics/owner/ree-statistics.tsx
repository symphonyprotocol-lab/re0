import { hrefFor } from '@/components/statistics/shared';
import { OwnerDetailBar, OwnerListPager } from '@/components/statistics/owner/filters';
import { OwnerPeriod } from '@/components/statistics/owner/period';
import { DataTable } from '@/components/ui/kit/data-table';
import { StateCard } from '@/components/ui/kit/parts';
import { StatTiles, type StatTile } from '@/components/ui/kit/stat-tiles';
import type { Messages } from '@/i18n';
import { fill, formatDateTime, formatNumber } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import { LIST_PAGE_SIZES } from '@/lib/constants';
import { locatorLabel } from '@/lib/domain/answer';
import { periodParams, reportingDate } from '@/lib/domain/statistics';
import type { ReeStatistics } from '@/lib/services/statistics';
import './owner-stats.css';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const COLUMNS = 'minmax(0, 2fr) minmax(0, 1.2fr) minmax(0, 0.8fr)';

/**
 * `/rees/[id]/statistics` (the mock-up's `rsStats`): the period, the
 * figures, the trend, the most-asked questions and most-cited sources, the
 * list behind them -- saved answers or query income -- then citation checks
 * and the share page. What each figure means is in
 * lib/services/statistics.ts. The console shows the same data its own way
 * (components/admin). An invalid custom range hides everything under the
 * period (owner-stats.css).
 */
export function OwnerReeStatistics({ t, locale, data, basePath, sourcesHref, showIncome }: {
  t: Messages;
  locale: Locale;
  data: ReeStatistics;
  basePath: string;
  sourcesHref: string;
  /** False for an official owner, whose income is only in the console. */
  showIncome: boolean;
}) {
  const s = t.statistics;
  const o = s.owner;
  const d = s.detail;
  const m = s.metrics;
  const query = data.query;
  const view = showIncome ? query.view : 'answers';
  const ranged = query.period !== 'all';
  const n = (value: number) => formatNumber(value, locale);
  const href = (patch: Partial<{ view: string }>) =>
    hrefFor(basePath, {
      ...periodParams(query),
      view: (patch.view ?? view) === 'answers' ? null : (patch.view ?? view),
      size: query.size === LIST_PAGE_SIZES[0] ? null : query.size,
    });
  const list = view === 'income' ? data.incomeList : data.answerList;
  const tile = (value: number | string, label: string, note: string, to?: string): StatTile => ({ value: typeof value === 'number' ? n(value) : value, label: `${label} · ${note}`, href: to });
  const heads = view === 'income' ? [d.heads.income, d.heads.amount, d.heads.time] : [d.heads.qa, d.heads.source, d.heads.time];
  const day = (at: Date | string) => <span title={formatDateTime(at, locale)}>{reportingDate(new Date(at))}</span>;
  const rows =
    view === 'income'
      ? (data.incomeList?.items ?? []).map((entry) => ({
          key: entry.id,
          cells: [
            { content: <b>{entry.note || d.incomeFallback}</b>, className: 'ostat-qa' },
            { content: `+${n(entry.amount)} credits`, label: heads[1], className: 'ostat-ok' },
            { content: day(entry.createdAt), label: heads[2] },
          ],
        }))
      : (data.answerList?.items ?? []).map((record) => ({
          key: record.id,
          cells: [
            {
              content: (
                <>
                  <b>{record.question || d.noQuestion}</b>
                  <details>
                    <summary>{d.readAnswer}</summary>
                    <p>{record.answer}</p>
                  </details>
                </>
              ),
              className: 'ostat-qa',
            },
            { content: record.citation ? [record.citation.title, locatorLabel(record.citation.locator, locale)].filter(Boolean).join(' · ') : d.noSource, label: heads[1] },
            { content: day(record.createdAt), label: heads[2] },
          ],
        }));
  /* As the mock-up: the top lists, citation checks and the share page only for a period with answers; the checks only once some were checked. */
  const showShare = data.answers > 0;
  const showChecks = showShare && data.checks.answers > 0;

  return (
    <div className="ostat">
      <header className="ostat-head">
        <h1>{o.title}</h1>
        <p>
          {o.lede}
          {!showIncome && ` ${o.off}`}
        </p>
      </header>
      <OwnerPeriod filter={{ period: query.period, date: query.date, start: query.start, end: query.end }} />

      <div className="ostat-body">
        <StatTiles
          label={o.title}
          items={[
            tile(data.answers, ranged ? m.answersPeriod : m.answers, ranged ? m.answersPeriodNote : m.answersNote, href({ view: 'answers' })),
            tile(data.saved, m.saved, m.savedNote, href({ view: 'answers' })),
            tile(data.sources.ready, m.sources, fill(m.sourcesNote, { n: n(data.sources.total) }), sourcesHref),
            ...(showIncome ? [tile(data.income, ranged ? m.incomePeriod : m.income, m.incomeNote, href({ view: 'income' }))] : []),
          ]}
        />

        {data.trend && <Trend t={t} locale={locale} trend={data.trend} period={query.period} income={view === 'income'} />}

        {showShare && (
          <div className="ostat-grid2 ostat-tops">
            <TopList id="top-questions" title={o.tops.questions} empty={o.tops.noQuestions} locale={locale} items={data.tops.questions.map((top) => ({ key: top.question, label: top.question, count: top.count }))} />
            <TopList id="top-sources" title={o.tops.sources} empty={o.tops.noSources} locale={locale} items={data.tops.sources.map((top) => ({ key: top.knowledgeId, label: top.title || d.noSource, count: top.count }))} />
          </div>
        )}

        <section className="ostat-sec" aria-labelledby="ostat-detail">
          <div className="ostat-th">
            <h2 id="ostat-detail">{o.detail}</h2>
            <span className="ostat-grow" />
            <OwnerDetailBar
              search={{ value: query.q, label: d.search, placeholder: view === 'income' ? d.searchIncome : d.searchAnswers }}
              select={{ name: 'view', label: d.view, value: view, options: [['answers', d.views.answers], ...(showIncome ? ([['income', d.views.income]] as [string, string][]) : [])] }}
            />
          </div>
          {rows.length ? (
            <DataTable className="ostat-dt" label={o.detail} columns={COLUMNS} head={heads} rows={rows} />
          ) : query.q ? (
            <StateCard icon="search" title={d.emptyFiltered} body={d.emptyFilteredBody} />
          ) : view === 'income' ? (
            <StateCard icon="wallet" title={d.emptyIncome} body={d.emptyIncomeBody} />
          ) : (
            <StateCard icon="chat" title={d.emptyAnswers} body={d.emptyAnswersBody} />
          )}
          <OwnerListPager page={list?.page ?? 1} size={query.size} total={list?.total ?? 0} sizeLabel={d.size} />
        </section>

        {(showChecks || showShare) && (
          <div className="ostat-grid2">
            {showChecks && <CheckFigures t={t} locale={locale} checks={data.checks} />}
            {showShare && <ShareFigures t={t} locale={locale} share={data.share} />}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * One of the period's top lists (mock-up v47 `rs-tops`): ranked, each with
 * its count. Empty when the answers were all tries or private questions, or
 * cited nothing.
 */
function TopList({ id, title, empty, locale, items }: { id: string; title: string; empty: string; locale: Locale; items: { key: string; label: string; count: number }[] }) {
  return (
    <section className="ostat-sec" aria-labelledby={`ostat-${id}`}>
      <h2 id={`ostat-${id}`}>{title}</h2>
      {items.length ? (
        <ol className="ostat-top">
          {items.map((item) => (
            <li key={item.key}>
              <span>{item.label}</span>
              <b>{formatNumber(item.count, locale)}</b>
            </li>
          ))}
        </ol>
      ) : (
        <p className="ostat-fine">{empty}</p>
      )}
    </section>
  );
}

/** A card of figures with nothing to open, two to a row. */
function FigureCard({ id, title, items }: { id: string; title: string; items: StatTile[] }) {
  return (
    <section className="ostat-sec" aria-labelledby={`ostat-${id}`}>
      <h2 id={`ostat-${id}`}>{title}</h2>
      <StatTiles label={title} items={items} className="is-2 ostat-two" />
    </section>
  );
}

/**
 * 引用核对 for the same period: how many answers were checked, and how
 * often a cited sentence lacked support or a statement cited nothing --
 * where the owner's knowledge needs filling in. Shown once anything was
 * checked; never on the public page.
 */
function CheckFigures({ t, locale, checks }: { t: Messages; locale: Locale; checks: ReeStatistics['checks'] }) {
  const s = t.statistics.owner.checks;
  const rate = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : t.statistics.checks.noRate);
  return (
    <FigureCard
      id="checks"
      title={s.title}
      items={[
        { value: formatNumber(checks.answers, locale), label: s.answers },
        { value: rate(checks.unsupported, checks.cited), label: s.unsupported },
        { value: rate(checks.partial, checks.cited), label: s.partial },
        { value: rate(checks.uncited, checks.cited + checks.uncited), label: s.uncited },
      ]}
    />
  );
}

/** The share page's figures for the same period (lib/services/share.ts). */
function ShareFigures({ t, locale, share }: { t: Messages; locale: Locale; share: ReeStatistics['share'] }) {
  const s = t.statistics.owner.share;
  const n = (value: number) => formatNumber(value, locale);
  return (
    <FigureCard
      id="share"
      title={s.title}
      items={[
        { value: n(share.visits), label: s.visits },
        { value: n(share.visitors), label: s.visitors },
        { value: n(share.conversations), label: s.conversations },
        { value: share.rate === null ? '—' : `${share.rate}%`, label: s.rate },
        ...(share.anonymousAnswers > 0 ? [{ value: n(share.anonymousAnswers), label: s.anonymous }] : []),
      ]}
    />
  );
}

/**
 * The trend's bars: hours for a day, days for a week or month, days grouped
 * for a long custom range, months for all time. Axis labels are sparse; each
 * bar carries its full label for hover and screen readers. The note under it
 * says what the figures count.
 */
function Trend({
  t,
  locale,
  trend,
  period,
  income,
}: {
  t: Messages;
  locale: Locale;
  trend: NonNullable<ReeStatistics['trend']>;
  period: ReeStatistics['query']['period'];
  income: boolean;
}) {
  const s = t.statistics.trend;
  const bars = trend.bars;
  const max = Math.max(1, ...bars.map((bar) => bar.value));
  const sum = bars.reduce((total, bar) => total + bar.value, 0);
  const label = income ? s.income : s.answers;
  const unit = income ? s.unitIncome : s.unitAnswers;
  const n = (value: number) => formatNumber(value, locale);
  const hour = (at: number) => String(new Date(at + 8 * HOUR).getUTCHours()).padStart(2, '0');
  const month = (at: number) => {
    const date = new Date(at + 8 * HOUR);
    return locale === 'zh' ? `${date.getUTCMonth() + 1} 月` : new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' }).format(date);
  };
  const name = (bar: { start: number; end: number }) => {
    if (trend.grouping === 'hour') return `${reportingDate(bar.start)} ${hour(bar.start)}:00`;
    if (trend.grouping === 'month') return reportingDate(bar.start).slice(0, 7);
    const first = reportingDate(bar.start);
    const last = reportingDate(bar.end - 1);
    return first === last ? first : `${first} — ${last}`;
  };
  const axis = (bar: { start: number }, index: number) => {
    if (trend.grouping === 'month') return index % 3 === 0 ? month(bar.start) : '';
    if (trend.grouping === 'hour') return index % 4 === 0 ? hour(bar.start) : '';
    if (period === 'week') return reportingDate(bar.start).slice(5);
    return index % 5 === 0 ? reportingDate(bar.start).slice(5) : '';
  };
  const bucketDays = bars.length ? Math.round((bars[0]!.end - bars[0]!.start) / DAY) : 1;
  return (
    <section className="ostat-sec" aria-labelledby="ostat-trend">
      <h2 id="ostat-trend">
        {s.title}{' '}
        <small>
          {trend.grouping === 'days' ? `${fill(s.days, { n: bucketDays })} · ` : ''}
          {label} · {n(sum)}
          {unit}
        </small>
      </h2>
      {sum ? (
        <div className="ostat-chart" role="list" aria-label={label}>
          {bars.map((bar, index) => {
            const full = `${name(bar)} · ${n(bar.value)}${unit}`;
            return (
              <div key={bar.start} role="listitem" aria-label={full} title={full}>
                <i style={{ height: `${Math.round((bar.value / max) * 100)}%` }} />
                <small>{axis(bar, index) || ' '}</small>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="ostat-fine" role="status">
          {s.empty}
        </p>
      )}
      <p className="ostat-fine">{t.statistics.owner.explanation}</p>
    </section>
  );
}
