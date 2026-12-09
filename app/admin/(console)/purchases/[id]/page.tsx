import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { notFound } from 'next/navigation';
import { Fragment, type ReactNode } from 'react';
import { param } from '@/lib/domain/list';
import { purchaseDetail } from '@/lib/services/admin-purchases';
import { formatCentsUsd } from '@/lib/domain/payouts';
import { serverMessages } from '@/i18n/server';
import { fill, formatNumber } from '@/i18n/format';
import { Clip, DetailSection, Fields, PageHead, RecordsTable, Tag } from '@/components/admin/list-kit';
import { ConsolePage, ConsoleTopbar } from '@/components/admin/console-topbar';
import { shortTime } from '@/components/admin/payout-kit';
import { Note } from '@/components/ui/kit/parts';
import { CodeBlock, Fine } from '@/components/ui/kit/records';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleUsers.purchases.detail.title };
}

function backTo(raw: string): string {
  return /^\/admin\/(purchases|users)(?:[/?]|$)/.test(raw) ? raw : '/admin/purchases';
}

/** What a webhook did, in the colour of its effect: credits in green, credits taken back in orange or red. */
function outcomeTone(outcome: string): 'green' | 'orange' | 'red' | 'grey' {
  if (/chargeback/i.test(outcome)) return 'red';
  if (/refund|revers/i.test(outcome)) return 'orange';
  if (/credit|grant|paid/i.test(outcome)) return 'green';
  return 'grey';
}

/**
 * `/admin/purchases/[id]` (the mockup's 交易详情), read-only: the payment,
 * its grant, the debts it caused, the ledger rows and every Paddle
 * notification about it ("Webhook 冲回结果"). The stored notifications are
 * part of the page, so every load with any is a recorded view.
 */
export default async function PurchaseDetailPage({ params, searchParams }: Props) {
  const administrator = await requireAdministrator();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const query = await searchParams;
  const { t, locale } = await serverMessages();
  /* One call per render: it records the view. */
  const data = await purchaseDetail(administrator, id);
  if (!data) notFound();
  const p = t.consoleUsers.purchases;
  const d = p.detail;
  const { purchase, grant, entries, events, debts } = data;
  const from = backTo(param(query, 'from'));
  const self = `/admin/purchases/${id}${from !== '/admin/purchases' ? `?from=${encodeURIComponent(from)}` : ''}`;
  const n = (value: number) => formatNumber(value, locale);
  const signed = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${n(Math.abs(value))}`;
  const day = (value: Date | null | undefined) => (value ? shortTime(value).replace(/ \d\d:\d\d$/, '') : '—');
  const paid = purchase.currency === 'USD' ? formatCentsUsd(purchase.amountMinor) : `${(purchase.amountMinor / 100).toFixed(2)} ${purchase.currency}`;
  const amount = purchase.earnedMinor > 0 ? `${paid} · ${fill(p.earned, { usd: formatCentsUsd(purchase.earnedMinor), credits: n(purchase.earnedCredits) })}` : paid;
  const mono = (value: string) => <span className="cn-mono">{value}</span>;

  return (
    <ConsolePage>
      <ConsoleTopbar
        crumbs={[
          { label: t.console.nav.home, href: '/admin/overview' },
          { label: from.startsWith('/admin/users') ? t.console.nav.users : p.title, href: from },
          { label: data.name },
        ]}
      />
      <PageHead title={d.title} lede={data.name} />
      <Note tone="info">{d.refundNote}</Note>
      <DetailSection title={d.record}>
        <Fields
          items={[
            [d.transaction, purchase.paddleTransactionId ? mono(purchase.paddleTransactionId) : '—'],
            [d.status, <Tag key="status" tone={purchase.status === 'paid' ? 'green' : purchase.status === 'refunded' ? 'grey' : 'red'}>{p.status[purchase.status]}</Tag>],
            [d.created, shortTime(purchase.createdAt)],
            [
              d.user,
              <Link key="user" className="cn-money-link" href={`/admin/users/${purchase.userId}?tab=purchases&from=${encodeURIComponent(self)}`}>
                {data.name} · {data.email}
              </Link>,
            ],
            [d.type, `${p.kinds[purchase.kind]} × ${n(purchase.quantity)}`],
            [d.amount, amount],
            [d.credits, n(purchase.credits)],
            [d.reversed, n(purchase.reversedCredits)],
            ...(purchase.paddleSubscriptionId ? [[d.subscription, mono(purchase.paddleSubscriptionId)] as [ReactNode, ReactNode]] : []),
            ...(purchase.kind === 'plan' ? [[d.period, purchase.periodStart && purchase.periodEnd ? `${day(purchase.periodStart)} – ${day(purchase.periodEnd)}` : '—'] as [ReactNode, ReactNode]] : []),
          ]}
        />
      </DetailSection>

      <div className="cn-2">
        <DetailSection title={d.grant}>
          {grant ? (
            <Fields
              items={[
                [d.grantAmount, n(grant.amount)],
                [d.remaining, n(grant.remaining)],
                [d.expires, grant.expiresAt ? day(grant.expiresAt) : d.never],
              ]}
            />
          ) : (
            <Fine>{d.noGrant}</Fine>
          )}
        </DetailSection>
        <DetailSection title={d.debts}>
          {debts.length === 0 ? (
            <Fine>{d.noDebts}</Fine>
          ) : (
            debts.map((debt, index) => (
              <Fields
                key={index}
                items={[
                  ...(debts.length > 1 ? [[d.debtColumns.created, shortTime(debt.createdAt)] as [ReactNode, ReactNode]] : []),
                  [d.debtColumns.amount, n(debt.amount)],
                  [d.debtColumns.remaining, n(debt.remaining)],
                  [d.debtColumns.cleared, debt.clearedAt ? shortTime(debt.clearedAt) : d.notCleared],
                ]}
              />
            ))
          )}
        </DetailSection>
      </div>

      <DetailSection title={d.ledger}>
        <RecordsTable
          label={d.ledger}
          empty={d.noLedger}
          widths={[1.3, 0.7, 1, 0.9]}
          head={[d.ledgerColumns.item, d.ledgerColumns.delta, d.ledgerColumns.note, d.ledgerColumns.time]}
          rows={entries.map((entry) => [
            /* The credit itself names what was bought, as the mockup's 充值到账 · Pack. */
            `${t.billing.reasons[entry.reason] ?? entry.reason}${entry.delta > 0 && entry.reason === 'purchase' ? ` · ${p.kinds[purchase.kind]}` : ''}`,
            signed(entry.delta),
            <Clip key="note" value={entry.note || null} />,
            shortTime(entry.createdAt),
          ])}
        />
      </DetailSection>

      <DetailSection title={d.webhook}>
        <Fine>{d.webhookHint}</Fine>
        {events.length === 0 ? (
          <Fine>{d.noEvents}</Fine>
        ) : (
          events.map((event) => (
            <Fragment key={event.id}>
              <p className="cn-money-event">
                <b>{event.eventType}</b> <Tag tone={outcomeTone(event.outcome)}>{event.outcome}</Tag> <small title={`${d.eventColumns.occurred} ${shortTime(event.occurredAt)}`}>{shortTime(event.receivedAt)}</small>
              </p>
              <CodeBlock
                summary={
                  <>
                    {d.payload} · <span className="cn-mono">{event.id}</span>
                  </>
                }
              >
                {JSON.stringify(event.payload, null, 2)}
              </CodeBlock>
            </Fragment>
          ))
        )}
      </DetailSection>
    </ConsolePage>
  );
}
