import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { param } from '@/lib/domain/list';
import { tronscanTxUrl } from '@/lib/domain/payouts';
import { payoutDetail } from '@/lib/services/payouts';
import { serverMessages } from '@/i18n/server';
import { fill, formatNumber } from '@/i18n/format';
import { OpenLink, PageHead } from '@/components/admin/list-kit';
import { ConsolePage, ConsoleTopbar } from '@/components/admin/console-topbar';
import { centsUsd, creditsUsd, KycStatusTag, PayoutStatusTag, shortDay, shortTime } from '@/components/admin/payout-kit';
import { PayoutPayment, PayoutReview } from '@/components/admin/payout-forms';
import { FundingMaturityCard, FundingPayersCard, FundingSourcesCard, FundingSummaryCard } from '@/components/admin/payout-funding';
import type { Administrator } from '@/lib/services/admin';
import { payoutFunding } from '@/lib/services/payout-funding';
import { payoutRewards } from '@/lib/services/bounty-takedown';
import { BountyRewardsCard } from '@/components/admin/bounty-payout-rewards';
import { Note } from '@/components/ui/kit/parts';
import { Fine, KeyValues, Panel } from '@/components/ui/kit/records';
import './cn-money.css';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The way back: the review queue, the history or a user page (with their filters). */
function backTo(raw: string): string {
  return /^\/admin\/(payouts|payout-history|users)(?:[/?]|$)/.test(raw) ? raw : '/admin/payouts';
}

/**
 * `/admin/payouts/[id]` and `/admin/payouts/[id]/payment` (the mockup's
 * payout, payout-pay and pay-done states): a pending request is reviewed on
 * the first, an approved one is paid or failed on the second (each
 * redirects to the other when the status calls for it), and a finished one
 * is read-only on both. Where the money came from, the payers, the sources
 * and the applicant's earnings follow every state.
 */
