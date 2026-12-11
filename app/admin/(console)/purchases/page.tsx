import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { redirect } from 'next/navigation';
import { Fragment } from 'react';
import { financeFilter } from '@/lib/domain/admin-finance';
import { csvHref, listHref, purchasesView, PURCHASE_STATUSES, SUBSCRIPTION_STATUSES } from '@/lib/domain/admin-lists';
import { listPurchases, listSubscriptions, purchaseCounts, purchaseTrend } from '@/lib/services/admin-purchases';
import { formatCentsUsd } from '@/lib/domain/payouts';
import { unmatchedBillingEvents } from '@/lib/services/billing';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { fill, formatDay, formatNumber } from '@/i18n/format';
import { ConsolePeriodControls, FinanceChart } from '@/components/admin/finance-chart';
import { ListFilters } from '@/components/admin/list-client';
import { Clip, DetailSection, LinkPager, OpenLink, PageHead, Person, RecordSection, RecordsTable, Subline, SummaryCards, Tag } from '@/components/admin/list-kit';
import { ConsolePage, ConsoleTabs } from '@/components/admin/console-topbar';
import { shortTime } from '@/components/admin/payout-kit';
import { Fine } from '@/components/ui/kit/records';

/** What this page's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'consolePayouts.finance', 'consolePayouts.payoutStatus', 'consoleUsers.purchases',
  'statistics.calendar', 'statistics.pager', 'statistics.period',
];

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleUsers.purchases.title };
}

const UNMATCHED_SHOWN = 20;

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * `/admin/purchases` (the mockup's 充值与订阅): two tabs as links, 交易
 * (default) and Plan 订阅, each with its own figures, filters and CSV; the
 * transactions also have the period, the chart and, when there are any,
 * the Paddle payments that credited nothing. Read-only: refunds happen in
 * Paddle.
 */
