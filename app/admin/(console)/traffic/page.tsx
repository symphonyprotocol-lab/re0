import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { fill, formatNumber } from '@/i18n/format';
import type { CrawlerMetric } from '@/lib/domain/crawler-traffic';
import { periodFilter, periodRange } from '@/lib/domain/statistics';
import { DIRECT_SOURCE, INTERNAL_SOURCE } from '@/lib/domain/traffic';
import { trafficReport } from '@/lib/services/traffic';
import { crawlerReport } from '@/lib/services/crawler-traffic';
import { ConsolePage } from '@/components/admin/console-topbar';
import { ConsolePeriodControls } from '@/components/admin/finance-chart';
import { OpenLink, PageHead, RecordsTable, Stats } from '@/components/admin/list-kit';
import { CI } from '@/components/admin/console-icon';
import { Fine, Panel, ToggleChips } from '@/components/ui/kit/records';
import { ChartTotal, CrawlerChart, crawlerValue, TRAFFIC_SERIES, TrafficChart, type TrafficSeries } from '@/components/admin/traffic';

/** What this page's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'consolePayouts.finance', 'consolePayouts.payoutStatus', 'consoleUsers.purchases',
  'statistics.calendar', 'statistics.pager', 'statistics.period',
];

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await serverMessages()).t.traffic.title };
}

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? '';
const CRAWL_METRICS: CrawlerMetric[] = ['requests', 'invocations', 'originBytes'];
const gigabytes = (bytes: number) => `${(bytes / 1e9).toLocaleString('en-US', { maximumFractionDigits: bytes >= 1e11 ? 0 : bytes >= 1e9 ? 1 : 2 })} GB`;
const usd = (amount: number) => `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * `/admin/traffic` (「流量」): first-party page views, visitors and inbound
 * visits for a period (all time / day / week / month / custom, UTC+8), the
 * trend of one of them, the sources, landing pages of each source and page
 * types (lib/services/traffic.ts); then 「爬虫 / 基础设施」: every request by
 * crawler family and route, and the Vercel bill, as the daily cron read them
 * from Vercel (lib/services/crawler-traffic.ts).
 */