export async function PayoutDetailPage({ administrator, id, payment, query }: { administrator: Administrator; id: string; payment: boolean; query: Record<string, string | string[] | undefined> }) {
  if (!UUID.test(id)) notFound();
  const { t, locale } = await serverMessages();
  const data = await payoutDetail(id);
  if (!data) notFound();
  const { payout, user, kyc } = data;
  const from = backTo(param(query, 'from'));
  const suffix = from !== '/admin/payouts' ? `?from=${encodeURIComponent(from)}` : '';
  if (payout.status === 'pending' && payment) redirect(`/admin/payouts/${id}${suffix}`);
  if (payout.status === 'approved' && !payment) redirect(`/admin/payouts/${id}/payment${suffix}`);
  const [funding, rewards] = await Promise.all([payoutFunding(administrator, id, user.id, Number(param(query, 'payers')) || 1), payoutRewards(id)]);
  const d = t.consolePayouts.payoutDetail;
  const n = (value: number) => formatNumber(value, locale);
  const finished = payout.status !== 'pending' && payout.status !== 'approved';
  const self = encodeURIComponent(`/admin/payouts/${id}${payment ? '/payment' : ''}${suffix}`);
  const crumb = from.startsWith('/admin/payout-history') ? t.console.nav['payout-history'] : from.startsWith('/admin/users') ? t.console.nav.users : t.console.nav.payouts;
  const usdt = payout.method === 'usdt';
  const payee = { name: user.name, to: usdt ? payout.destination : `PayPal ${payout.paypalEmail ?? ''}` };
  const amount = creditsUsd(payout.credits);
  /* Why approving is not possible now, most basic reason first (the service's `approvable`); paying needs `payable` only. */
  const blocked = data.approvable
    ? undefined
    : !usdt && payout.kyc !== 'verified'
      ? d.blocked.kyc
      : user.role === 'official'
        ? d.blocked.official
        : user.disabled
          ? d.blocked.disabled
          : user.debt > 0
            ? fill(d.blocked.debt, { credits: n(user.debt) })
            : data.rewardClawedBack
              ? d.blocked.rewardClawedBack
              : d.blocked.bountyBanned;
  /* The user has since changed where they are paid; this request still goes where it was made to. */
  const paypalChanged = finished
    ? undefined
    : usdt
      ? user.usdtAddress && user.usdtAddress !== payout.walletAddress
        ? fill(d.walletChanged, { address: user.usdtAddress })
        : undefined
      : user.paypalEmail && user.paypalEmail !== payout.paypalEmail
        ? fill(d.paypalChanged, { email: user.paypalEmail })
        : undefined;
  /* USDT needs no identity check: a name from an unverified record would read as one. */
  const legalName = usdt && payout.kyc !== 'verified' ? null : kyc?.legalName;
  const identity = [legalName, payout.taxForm ? fill(d.taxValue, { form: payout.taxForm }) : null].filter(Boolean).join(' · ') || '—';
  const kycLink = kyc && <OpenLink href={`/admin/kyc/${kyc.id}?from=${self}`}>{d.viewKyc}</OpenLink>;
  const who = (name: string | null, at: Date | null) => `${name ?? '—'} · ${shortTime(at)}`;
  const wrap = (value: string | null) => (value ? <span className="cn-money-wrap">{value}</span> : '—');

  // The step in progress: review while pending, payment once approved.
  const steps = [d.steps.submitted, d.steps.review, d.steps.payment].map((label, index) => {
    const current = payout.status === 'pending' ? 1 : 2;
    return (
      <span key={label} className={index < current ? 'is-ok' : index === current ? 'is-on' : undefined} aria-current={index === current ? 'step' : undefined}>
        <b>{index < current ? '✓' : index + 1}</b>
        {label}
      </span>
    );
  });

  const applicant = (
    <Panel title={payment || finished ? d.applicant : d.identity} actions={kycLink}>
      <KeyValues
        items={[
          ...(payment || finished ? ([[d.tax, identity]] as const) : []),
          [d.kycStatus, usdt ? t.consolePayouts.payouts.kycWaived : <KycStatusTag key="kyc" t={t} status={payout.kyc} />],
          ...(payment || finished ? [] : ([[d.tax, identity]] as const)),
          ...((usdt
            ? [
                [d.method, d.usdtNetwork],
                [d.wallet, <span key="wallet" className="cn-mono cn-money-wrap">{payout.walletAddress}</span>],
              ]
            : [[d.paypal, payout.paypalEmail ?? '—']]) as [ReactNode, ReactNode][]),
          [payment || finished ? d.owed : d.debt, user.debt > 0 ? fill(d.debtValue, { credits: n(user.debt) }) : '0'],
          [d.accountState, user.disabled ? d.accountDisabled : d.accountActive],
        ]}
      />
      {payment && paypalChanged && <Note tone="warn">{paypalChanged}</Note>}
    </Panel>
  );

  const result: [ReactNode, ReactNode][] =
    payout.status === 'paid'
      ? [
          [d.reviewerTime, who(payout.reviewer, payout.reviewedAt)],
          [d.reviewNote, wrap(payout.reviewNote)],
          [d.netPaid, payout.paidCents !== null ? centsUsd(payout.paidCents) : '—'],
          [d.feeLabel, payout.feeCredits !== null ? creditsUsd(payout.feeCredits) : '—'],
          usdt
            ? [
                d.txHash,
                payout.txHash ? (
                  <a key="hash" className="cn-mono cn-money-wrap" href={tronscanTxUrl(payout.txHash)} target="_blank" rel="noopener noreferrer">
                    {payout.txHash}
                  </a>
                ) : (
                  '—'
                ),
              ]
            : [d.transfer, payout.transferId ? <span className="cn-mono">{payout.transferId}</span> : '—'],
          [d.resolverTime, who(payout.resolver, payout.resolvedAt)],
        ]
      : payout.status === 'rejected'
        ? [
            [d.reviewerTime, who(payout.reviewer, payout.reviewedAt)],
            [d.rejectReason, wrap(payout.reviewNote)],
            [d.returned, `${n(payout.credits)} credits`],
          ]
        : [
            [d.reviewerTime, who(payout.reviewer, payout.reviewedAt)],
            [d.resolverTime, who(payout.resolver, payout.resolvedAt)],
            [d.failureReason, wrap(payout.failureReason)],
            [d.returned, `${n(payout.credits)} credits`],
          ];

  /* The mockup draws the funding summary only beside the review; the payment and finished pages keep it, last. */
  const fundingParts = (
    <>
      {rewards.length > 0 && <BountyRewardsCard t={t} locale={locale} rewards={rewards} open={!finished} />}
      <FundingPayersCard
        t={t}
        locale={locale}
        data={funding}
        back={self}
        pageHref={(page) => `/admin/payouts/${id}${payment ? '/payment' : ''}?${new URLSearchParams({ ...(suffix ? { from } : {}), payers: String(page) })}`}
      />
      <div className="cn-2">
        <FundingSourcesCard t={t} locale={locale} data={funding} />
        <FundingMaturityCard t={t} locale={locale} data={funding} />
      </div>
      {(payment || finished) && <FundingSummaryCard t={t} locale={locale} data={funding} />}
    </>
  );

  return (
    <ConsolePage>
      <ConsoleTopbar crumbs={[{ label: t.console.nav.home, href: '/admin/overview' }, { label: crumb, href: from }, { label: user.name }]} />
      {finished ? (
        <>
          <PageHead
            title={
              <>
                {d.doneTitle} <PayoutStatusTag t={t} status={payout.status} />
              </>
            }
            lede={`${user.name} · ${amount} · ${n(payout.credits)} credits`}
          />
          <div className="cn-2">
            <Panel title={d.result}>
              <KeyValues items={result} />
              <Fine>{payout.status === 'paid' ? d.paidNote : d.releasedNote}</Fine>
            </Panel>
            {applicant}
          </div>
          {fundingParts}
        </>
      ) : (
        <>
          <PageHead
            title={
              <>
                {user.name} · {amount} <PayoutStatusTag t={t} status={payout.status} />
              </>
            }
            lede={
              payment
                ? [fill(d.requestedShort, { date: shortDay(payout.createdAt, locale) }), payout.reviewedAt ? fill(d.approvedBy, { who: payout.reviewer ?? '—', date: shortDay(payout.reviewedAt, locale) }) : null].filter(Boolean).join(' · ')
                : fill(d.requestedOn, { date: shortDay(payout.createdAt, locale), credits: n(payout.credits) })
            }
          />
          <div className="cn-steps">{steps}</div>
          {payment ? (
            <>
              {!data.payable && (
                <Note tone="warn" role="status">
                  {data.rewardClawedBack ? d.blocked.rewardClawedBack : d.paymentPaused}
                </Note>
              )}
              {data.payable && user.bountyBanned && (
                <Note tone="warn" role="status">
                  {d.blocked.bountyBannedApproved}
                </Note>
              )}
              <div className="cn-2">
                <PayoutPayment id={payout.id} credits={payout.credits} payee={payee} allowed={data.payable} usdt={usdt} />
                {applicant}
              </div>
            </>
          ) : (
            <div className="cn-2">
              <FundingSummaryCard t={t} locale={locale} data={funding} />
              <div className="cn-stack">
                {applicant}
                <PayoutReview id={payout.id} credits={payout.credits} payee={payee} allowed={data.approvable} blocked={blocked} notice={paypalChanged} paymentHref={`/admin/payouts/${payout.id}/payment${suffix}`} />
              </div>
            </div>
          )}
          {fundingParts}
        </>
      )}
    </ConsolePage>
  );
}
