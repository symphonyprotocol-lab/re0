'use client';

import type { ReactNode } from 'react';
import type { KnowledgeActivity, KnowledgeKind } from '@/lib/domain/knowledge';
import type { Messages } from '@/i18n';
import { fill, formatNumber } from '@/i18n/format';
import { failureLabel } from '@/components/knowledge/status-badge';
import type { ProviderCharge } from '@/lib/domain/provider-cost';

export { KIND_ICONS, SOURCE_ICONS } from '@/components/knowledge/kind-icons';

/** 「6:21」, 「1:02:09」: a recording's place (the kit's player says it the same way). */
export { clock } from '@/components/ui/kit/audio-player';

/** `text` with every occurrence of `query` marked, case-insensitively (prototype `mark`). */
/** A ready site or repository with nothing in it: said as such, not as a search that found nothing. */
export function emptyChildrenTitle(t: Messages, kind: KnowledgeKind): string {
  return kind === 'github' ? t.knowledge.children.noFiles : t.knowledge.children.noPages;
}

export function highlight(text: string, query: string): ReactNode {
  if (!query) return text;
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  const parts: ReactNode[] = [];
  let at = 0;
  let hits = 0;
  for (let hit = lower.indexOf(needle); hit !== -1 && hits < 1000; hit = lower.indexOf(needle, at)) {
    parts.push(
      text.slice(at, hit),
      <mark key={hit} data-match="">
        {text.slice(hit, hit + needle.length)}
      </mark>,
    );
    at = hit + needle.length;
    hits += 1;
  }
  parts.push(text.slice(at));
  return parts;
}

export function errorText(t: Messages, code: string | undefined): string {
  const errors = t.knowledge.errors;
  return code && code in errors ? errors[code as keyof typeof errors] : t.common.errors.generic;
}

/** One line of the processing record, in words. */
export function activityLabel(t: Messages, locale: 'zh' | 'en', entry: KnowledgeActivity): string {
  const k = t.knowledge.activity;
  const d = entry.detail ?? {};
  const n = (value: unknown) => formatNumber(Number(value ?? 0), locale);
  switch (entry.code) {
    case 'transcribed':
      return d.seconds !== undefined ? fill(k.transcribedSeconds, { seconds: n(d.seconds) }) : fill(k.transcribed, { minutes: n(d.minutes) });
    case 'provider_usage': {
      try {
        const charge = JSON.parse(String(d.charge)) as ProviderCharge;
        const service = charge.service === 'transcription' ? k.transcriptionService : charge.service === 'embedding' ? 'Embedding' : 'Firecrawl';
        const units = [charge.usage.firecrawlCredits !== undefined ? `${n(charge.usage.firecrawlCredits)} Firecrawl credits` : '', charge.usage.inputTokens !== undefined ? `${n(charge.usage.inputTokens)} input tokens` : '', charge.usage.outputTokens !== undefined ? `${n(charge.usage.outputTokens)} output tokens` : '', charge.usage.seconds !== undefined ? fill(k.seconds, { seconds: n(charge.usage.seconds) }) : ''].filter(Boolean).join(', ');
        return fill(k.providerUsage, { service, model: charge.model, usage: units, cost: charge.costUsd === null ? k.costUnresolved : `$${charge.costUsd.replace(/0+$/, '').replace(/\.$/, '')}` }) + (d.reconciled ? ` · ${k.reconciledUsage}` : d.late ? ` · ${k.lateUsage}` : '');
      } catch { return k.costUnresolved; }
    }
    case 'settled': {
      const values = Object.fromEntries(Object.entries(d).map(([key, value]) => [key, typeof value === 'number' ? n(value) : value]));
      if (typeof values.costUsd === 'string') values.costUsd = values.costUsd.replace(/0+$/, '').replace(/\.$/, '');
      /* A failure the balance could not cover is owed (review C9): say so rather than "settled, released". */
      const label = fill(Number(d.owed ?? 0) > 0 ? k.settledOwed : k.settled, values);
      if (d.tariff === 'provider-cost-v1') return `${label} · ${fill(k.providerTotal, values)}`;
      return d.tariff ? `${label} · ${fill(k.usage, values)}` : label;
    }
    case 'chunked':
      return fill(k.chunked, { chunks: n(d.chunks) }) + (d.reused !== undefined ? fill(k.chunkedReused, { reused: n(d.reused) }) : '');
    case 'parsed':
      return fill(k.parsed, { chars: n(d.chars), pages: d.pages ? fill(k.parsedPages, { pages: n(d.pages) }) : '' });
    case 'failed':
      return fill(k.failed, { reason: failureLabel(t, String(d.reason ?? '')) });
    case 'fetched': {
      const what = d.files !== undefined ? fill(k.fetchedFiles, { files: n(d.files), revision: String(d.revision ?? '') }) : d.pages !== undefined ? fill(k.fetchedPages, { pages: n(d.pages) }) : '';
      const unread = d.unread !== undefined ? fill(k.fetchedUnread, { unread: n(d.unread) }) : '';
      const older = d.olderVersions !== undefined ? fill(k.fetchedOlderVersions, { n: n(d.olderVersions) }) : '';
      return fill(k.fetched, { what: `${what}${d.truncated ? k.fetchedTruncated : ''}${unread}${older}` });
    }
    case 'moved':
      return fill(k.moved, { folder: String(d.folder || t.knowledge.folders.unfiled) });
    default:
      return fill(k[entry.code], Object.fromEntries(Object.entries(d).map(([key, value]) => [key, typeof value === 'number' ? n(value) : value])));
  }
}

const DAY_MS = 86_400_000;
const UTC8 = 8 * 3_600_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 「今天 14:20」, 「昨天」, 「11 月 26 日」 (UTC+8, as formatDateTime): when a source last changed, as the library lists it. */
export function shortWhen(value: Date | string, words: { today: string; yesterday: string; date: string }, now = Date.now()): string {
  const at = new Date(value).getTime() + UTC8;
  const days = Math.floor((now + UTC8) / DAY_MS) - Math.floor(at / DAY_MS);
  const date = new Date(at);
  if (days <= 0) return fill(words.today, { time: `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}` });
  if (days === 1) return words.yesterday;
  return fill(words.date, { m: date.getUTCMonth() + 1, d: date.getUTCDate(), mon: MONTHS[date.getUTCMonth()]! });
}