export default async function TrafficPage({ searchParams }: { searchParams: Promise<Params> }) {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const c = t.traffic;
  const params = await searchParams;
  const filter = periodFilter(params);
  const range = periodRange(filter);
  const [report, crawl] = await Promise.all([trafficReport(administrator, range), crawlerReport(administrator, range)]);
  const n = (value: number) => formatNumber(value, locale);
  const totals = report.totals;
  const visits = totals.inbound + totals.internal;
  const sourceName = (source: string) => (source === DIRECT_SOURCE ? c.names.direct : source === INTERNAL_SOURCE ? c.names.internal : source);
  const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 1000) / 10}%` : '—');
  const picked = first(params.source);
  const selected = report.landing.bySource.find((entry) => entry.source === picked) ?? null;
  const landingPages = selected ? selected.pages : report.landing.all;
  const hrefWith = (name: string, value: string | null, hash = '') => {
    const next = new URLSearchParams();
    for (const [key, entry] of Object.entries(params)) if (key !== name && first(entry)) next.set(key, first(entry));
    if (value) next.set(name, value);
    const query = next.toString();
    return `${query ? `/admin/traffic?${query}` : '/admin/traffic'}${hash}`;
  };
  const sourceHref = (source: string | null) => hrefWith('source', source, '#landing');
  const series: TrafficSeries = TRAFFIC_SERIES.find((key) => key === first(params.metric)) ?? 'views';
  const k = c.crawlers;
  const crawlMetric = CRAWL_METRICS.find((metric) => metric === first(params.crawl)) ?? 'requests';
  const crawlShare = (part: number, whole: number) => fill(k.cards.crawlerShare, { share: percent(part, whole) });
  const crawlEmpty = crawl.fetchedDays === 0;
  const projectServices = crawl.cost.services.filter((row) => row.scope === 'project');
  const points = report.trend.points;
  const empty = points.every((point) => point.views === 0);
  const crawlFormat = (value: number) => (crawlMetric === 'originBytes' ? `${value.toLocaleString('en-US', { maximumFractionDigits: 2 })} GB` : n(value));
  const crawlTotal = crawl.trend.points.reduce((sum, point) => sum + crawlerValue(point, crawlMetric), 0);
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <ConsolePage>
        <PageHead title={c.title} lede={c.lede} />
        <ConsolePeriodControls filter={filter} id="traffic-period" />
        <Stats
          items={[
            { label: c.cards.views, value: n(totals.views) },
            { label: c.cards.visitors, value: n(totals.visitors) },
            { label: c.cards.inbound, value: n(totals.inbound) },
            { label: c.cards.perVisit, value: visits > 0 ? (totals.views / visits).toFixed(2) : '—' },
          ]}
        />
        <Panel title={report.trend.unit === 'month' ? c.trend.titleMonth : c.trend.title}>
          <ToggleChips label={c.trend.metricLabel} items={TRAFFIC_SERIES.map((key) => ({ key, label: c.series[key], pressed: series === key, href: hrefWith('metric', key === 'views' ? null : key) }))} />
          <ChartTotal value={n(totals[series])}>{c.series[series]}</ChartTotal>
          <TrafficChart points={points} series={series} unit={report.trend.unit} label={`${c.trend.title}: ${c.series[series]} ${n(totals[series])}`} format={n} />
          {empty && <Fine>{c.trend.empty}</Fine>}
        </Panel>
        <Panel title={c.sources.title}>
          <RecordsTable
            label={t.console.list.tableRegion}
            empty={c.trend.empty}
            widths={[1.4, 0.8, 0.8, 0.7, 0.9]}
            head={[c.sources.source, c.sources.channel, c.sources.inbound, c.sources.share, '']}
            rows={report.sources.map((row) => [
              sourceName(row.source),
              c.channels[row.channel],
              n(row.inbound),
              row.source === INTERNAL_SOURCE ? '—' : percent(row.inbound, totals.inbound),
              <OpenLink key="l" href={sourceHref(row.source)}>
                {c.sources.landing}
              </OpenLink>,
            ])}
          />
        </Panel>
        <div className="cn-2">
          <Panel title={c.landing.title} id="landing">
            <ToggleChips
              label={c.sources.title}
              items={[
                { key: '', label: c.landing.all, pressed: !selected, href: sourceHref(null) },
                ...report.landing.bySource.map((entry) => ({ key: entry.source, label: sourceName(entry.source), pressed: selected?.source === entry.source, href: sourceHref(entry.source) })),
              ]}
            />
            <RecordsTable
              label={t.console.list.tableRegion}
              empty={c.landing.empty}
              widths={[2, 1, 1]}
              head={[c.landing.path, c.kinds.kind, c.landing.visits]}
              rows={landingPages.map((row) => [
                <a key="p" className="cn-platform-plain" href={row.path} target="_blank" rel="noreferrer">
                  {row.path}
                </a>,
                c.kinds.names[row.kind],
                n(row.visits),
              ])}
            />
          </Panel>
          <Panel title={c.kinds.title}>
            <RecordsTable
              label={t.console.list.tableRegion}
              empty={c.trend.empty}
              widths={[1.4, 1, 1]}
              head={[c.kinds.kind, c.sources.inbound, c.series.views]}
              rows={report.kinds.map((row) => [c.kinds.names[row.kind], n(row.inbound), n(row.views)])}
            />
            <Fine>{c.kinds.lede}</Fine>
          </Panel>
        </div>
        <Panel title={k.title} id="crawlers">
          {!crawl.configured || crawlEmpty ? (
            <div className="ui-card ui-state">
              <span className="ui-state-icon">
                <CI name="activity" />
              </span>
              <h2>{crawl.configured ? k.noData : k.notConfigured}</h2>
            </div>
          ) : (
            <>
              <Fine>{k.lede}</Fine>
              {crawl.fetchedThrough && <Fine>{fill(k.fetched, { n: n(crawl.fetchedDays), day: crawl.fetchedThrough })}</Fine>}
            </>
          )}
        </Panel>
        {crawl.configured && !crawlEmpty && (
          <>
            <Stats
              items={[
                { label: k.cards.requests, value: n(crawl.totals.requests), note: crawlShare(crawl.crawlers.requests, crawl.totals.requests) },
                { label: k.cards.invocations, value: n(crawl.totals.invocations), note: crawlShare(crawl.crawlers.invocations, crawl.totals.invocations) },
                { label: k.cards.origin, value: gigabytes(crawl.totals.originBytes), note: crawlShare(crawl.crawlers.originBytes, crawl.totals.originBytes) },
                { label: k.cards.cost, value: crawl.cost.span ? usd(crawl.cost.project) : '—', note: crawl.cost.span ? fill(k.cards.costSpan, crawl.cost.span) : k.cards.costNone },
              ]}
            />
            <Panel title={crawl.trend.unit === 'month' ? k.chart.titleMonth : k.chart.title}>
              <ToggleChips
                label={c.trend.metricLabel}
                items={CRAWL_METRICS.map((metric) => ({ key: metric, label: k.chart.metric[metric], pressed: crawlMetric === metric, href: hrefWith('crawl', metric === 'requests' ? null : metric, '#crawlers') }))}
              />
              <ChartTotal value={crawlFormat(crawlTotal)}>{k.chart.metric[crawlMetric]}</ChartTotal>
              <CrawlerChart points={crawl.trend.points} metric={crawlMetric} unit={crawl.trend.unit} label={`${k.chart.title}: ${k.chart.metric[crawlMetric]} ${crawlFormat(crawlTotal)}`} format={crawlFormat} />
            </Panel>
            <Panel title={k.families.title}>
              <Fine>{k.families.lede}</Fine>
              <RecordsTable
                label={t.console.list.tableRegion}
                empty={k.noData}
                widths={[1.5, 0.9, 0.9, 0.8, 0.7, 0.8, 0.9]}
                head={[k.families.family, k.cards.requests, k.cards.invocations, k.cards.origin, k.families.share, k.families.cost, k.families.agents]}
                rows={crawl.families.map((row) => [
                  k.names[row.family],
                  n(row.requests),
                  n(row.invocations),
                  gigabytes(row.originBytes),
                  percent(row.originBytes, crawl.totals.originBytes),
                  row.cost === null ? '—' : usd(row.cost),
                  row.agents.map((agent) => agent.agent).join(', ') || '—',
                ])}
              />
            </Panel>
            <Panel title={k.routes.title}>
              <Fine>{k.routes.lede}</Fine>
              <RecordsTable
                label={t.console.list.tableRegion}
                empty={k.noData}
                widths={[1, 0.9, 0.9, 0.8, 0.8, 1.3]}
                head={[k.routes.route, k.cards.requests, k.cards.invocations, k.cards.origin, k.routes.crawlers, k.routes.top]}
                rows={crawl.routes.map((row) => [
                  <code key="r">{row.route}</code>,
                  n(row.requests),
                  n(row.invocations),
                  gigabytes(row.originBytes),
                  percent(row.crawlers.originBytes, row.originBytes),
                  row.top ? k.names[row.top] : '—',
                ])}
              />
            </Panel>
            <Panel title={k.cost.title}>
              <Fine>{k.cost.lede}</Fine>
              <RecordsTable
                label={t.console.list.tableRegion}
                empty={k.cost.empty}
                widths={[1.6, 1, 0.7]}
                head={[k.cost.service, k.cost.quantity, k.cost.amount]}
                rows={[
                  ...projectServices.map((row) => [row.service, row.unit ? `${n(Math.round(row.quantity * 100) / 100)} ${row.unit}` : '—', usd(row.cost)]),
                  ...(crawl.cost.span
                    ? [
                        [<b key="p">{k.cost.project}</b>, '', <b key="v">{usd(crawl.cost.project)}</b>],
                        [k.cost.team, '', usd(crawl.cost.team)],
                      ]
                    : []),
                ]}
              />
            </Panel>
          </>
        )}
      </ConsolePage>
    </I18nScope>
  );
}
