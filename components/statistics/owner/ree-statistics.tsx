import { hrefFor } from '@/components/statistics/shared';
import {
  OwnerAnswerCell,
  OwnerCitationCell,
  OwnerEmpty,
  OwnerFigures,
  OwnerHeading,
  OwnerPager,
  OwnerTable,
  type Figure,
} from '@/components/statistics/owner/detail';
import { OwnerFilters } from '@/components/statistics/owner/filters';
import { OwnerPeriod } from '@/components/statistics/owner/period';
import type { Messages } from '@/i18n';
import { fill, formatDateTime, formatNumber } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import { LIST_PAGE_SIZES } from '@/lib/constants';
import { periodParams, reportingDate } from '@/lib/domain/statistics';
import type { ReeStatistics } from '@/lib/services/statistics';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * `/rees/[id]/statistics`: the period, the figures, the trend, and what is
 * behind them -- saved answers or query income. What each figure means is
 * in lib/services/statistics.ts. The console shows the same data its own
 * way (components/admin).
 */
export function OwnerReeStatistics({ t, locale, data, reeName, basePath, sourcesHref, showIncome }: {
  t: Messages;
  locale: Locale;
  data: ReeStatistics;
  reeName: string;
  basePath: string;
  sourcesHref: string;
  /** False for an official owner, whose income is only in the console. */
  showIncome: boolean;
}) {
  const s = t.statistics;
  const d = s.detail;
  const m = s.metrics;
  const query = data.query;
  const view = showIncome ? query.view : 'answers';
  const ranged = query.period !== 'all';
  const n = (value: number) => formatNumber(value, locale);
  const href = (patch: Partial<{ view: string; q: string; page: number }>) => {
    const next = { view, q: query.q, page: query.page, ...patch };
    return hrefFor(basePath, {
      ...periodParams(query),
      view: next.view === 'answers' ? null : next.view,
      q: next.q,
      size: query.size === LIST_PAGE_SIZES[0] ? null : query.size,
      page: next.page > 1 ? next.page : null,
    });
  };
  const list = view === 'income' ? data.incomeList : data.answerList;
  const filtered = Boolean(query.q) || ranged;

  return (
    <>
      <OwnerHeading title={s.title} lede={`${reeName} · ${showIncome ? s.lede : s.ledeNoIncome}`} tag={s.thisRee} />
      <OwnerPeriod filter={{ period: query.period, date: query.date, start: query.start, end: query.end }} />

      <OwnerFigures
        items={[
          { href: href({ view: 'answers', q: '', page: 1 }), label: ranged ? m.answersPeriod : m.answers, value: n(data.answers), note: ranged ? m.answersPeriodNote : m.answersNote },
          { href: href({ view: 'answers', q: '', page: 1 }), label: m.saved, value: n(data.saved), note: m.savedNote },
          { href: sourcesHref, label: m.sources, value: n(data.sources.ready), note: fill(m.sourcesNote, { n: n(data.sources.total) }) },
          ...(showIncome ? [{ href: href({ view: 'income', q: '', page: 1 }), label: ranged ? m.incomePeriod : m.income, value: n(data.income), note: m.incomeNote }] : []),
        ]}
      />

      {data.trend && <Trend t={t} locale={locale} trend={data.trend} period={query.period} income={view === 'income'} />}

      <p className="ui-small">
        {s.explanation}
        {ranged && ` ${s.explanationPeriod}`}
        {!showIncome && ` ${s.explanationOfficial}`}
      </p>

      <section className="ui-card ostat-card" aria-labelledby="ostat-detail">
        <h2 id="ostat-detail" className="ui-h3">
          {t.myRees.stats.detail}
        </h2>
        <OwnerFilters
          search={{ value: query.q, label: d.search, placeholder: view === 'income' ? d.searchIncome : d.searchAnswers }}
          selects={[{ name: 'view', label: d.view, value: view, options: [['answers', d.views.answers], ...(showIncome ? ([['income', d.views.income]] as [string, string][]) : [])] }]}
          size={query.size}
        />
        {view === 'income' ? (
          <OwnerTable
            label={t.myRees.stats.detail}
            heads={[d.heads.income, d.heads.amount, d.heads.time]}
            rows={(data.incomeList?.items ?? []).map((entry) => ({
              key: entry.id,
              cells: [<b key="note">{entry.note || d.incomeFallback}</b>, `+${n(entry.amount)} credits`, formatDateTime(entry.createdAt, locale)],
            }))}
            empty={<OwnerEmpty icon="wallet" title={filtered ? d.emptyFiltered : d.emptyIncome} body={filtered ? d.emptyFilteredBody : d.emptyIncomeBody} />}
          />
        ) : (
          <OwnerTable
            label={t.myRees.stats.detail}
            heads={[d.heads.qa, d.heads.source, d.heads.time]}
            rows={(data.answerList?.items ?? []).map((record) => ({
              key: record.id,
              cells: [
                <OwnerAnswerCell key="qa" question={record.question} answer={record.answer} t={t} />,
                <OwnerCitationCell key="source" citation={record.citation} t={t} locale={locale} />,
                formatDateTime(record.createdAt, locale),
              ],
            }))}
            empty={<OwnerEmpty icon="chat" title={filtered ? d.emptyFiltered : d.emptyAnswers} body={filtered ? d.emptyFilteredBody : d.emptyAnswersBody} />}
          />
        )}
        <OwnerPager t={t} locale={locale} page={list?.page ?? 1} size={query.size} total={list?.total ?? 0} href={(page) => href({ page })} />
      </section>

      {data.checks.answers > 0 && <CheckFigures t={t} locale={locale} checks={data.checks} />}
      {(data.share.shareable || data.share.visits > 0 || data.share.conversations > 0) && <ShareFigures t={t} locale={locale} share={data.share} />}
    </>
  );
}

