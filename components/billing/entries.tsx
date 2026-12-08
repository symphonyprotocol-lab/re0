'use client';

import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useOptimistic, useTransition } from 'react';
import { LIST_PAGE_SIZES } from '@/lib/constants';
import type { Activity } from '@/lib/domain/billing';
import { chargedFromNote } from '@/lib/domain/credits';
import type { ActivitySummary, EntryRow } from '@/lib/services/billing';
import { periodParams, type PeriodFilter } from '@/lib/domain/statistics';
import { useI18n } from '@/i18n/client';
import { fill, formatDateTime, formatNumber } from '@/i18n/format';
import { LedgerPeriod } from '@/components/account/ledger-period';
import { Section } from '@/components/account/parts';
import { Icon } from '@/components/ui/icons';
import { DataTable } from '@/components/ui/kit/data-table';
import { ListPager } from '@/components/ui/kit/list-pager';
import { Badge, Button } from '@/components/ui/kit/parts';
import { StatTiles } from '@/components/ui/kit/stat-tiles';
import { textIn } from '@/components/bounties/words';
import './billing.css';

/** A row's day as the design writes it (2026-11-30), on the site's clock; the full time stays in its tooltip. */
const dayOf = (value: Date | string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuching', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));

/**
 * The ledger (prototype `ledger()`): 全部 / 消费 / 收入, paged on the server.
 * Category, reporting period, search, page and size live in the URL, so a
 * refresh or the back button lands on the same rows. Each row says which
 * kinds of credit it moved -- the trace back to its grants.
 */
export function Entries({
  items,
  total,
  page,
  size,
  activity,
  official = false,
  filter,
  summary,
}: {
  items: EntryRow[];
  total: number;
  page: number;
  size: number;
  activity: Activity;
  /** Official accounts have no 收入 tab; the server already leaves their income rows out. */
  official?: boolean;
  filter: PeriodFilter & { q: string };
  summary: ActivitySummary;
}) {
  const { t, locale } = useI18n();
  const b = t.billing;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selection, select] = useOptimistic({ activity, filter });
  const activities = official ? (['all', 'spend'] as const) : (['all', 'spend', 'income'] as const);

  const go = (next: { activity?: Activity; page?: number; size?: number; filter?: PeriodFilter; q?: string }) => {
    /* A period replaces the whole period: nothing of a custom range is left behind. */
    const nextFilter = { ...(next.filter ?? selection.filter), q: next.q ?? selection.filter.q };
    const params = new URLSearchParams({ tab: 'billing', ...periodParams(nextFilter) });
    if (nextFilter.q) params.set('q', nextFilter.q);
    const a = next.activity ?? selection.activity;
    const p = next.page ?? 1;
    const s = next.size ?? size;
    if (a !== 'all') params.set('activity', a);
    if (p !== 1) params.set('page', String(p));
    if (s !== LIST_PAGE_SIZES[0]) params.set('size', String(s));
    startTransition(() => {
      select({ activity: a, filter: nextFilter });
      router.push(`/settings?${params}#credit-activity`, { scroll: false });
    });
  };

  /*
   * The note as the reader reads it: the fixed English labels the ledger
   * stores ('post summary', 'post answer', 'visitor answer', 'ai answer',
   * 'charged X of Y') in their language. The Ree's name is in the row's
   * title (`titleOf`), so a note that only named the Ree adds nothing.
   */
  const noteOf = (entry: EntryRow): string | null => {
    const raw = entry.note ?? '';
    const tail = /(?:^| · )charged (\d+) of (\d+)$/.exec(raw);
    const label = tail ? raw.slice(0, tail.index) : raw;
    const known = ({ post: b.notes.post, 'post answer': b.notes.postAnswer, 'visitor answer': b.notes.visitorAnswer, 'post summary': b.notes.postSummary, 'ai answer': b.notes.aiAnswer } as Record<string, string>)[label];
    const head = entry.reeName ? (label === 'post answer' || label === 'visitor answer' ? known : null) : (known ?? (label || null));
    /* The charge of a question's or a knowledge run's settlement is shown apart (`charged`); any other keeps it in the note. */
    const shownApart = entry.reason === 'knowledge_settle' || entry.reason === 'query_base' || entry.reason === 'query_fee_paid';
    const charge = tail && !shownApart ? fill(b.notes.charged, { charged: formatNumber(Number(tail[1]), locale), held: formatNumber(Number(tail[2]), locale) }) : null;
    return [head, charge].filter(Boolean).join(' · ') || null;
  };

  const sourceName = (source: string) => b.sources[source as keyof typeof b.sources] ?? source;

  /* What the row was, and for which Ree (v47: 「提问 · 新加坡雇佣法问答」) or which bounty (「悬赏奖励 · 白垩纪海洋爬行动物」). */
  const titleOf = (entry: EntryRow) => {
    const bountyHead = b.bountyRows[entry.reason as keyof typeof b.bountyRows];
    if (bountyHead && entry.bountyTitle) return `${bountyHead} · ${textIn(entry.bountyTitle, locale)}`;
    return entry.reeName ? `${b.reasons[entry.reason]} · ${entry.reeName}` : b.reasons[entry.reason];
  };

  const charged = (entry: EntryRow) => {
    const amount = entry.reason === 'knowledge_settle' || entry.reason === 'query_base' || entry.reason === 'query_fee_paid' || entry.reason === 'bounty_run_fee' || entry.reason === 'self_test_fee' ? chargedFromNote(entry.note) : null;
    return amount === null ? null : fill(b.charged, { n: formatNumber(amount, locale) });
  };

  return (
    <Section id="credit-activity" title={b.activity.title} className={`acct-ledger${pending ? ' is-pending' : ''}`}>
      <p className="bill-fine">{b.activity.hint}</p>
      <LedgerPeriod filter={selection.filter} onChange={(next) => go({ filter: next })} />
      <div aria-busy={pending}>
        <StatTiles
          label={b.activity.title}
          className="bill-figures"
          items={(['spend', 'income', 'purchases', 'bounty'] as const)
            /* Official accounts earn nothing: no 收入 and no 悬赏奖励 (v47). */
            .filter((key) => !official || (key !== 'income' && key !== 'bounty'))
            .map((key) => ({ value: formatNumber(summary[key], locale), label: b.reporting[key] }))}
        />
      </div>
      <p className="bill-fine">{b.reporting.note}</p>
      <div className="acct-bar">
        <div className="acct-chips" role="group" aria-label={b.activity.label}>
          {activities.map((value) => (
            <button key={value} type="button" className="ui-chip" aria-pressed={selection.activity === value} aria-controls="billing-entries" onClick={() => go({ activity: value })}>
              {b.activity.tabs[value]}
            </button>
          ))}
        </div>
        <form
          key={filter.q}
          className="acct-search"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            go({ q: String(new FormData(event.currentTarget).get('q') ?? '').trim() });
          }}
        >
          <label className="bill-search">
            <Icon name="search" className="" />
            <input type="search" name="q" defaultValue={filter.q} aria-label={b.reporting.search} placeholder={b.reporting.search} maxLength={200} enterKeyHint="search" />
          </label>
          {filter.q && <Button onClick={() => go({ q: '' })}>{t.account.ledger.clear}</Button>}
        </form>
      </div>
      <div id="billing-entries" aria-busy={pending}>
        {items.length === 0 ? (
          <p className="acct-none">{b.activity.empty}</p>
        ) : (
          <DataTable
            label={b.activity.title}
            className="acct-ledger-table"
            columns="minmax(0, 2.2fr) minmax(0, 0.8fr) minmax(0, 0.9fr) minmax(0, 0.9fr)"
            head={[b.activity.item, b.activity.sources, 'Credits', b.activity.time]}
            rows={items.map((entry) => ({
              key: entry.id,
              cells: [
                {
                  wide: true,
                  className: 'acct-ledger-item',
                  content: (
                    <>
                      <b>{titleOf(entry)}</b>
                      {charged(entry) && <small>{charged(entry)}</small>}
                      {noteOf(entry) && <small>{noteOf(entry)}</small>}
                    </>
                  ),
                },
                {
                  label: b.activity.sources,
                  content: (
                    /* The kinds of credit the row moved, as badges (v47); how much of each stays in the tooltip. */
                    <span className="acct-sources" title={entry.sources.map((source) => `${sourceName(source.source)} ${formatNumber(source.amount, locale)}`).join(' · ') || undefined}>
                      {entry.sources.map((source) => (
                        <Badge key={source.source} tone="mute">
                          {sourceName(source.source)}
                        </Badge>
                      ))}
                    </span>
                  ),
                },
                {
                  label: 'Credits',
                  className: entry.delta > 0 ? 'is-in' : 'is-out',
                  content: (
                    <b>
                      {entry.delta > 0 ? '+' : entry.delta < 0 ? '\u2212' : ''}
                      {formatNumber(Math.abs(entry.delta), locale)}
                    </b>
                  ),
                },
                {
                  label: b.activity.time,
                  content: (
                    <time dateTime={new Date(entry.createdAt).toISOString()} title={formatDateTime(entry.createdAt, locale)}>
                      {dayOf(entry.createdAt)}
                    </time>
                  ),
                },
              ],
            }))}
          />
        )}
        <ListPager page={page} size={size} total={total} sizes={LIST_PAGE_SIZES} sizeLabel={`${b.activity.title} · ${t.common.pager.perPage}`} onPage={(value) => go({ page: value })} onSize={(value) => go({ size: value })} />
      </div>
    </Section>
  );
}
