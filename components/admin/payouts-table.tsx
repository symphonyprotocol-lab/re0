import { Fragment } from 'react';
import type { PayoutListItem } from '@/lib/services/payouts';
import type { Messages } from '@/i18n';
import type { Locale } from '@/i18n/locale';
import { formatDay } from '@/i18n/format';
import { Clip, OpenLink, Person, RecordsTable, Subline } from '@/components/admin/list-kit';
import { centsUsd, creditsUsd, KycStatusTag, PayoutStatusTag } from '@/components/admin/payout-kit';
import { FundingSummaryLine } from '@/components/admin/payout-funding';
import type { FundingLine } from '@/lib/services/payout-funding';

/** Where a payout opens: an approved one on its payment page (prototype `detailPath`). */
export function payoutHref(row: Pick<PayoutListItem, 'id' | 'status'>, back: string): string {
  return `/admin/payouts/${row.id}${row.status === 'approved' ? '/payment' : ''}?from=${back}`;
}

/**
 * The rows of 提现审核 and 提现记录, as the mockup draws each list. With
 * `funding` (the review queue): applicant and where the money came from,
 * requested, KYC, PayPal, status. Without it (the history): applicant,
 * requested, net paid, identity / tax / PayPal, status (who handled it and
 * the transfer or reason on hover), day. Each row opens the payout.
 */
export function PayoutsTable({ t, items, back, empty, funding }: { t: Messages; locale: Locale; items: PayoutListItem[]; back: string; empty?: string; funding?: Map<string, FundingLine> }) {
  const p = t.consolePayouts.payouts;
  const l = t.console.list;
  const person = (row: PayoutListItem) => <Person name={row.name} href={`/admin/users/${row.userId}?tab=payouts&from=${back}`} />;
  const open = (row: PayoutListItem) => (
    <OpenLink key="action" href={payoutHref(row, back)}>
      {row.status === 'pending' ? p.reviewAction : row.status === 'approved' ? p.payAction : p.details}
    </OpenLink>
  );
  if (funding)
    return (
      <RecordsTable
        t={t}
        actions
        label={l.tableRegion}
        empty={empty ?? l.emptyBody}
        widths={[1.6, 0.7, 0.9, 1.1, 0.8, 0.8]}
        head={[p.columns.applicant, p.columns.amount, p.columns.kyc, p.columns.email, p.columns.status, '']}
        rows={items.map((row) => [
          <Fragment key="applicant">
            {person(row)}
            <FundingSummaryLine t={t} line={funding.get(row.id)} />
          </Fragment>,
          creditsUsd(row.credits),
          row.method === 'usdt' ? <span key="kyc">{p.kycWaived}</span> : <KycStatusTag key="kyc" t={t} status={row.kyc} prefixed />,
          <Clip key="email" value={row.destination} />,
          <PayoutStatusTag key="status" t={t} status={row.status} />,
          open(row),
        ])}
      />
    );
  return (
    <RecordsTable
      t={t}
      actions
      label={l.tableRegion}
      empty={empty ?? l.emptyBody}
      widths={[1.3, 0.7, 0.7, 1.2, 0.8, 0.8, 0.5]}
      head={[p.columns.applicant, p.columns.amount, p.columns.net, p.columns.identity, p.columns.status, p.columns.time, '']}
      rows={items.map((row) => {
        const note = row.transferId ?? row.txHash ?? row.failureReason ?? row.reviewNote;
        const who = row.resolver ?? row.reviewer;
        return [
          person(row),
          creditsUsd(row.credits),
          row.status === 'paid' && row.paidCents !== null ? centsUsd(row.paidCents) : '—',
          <Fragment key="identity">
            <span className="cn-money-inline">
              {row.method === 'usdt' ? p.kycWaived : <KycStatusTag t={t} status={row.kyc} prefixed />}
              {row.taxForm}
            </span>
            <Subline>
              <Clip value={row.destination} />
            </Subline>
          </Fragment>,
          /* Who handled it and the transfer id or reason, on hover: the mockup keeps each row to one line. */
          <span key="status" title={[who, note].filter(Boolean).join(' · ') || undefined}>
            <PayoutStatusTag t={t} status={row.status} />
          </span>,
          formatDay(row.createdAt),
          open(row),
        ];
      })}
    />
  );
}