/** Figures with nothing to open, under a title of their own. */
function FigureGroup({ id, title, lede, items }: { id: string; title: string; lede: string; items: Figure[] }) {
  return (
    <section className="ostat-group" aria-labelledby={`ostat-${id}`}>
      <div>
        <h2 id={`ostat-${id}`} className="ui-h3">
          {title}
        </h2>
        <p className="ui-small">{lede}</p>
      </div>
      <OwnerFigures items={items} />
    </section>
  );
}

/**
 * 回答核验 for the same period: how many answers were checked, and how
 * often a cited sentence lacked support or a statement cited nothing --
 * where the owner's knowledge needs filling in. Shown once anything was
 * checked; never on the public page.
 */
function CheckFigures({ t, locale, checks }: { t: Messages; locale: Locale; checks: ReeStatistics['checks'] }) {
  const s = t.statistics.checks;
  const n = (value: number) => formatNumber(value, locale);
  const rate = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : s.noRate);
  const sentences = checks.cited + checks.uncited;
  const cards: Figure[] = [
    { label: s.answers, value: n(checks.answers), note: s.answersNote },
    { label: s.unsupported, value: rate(checks.unsupported, checks.cited), note: s.unsupportedNote },
    { label: s.partial, value: rate(checks.partial, checks.cited), note: s.partialNote },
    { label: s.uncited, value: rate(checks.uncited, sentences), note: s.uncitedNote },
  ];
  return <FigureGroup id="checks" title={s.title} lede={s.lede} items={cards} />;
}

/**
 * The share page's figures for the same period (lib/services/share.ts),
 * after the answers: plain cards, nothing to open. A Ree that was never
 * shareable and has no figures shows none.
 */
function ShareFigures({ t, locale, share }: { t: Messages; locale: Locale; share: ReeStatistics['share'] }) {
  const s = t.share.stats;
  const n = (value: number) => formatNumber(value, locale);
  const cards: Figure[] = [
    { label: s.visits, value: n(share.visits), note: s.visitsNote },
    { label: s.visitors, value: n(share.visitors), note: s.visitorsNote },
    { label: s.conversations, value: n(share.conversations), note: s.conversationsNote },
    { label: s.rate, value: share.rate === null ? s.noRate : `${share.rate}%`, note: s.rateNote },
    ...(share.anonymousAnswers > 0 ? [{ label: s.anonymousAnswers, value: n(share.anonymousAnswers), note: s.anonymousAnswersNote }] : []),
  ];
  return <FigureGroup id="share" title={s.title} lede={s.lede} items={cards} />;
}

/**
 * The trend's bars: hours for a day, days for a week or
 * month, days grouped for a long custom range. Axis labels are sparse; each
 * bar carries its full label for hover and screen readers.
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
  const bucketDays = bars.length ? Math.round((bars[0]!.end - bars[0]!.start) / DAY) : 1;
  const grouping = trend.grouping === 'hour' ? s.hour : trend.grouping === 'days' ? fill(s.days, { n: bucketDays }) : s.day;
  const n = (value: number) => formatNumber(value, locale);
  const name = (bar: { start: number; end: number }) => {
    if (trend.grouping === 'hour') return `${reportingDate(bar.start)} ${String(new Date(bar.start + 8 * HOUR).getUTCHours()).padStart(2, '0')}:00`;
    const first = reportingDate(bar.start);
    const last = reportingDate(bar.end - 1);
    return first === last ? first : `${first} — ${last}`;
  };
  const axis = (bar: { start: number }, index: number) => {
    const last = index === bars.length - 1;
    if (trend.grouping === 'hour') return index % 4 === 0 || last ? String(new Date(bar.start + 8 * HOUR).getUTCHours()).padStart(2, '0') : '';
    const date = reportingDate(bar.start);
    if (period === 'week') return date.slice(5);
    if (period === 'month') return index % 5 === 0 || last ? date.slice(8) : '';
    return index % 5 === 0 || last ? date.slice(5) : '';
  };
  return (
    <section className="ui-card ostat-card" aria-labelledby="ostat-trend">
      <div className="ostat-between">
        <div>
          <h2 id="ostat-trend" className="ui-h3">
            {s.title}
          </h2>
          <p className="ui-small">
            {grouping} · {label}
          </p>
        </div>
        <p>
          <b>{n(sum)}</b>
          {unit}
        </p>
      </div>
      <div className="ostat-bars" role="list" aria-label={label}>
        {bars.map((bar, index) => {
          const full = `${name(bar)} · ${n(bar.value)}${unit}`;
          return (
            <div key={bar.start} role="listitem" aria-label={full} title={full}>
              <span className="ostat-track">
                <i style={{ height: `${(bar.value / max) * 100}%` }} />
              </span>
              <span className="ostat-axis">{axis(bar, index)}</span>
            </div>
          );
        })}
      </div>
      {!sum && <p className="ui-small">{s.empty}</p>}
    </section>
  );
}
