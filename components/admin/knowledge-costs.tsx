/**
 * Knowledge processing costs as the console shows them (the mockup's
 * kcosts / kc-d): an attempt's status badge, its supplier cost (or what is
 * known of it), and supplier usage in words.
 */
import type { ReactNode } from 'react';
import type { Locale, Messages } from '@/i18n';
import type { ProviderUsage } from '@/lib/domain/provider-cost';
import { costUsd } from '@/lib/domain/knowledge-costs';
import { fill, formatNumber } from '@/i18n/format';
import { Tag } from '@/components/admin/list-kit';
import { compact } from '@/components/admin/govern-kit';

const USAGE_KEYS = ['inputTokens', 'outputTokens', 'audioInputTokens', 'seconds', 'firecrawlCredits'] as const;

/** An attempt's status: 成功 green, 失败 red, 处理中 blue, 待核实 grey; 待处理 grey in the list and blue on the record, as the mockup draws them. */
export function CostStatus({ t, status, record = false }: { t: Messages; status: string; record?: boolean }) {
  const tone = status === 'ready' ? 'green' : status === 'failed' ? 'red' : status === 'processing' || (record && status === 'pending') ? 'blue' : 'grey';
  return <Tag tone={tone}>{t.knowledgeCosts.states[status as keyof Messages['knowledgeCosts']['states']] ?? status}</Tag>;
}

/** The supplier cost, exact; when some of it is unknown, 待核实 and the part that is known. */
export function CostAmount({ t, cost, known }: { t: Messages; cost: string | null; known: string }) {
  const c = t.knowledgeCosts;
  return <>{cost !== null ? costUsd(cost) : `${c.unknown} · ${c.partial}${costUsd(known)}`}</>;
}

/** Usage totals in one line, each with its unit, millions in short: 612M 输入 token · 41,880 credits. */
export function CostUsage({ t, locale, usage }: { t: Messages; locale: Locale; usage: Partial<Record<(typeof USAGE_KEYS)[number], number>> }) {
  const amount = (value: number) => (value >= 1_000_000 ? compact(value) : formatNumber(Number(value.toFixed(6)), locale));
  const parts = USAGE_KEYS.filter((key) => usage[key] !== undefined).map((key) => fill(t.knowledgeCosts.amounts[key], { n: amount(usage[key]!) }));
  return <>{parts.length ? parts.join(' · ') : '—'}</>;
}

/** One receipt's usage as lines of the record: each unit's label and its amount (tokens as a number, the rest with their unit). */
export function usageLines(t: Messages, locale: Locale, usage: ProviderUsage): [ReactNode, ReactNode][] {
  const c = t.knowledgeCosts;
  return USAGE_KEYS.filter((key) => usage[key] !== undefined).map((key) => {
    const value = formatNumber(Number(usage[key]!.toFixed(6)), locale);
    return [c.units[key], key === 'seconds' || key === 'firecrawlCredits' ? fill(c.amounts[key], { n: value }) : value];
  });
}
