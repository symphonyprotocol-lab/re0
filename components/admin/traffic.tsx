import type { ReactNode } from 'react';
import { CRAWLER_FAMILIES, type CrawlerFamily, type CrawlerMetric } from '@/lib/domain/crawler-traffic';
import type { CrawlerTrendPoint } from '@/lib/services/crawler-traffic';
import type { TrafficDay } from '@/lib/services/traffic';
import { BarChart, type Bar } from '@/components/ui/kit/records';
import './cn-platform.css';

/** The traffic trend's three figures, in the order the chart offers them. */
export const TRAFFIC_SERIES = ['views', 'visitors', 'inbound'] as const;
export type TrafficSeries = (typeof TRAFFIC_SERIES)[number];

/** The crawler families; `human` is everyone else, so the crawler chart leaves it out. */
export const CRAWLER_SERIES: CrawlerFamily[] = CRAWLER_FAMILIES.filter((family) => family !== 'human');

/** A day's crawler figure as drawn: transfer in GB, the rest as counts, summed over the crawler families. */
export function crawlerValue(point: CrawlerTrendPoint, metric: CrawlerMetric): number {
  const value = CRAWLER_SERIES.reduce((sum, family) => sum + point.families[family][metric], 0);
  return metric === 'originBytes' ? value / 1e9 : value;
}

/** A tick every so many bars, so about six dates show under the chart (11-01, 11-06, …). */
function tickEvery(count: number): number {
  return count <= 6 ? 1 : count <= 31 ? 5 : Math.ceil(count / 6);
}

/** A day as the chart's tick: 11-01; a month stays 2026-11. */
const tickOf = (day: string, unit: 'day' | 'month') => (unit === 'month' ? day : day.slice(5));

/**
 * Bars over time from any series (the mockup's rs-chart): one bar a day or a
 * month, its share of the tallest, the whole value on hover.
 */
export function TrendBars({ points, unit, label, format }: { points: { day: string; value: number }[]; unit: 'day' | 'month'; label: string; format: (value: number) => string }) {
  const peak = Math.max(0, ...points.map((point) => point.value));
  const every = tickEvery(points.length);
  const bars: Bar[] = points.map((point, index) => ({
    key: point.day,
    share: peak > 0 ? point.value / peak : 0,
    title: `${point.day}: ${format(point.value)}`,
    tick: index % every === 0 ? tickOf(point.day, unit) : undefined,
  }));
  return <BarChart bars={bars} label={label} />;
}

/** The traffic trend: one figure (page views, visitors or inbound visits) a day or a month. */
export function TrafficChart({ points, series, unit, label, format }: { points: TrafficDay[]; series: TrafficSeries; unit: 'day' | 'month'; label: string; format: (value: number) => string }) {
  return <TrendBars points={points.map((point) => ({ day: point.day, value: point[series] }))} unit={unit} label={label} format={format} />;
}

/** The crawler trend: every crawler family together, for one metric. */
export function CrawlerChart({ points, metric, unit, label, format }: { points: CrawlerTrendPoint[]; metric: CrawlerMetric; unit: 'day' | 'month'; label: string; format: (value: number) => string }) {
  return <TrendBars points={points.map((point) => ({ day: point.day, value: crawlerValue(point, metric) }))} unit={unit} label={label} format={format} />;
}

/** The figure over a chart: the total, and what it counts. */
export function ChartTotal({ value, children }: { value: ReactNode; children: ReactNode }) {
  return (
    <p className="cn-platform-total">
      <b>{value}</b> <span className="ui-fine">{children}</span>
    </p>
  );
}

/** A time as the console's cards show it, in UTC+8: 11-29 14:02. */
export function shortTime(value: Date | string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value)).map((part) => [part.type, part.value]),
  );
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
