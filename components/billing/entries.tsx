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
import { Pagination } from '@/components/ui/kit/choices';
import { Badge, Button, Select } from '@/components/ui/kit/parts';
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
   * 'charged X of Y') in their language; a post answer, and a share-page
   * visitor's question its owner paid for, keep the Ree's name, marked as one.
   */
  const noteOf = (entry: EntryRow): string | null => {
    const raw = entry.note ?? '';
    const tail = /(?:^| · )charged (\d+) of (\d+)$/.exec(raw);
    const label = tail ? raw.slice(0, tail.index) : raw;
    const known = ({ post: b.notes.post, 'post answer': b.notes.postAnswer, 'visitor answer': b.notes.visitorAnswer, 'post summary': b.notes.postSummary, 'ai answer': b.notes.aiAnswer } as Record<string, string>)[label];
    const head = entry.reeName ? (label === 'post answer' || label === 'visitor answer' ? `${entry.reeName} · ${known}` : entry.reeName) : (known ?? (label || null));
    /* The charge of a question's or a knowledge run's settlement is shown apart (`charged`); any other keeps it in the note. */
    const shownApart = entry.reason === 'knowledge_settle' || entry.reason === 'query_base' || entry.reason === 'query_fee_paid';
    const charge = tail && !shownApart ? fill(b.notes.charged, { charged: formatNumber(Number(tail[1]), locale), held: formatNumber(Number(tail[2]), locale) }) : null;
    return [head, charge].filter(Boolean).join(' · ') || null;
  };

  const charged = (entry: EntryRow) => {
    const amount = entry.reason === 'knowledge_settle' || entry.reason === 'query_base' || entry.reason === 'query_fee_paid' ? chargedFromNote(entry.note) : null;
    return amount === null ? null : fill(b.charged, { n: formatNumber(amount, locale) });
  };

  const pages = Math.max(1, Math.ceil(total / size));
  const range = total ? fill(t.common.pager.range, { from: (page - 1) * size + 1, to: Math.min(page * size, total), total }) : t.common.pager.empty;

  return (
    <Section id="credit-activity" title={b.activity.title} className={`acct-ledger${pending ? ' is-pending' : ''}`}>
      <p className="bill-fine">{b.activity.hint}</p>
      <LedgerPeriod filter={selection.filter} onChange={(next) => go({ filter: next })} />
      <div aria-busy={pending}>
        <ul className="bill-figures">
          {(['spend', 'income', 'purchases'] as const)
            .filter((key) => !official || key !== 'income')
            .map((key) => (
              <li key={key}>
                <b className="ui-num">{formatNumber(summary[key], locale)}</b>
                <span>{b.reporting[key]}</span>
              </li>
            ))}
        </ul>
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
          /* On a phone each row becomes a block (account.css), which drops a table's own roles: they are written out. */
          <table className="acct-table" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">{b.activity.item}</th>
                <th role="columnheader" scope="col">{b.activity.sources}</th>
                <th role="columnheader" scope="col" className="is-number">Credits</th>
                <th role="columnheader" scope="col">{b.activity.time}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {items.map((entry) => (
                <tr key={entry.id} role="row">
                  <td role="cell">
                    <strong>{b.reasons[entry.reason]}</strong>
                    {charged(entry) && <small>{charged(entry)}</small>}
                    {noteOf(entry) && <small>{noteOf(entry)}</small>}
                  </td>
                  <td role="cell">
                    <span className="acct-sources">
                      {entry.sources.map((source) => (
                        <Badge key={source.source}>
                          {b.sources[source.source as keyof typeof b.sources] ?? source.source} {formatNumber(source.amount, locale)}
                        </Badge>
                      ))}
                    </span>
                  </td>
                  <td role="cell" className={`is-number acct-amount${entry.delta > 0 ? ' is-in' : ''}`}>
                    {entry.delta > 0 ? '+' : ''}
                    {formatNumber(entry.delta, locale)}
                  </td>
                  <td role="cell">
                    <time dateTime={new Date(entry.createdAt).toISOString()} title={formatDateTime(entry.createdAt, locale)}>
                      {dayOf(entry.createdAt)}
                    </time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="acct-pager">
          <span>{range}</span>
          <Pagination page={page} pages={pages} onPage={(value) => go({ page: value })} />
          <Select label={t.common.pager.perPage} value={size} onChange={(event) => go({ size: Number(event.target.value) })}>
            {LIST_PAGE_SIZES.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </Select>
        </div>
      </div>
    </Section>
  );
}