export default async function PurchasesPage({ searchParams }: Props) {
  const administrator = await requireAdministrator();
  const { t, locale } = await serverMessages();
  const c = t.consolePayouts;
  const p = t.consoleUsers.purchases;
  const l = t.console.list;
  const view = purchasesView(await searchParams);
  const subscriptions = view.tab === 'subscriptions';
  const [subscriptionRows, purchaseRows, counts, trend, unmatched] = await Promise.all([
    subscriptions ? listSubscriptions(administrator, view) : null,
    subscriptions ? null : listPurchases(administrator, view),
    purchaseCounts(administrator),
    subscriptions ? null : purchaseTrend(administrator, view),
    /* Paddle events that credited nothing (review M5); shown only when there are some. */
    subscriptions ? null : unmatchedBillingEvents(UNMATCHED_SHOWN),
  ]);
  const data = (subscriptionRows ?? purchaseRows)!;
  const current = { ...view, page: data.page };
  const href = (changes: Record<string, string | number | null>) => listHref('/admin/purchases', current, changes);
  // A page past the end (rows went away, a stale link) lands on the last page's canonical URL.
  if (data.page !== view.page) redirect(href({}));
  const n = (value: number) => formatNumber(value, locale);
  const filtered = Boolean(view.q) || view.status !== 'all' || view.kind !== 'all' || view.period !== 'all' || view.sort !== 'newest';
  const resetHref = listHref('/admin/purchases', { tab: view.tab, size: view.size, metric: view.metric });
  const back = encodeURIComponent(href({}));
  const period: [string, string][] = [['all', l.allTime], ['7', l.last7], ['30', l.last30], ['90', l.last90]];
  const person = (row: { userId: string; name: string; email: string }) => (
    <Person key="user" name={row.name} email={row.email} href={`/admin/users/${row.userId}?tab=purchases&from=${back}`} />
  );
  const card = (label: string, value: number, status: string) => ({ label, value: n(value), href: href({ status }), active: view.status === status, title: fill(l.filterBy, { label }) });
  const mono = (value: string | null) => (value ? <Clip value={value} className="cn-mono" /> : '—');

  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <ConsolePage>
        <PageHead title={p.title} lede={subscriptions ? undefined : p.lede} />
        <ConsoleTabs
          label={p.tabs.label}
          tabs={(['transactions', 'subscriptions'] as const).map((tab) => ({ label: p.tabs[tab], href: listHref('/admin/purchases', { size: view.size }, { tab }), active: view.tab === tab }))}
        />
        <SummaryCards
          label={c.summary}
          items={
            subscriptions
              ? [card(p.cards.active, counts.subscriptions.active, 'active'), card(p.cards.cancelled, counts.subscriptions.cancelled, 'cancelled'), card(p.cards.expired, counts.subscriptions.expired, 'expired')]
              : [
                  { label: p.cards.total, value: n(counts.purchases.total), href: resetHref, active: !filtered, title: c.clear.records },
                  card(p.cards.paid, counts.purchases.paid, 'paid'),
                  card(p.cards.refunded, counts.purchases.refunded, 'refunded'),
                  card(p.cards.chargeback, counts.purchases.chargeback, 'chargeback'),
                ]
          }
        />
        {trend && (
          <>
            <ConsolePeriodControls filter={financeFilter(view)} id="admin-finance-period" />
            <FinanceChart kind="purchases" trend={trend} metric={view.metric} metricHrefs={{ amount: href({ metric: 'amount' }), count: href({ metric: 'count' }) }} />
          </>
        )}
        <RecordSection>
          <ListFilters
            q={view.q}
            placeholder={subscriptions ? p.searchSubscriptions : p.search}
            defaults={{ status: 'all', kind: 'all', period: 'all', sort: 'newest', size: '20' }}
            resetHref={resetHref}
            filtered={filtered}
            exportHref={csvHref('/api/admin/purchases', view)}
            selects={
              subscriptions
                ? [
                    { name: 'status', label: l.status, aria: c.aria.status, value: view.status, options: [['all', p.allKinds], ...SUBSCRIPTION_STATUSES.map((s) => [s, p.subscriptionStatus[s]] as [string, string])] },
                    { name: 'period', label: l.time, aria: c.aria.period, value: view.period, options: period },
                    { name: 'sort', label: l.sort, aria: c.aria.sort, value: view.sort, options: [['newest', l.newest], ['oldest', l.oldest]] },
                  ]
                : [
                    { name: 'status', label: l.status, aria: c.aria.status, value: view.status, options: [['all', p.allKinds], ...PURCHASE_STATUSES.map((s) => [s, p.status[s]] as [string, string])] },
                    { name: 'kind', label: p.filters.kind, aria: c.aria.kind, value: view.kind, options: [['all', p.allKinds], ['plan', p.kinds.plan], ['pack', p.kinds.pack]] },
                    {
                      name: 'sort',
                      label: l.sort,
                      aria: c.aria.sort,
                      value: view.sort,
                      options: [['newest', l.newest], ['oldest', l.oldest], ['amount-high', l.amountHigh], ['amount-low', l.amountLow]],
                    },
                  ]
            }
          >
            {!subscriptions && <input type="hidden" name="period" value={view.period} />}
          </ListFilters>
          {subscriptionRows ? (
            <RecordsTable
              t={t}
              actions
              label={l.tableRegion}
              empty={l.emptyBody}
              widths={[1.4, 1.1, 1, 0.8, 0.7, 0.6]}
              head={[p.subscriptionColumns.user, p.subscriptionColumns.subscription, p.subscriptionColumns.status, p.subscriptionColumns.planRemaining, p.subscriptionColumns.periodEnd, '']}
              rows={subscriptionRows.items.map((row) => [
                person(row),
                mono(row.paddleSubscriptionId),
                <Fragment key="status">
                  <Tag tone={row.status === 'active' ? 'green' : row.status === 'cancelled' ? 'orange' : 'grey'}>{p.subscriptionStatus[row.status]}</Tag>
                  {row.status === 'active' && row.cancelAtPeriodEnd && <Subline>{p.renewalOffNote}</Subline>}
                </Fragment>,
                n(row.planRemaining),
                row.currentPeriodEnd ? formatDay(row.currentPeriodEnd) : '—',
                <OpenLink key="action" href={`/admin/users/${row.userId}?tab=purchases&from=${back}`}>
                  {p.userDetail}
                </OpenLink>,
              ])}
            />
          ) : (
            <RecordsTable
              t={t}
              actions
              label={l.tableRegion}
              empty={l.emptyBody}
              widths={[1.3, 0.5, 0.9, 1.1, 0.7, 0.7, 0.8, 0.5]}
              head={[p.columns.user, p.columns.typeAmount, p.columns.amount, p.columns.transaction, p.columns.credits, p.columns.statusTime, p.columns.time, '']}
              rows={(purchaseRows?.items ?? []).map((row) => [
                person(row),
                <Fragment key="type">
                  {p.kinds[row.kind]}
                  {row.quantity > 1 && ` ${fill(p.quantity, { n: row.quantity })}`}
                </Fragment>,
                <Fragment key="amount">
                  {row.currency === 'USD' ? formatCentsUsd(row.amountMinor) : `${(row.amountMinor / 100).toFixed(2)} ${row.currency}`}
                  {row.earnedMinor > 0 && <Subline><span title={fill(p.earned, { usd: formatCentsUsd(row.earnedMinor), credits: n(row.earnedCredits) })}>{fill(p.earnedShort, { usd: formatCentsUsd(row.earnedMinor) })}</span></Subline>}
                </Fragment>,
                mono(row.paddleTransactionId),
                <Fragment key="credits">
                  {n(row.credits)}
                  {row.reversedCredits > 0 && <Subline>{fill(p.reversed, { n: n(row.reversedCredits) })}</Subline>}
                </Fragment>,
                <Tag key="status" tone={row.status === 'paid' ? 'green' : row.status === 'refunded' ? 'orange' : 'red'}>
                  {p.status[row.status]}
                </Tag>,
                formatDay(row.createdAt),
                <OpenLink key="action" href={`/admin/purchases/${row.id}?from=${back}`} prefetch={false}>
                  {p.transaction}
                </OpenLink>,
              ])}
            />
          )}
          <LinkPager t={t} page={data.page} total={data.total} size={data.size} href={(page) => href({ page })} />
        </RecordSection>
        {unmatched && unmatched.total > 0 && (
          <DetailSection title={fill(p.unmatched.title, { n: n(unmatched.total) })}>
            <RecordsTable
              label={fill(p.unmatched.title, { n: n(unmatched.total) })}
              empty={l.empty}
              widths={[1.2, 1.1, 1, 0.6, 0.7]}
              head={[p.unmatched.columns.event, p.unmatched.columns.transaction, p.unmatched.columns.prices, p.unmatched.columns.user, p.unmatched.columns.received]}
              rows={unmatched.items.map((row) => [
                row.eventType,
                mono(row.transactionId),
                row.priceIds.length ? <span key="prices" className="cn-mono">{row.priceIds.join(', ')}</span> : '—',
                row.userId ? <OpenLink key="user" href={`/admin/users/${row.userId}?tab=purchases&from=${back}`}>{row.userId.slice(0, 8)}</OpenLink> : '—',
                shortTime(row.receivedAt),
              ])}
            />
            <Fine>
              {p.unmatched.lede}
              {unmatched.total > unmatched.items.length && ` ${fill(p.unmatched.more, { shown: n(unmatched.items.length), n: n(unmatched.total) })}`}
            </Fine>
          </DetailSection>
        )}
      </ConsolePage>
    </I18nScope>
  );
}
