import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import type { ReactNode } from 'react';
import { EARNED_MATURITY_DAYS } from '@/lib/constants';
import { formatCentsUsd, formatCreditsUsd as usd } from '@/lib/domain/payouts';
import { submissionClosed } from '@/lib/domain/kyc';
import { kycOverview } from '@/lib/services/kyc';
import { payoutOverview, type PayoutRow } from '@/lib/services/payouts';
import { serverMessages } from '@/i18n/server';
import { fill, formatDate, formatDateTime, formatNumber, formatShortDate } from '@/i18n/format';
import { PaypalButton, RequestPayoutButton } from '@/components/payouts/payout-dialogs';
import { OfficialNotice } from '@/components/settings/role-tab';
import { Row, Section } from '@/components/account/parts';
import { Icon, type IconName } from '@/components/ui/icons';
import { Badge, Button, buttonClass, Note, StateCard } from '@/components/ui/kit/parts';
import '@/components/billing/billing.css';

/**
 * The billing tab's 收款卡 (prototype manual-kyc.js `userCard`): identity
 * (the gate), the PayPal address (after verification; a change starts seven
 * days without payouts), the withdrawable earnings and the request, the
 * payout in progress in three steps, and the history beside it. Official
 * accounts see their notice instead.
 */
export async function PayoutCard({ userId }: { userId: string }) {
  const { t, locale } = await serverMessages();
  const c = t.payouts.card;
  const [overview, identity] = await Promise.all([payoutOverview(userId), kycOverview(userId)]);
  const n = (value: number) => formatNumber(value, locale);
  if (overview.official) return <OfficialNotice t={t} />;
  const { stage, kyc, open } = overview;
  const record = identity.record;
  const verified = kyc === 'verified';
  /* Submissions are closed and this user would have to submit: no way to the form is offered. */
  const closed = submissionClosed(identity);
  const detail = closed ? t.payouts.identity.closed.title : verified ? c.identityVerified : kyc === 'pending' ? c.identityPending : kyc === 'rejected' ? c.identityRejected : kyc === 'reset' ? c.identityReset : c.identityNone;
  const blocked =
    stage === 'review' || stage === 'payment'
      ? c.blocked.payout_open
      : stage === 'hold' && overview.paypalHoldUntil
        ? fill(c.blocked.hold, { date: formatDate(overview.paypalHoldUntil, locale) })
        : stage === 'paypal'
          ? c.blocked.paypal
          : stage === 'threshold'
            ? fill(c.blocked.threshold, { min: n(overview.minimum), usd: usd(overview.minimum) })
            : '';
  const feedback = record?.reason && (kyc === 'rejected' || kyc === 'reset') ? record.reason : null;

  /* The two steps as v47 draws them (acPayout `step`): a coral icon, done or not, and the step's one action. */
  const identityAction = verified ? (
    <Link href="/settings/identity" className={buttonClass('secondary', { small: true })}>
      {c.view}
    </Link>
  ) : closed ? (
    kyc === 'none' ? (
      <Badge>{c.closedTag}</Badge>
    ) : (
      <Link href="/settings/identity" className={buttonClass('secondary', { small: true })}>
        {c.viewStatus}
      </Link>
    )
  ) : kyc === 'pending' ? (
    <Button look="white" small disabled>
      {c.pending}
    </Button>
  ) : (
    <Link href="/settings/identity" className={buttonClass('primary', { small: true })}>
      {kyc === 'rejected' || kyc === 'reset' ? c.resubmit : c.submit}
    </Link>
  );

  return (
    <>
      <Section title={c.title} className="acct-payout">
        <Badge tone="info">{c.tag}</Badge>
        {overview.minimumOverride && <p className="acct-fine">{`${fill(c.lede, { min: n(overview.minimum), usd: usd(overview.minimum) })} ${c.ownMinimum}`}</p>}

        <div>
          <Step icon={verified ? 'check' : 'shield'} title={c.identity} body={detail}>
            {identityAction}
          </Step>
          {feedback && (
            <div className="acct-quote">
              <strong>{c.feedback}</strong>
              <p className="acct-pre">{feedback}</p>
            </div>
          )}
          {record && (kyc === 'pending' || kyc === 'verified') && (
            <p className="ui-small acct-record">
              {[record.legalName, record.country, record.documentKind ? t.payouts.kyc.kinds[record.documentKind] : null].filter(Boolean).join(' · ')}
              <br />
              {verified && record.decidedAt
                ? fill(c.metaReviewed, { submitted: formatDate(record.createdAt, locale), reviewed: formatDate(record.decidedAt, locale) })
                : fill(c.meta, { submitted: formatDate(record.createdAt, locale) })}
            </p>
          )}

          <Step icon={overview.paypalEmail ? 'check' : 'wallet'} title={c.paypal} body={overview.paypalEmail ?? c.paypalHint}>
            {verified && <PaypalButton email={overview.paypalEmail} disabled={false} />}
          </Step>
        </div>

        <Note icon="shield">{c.privacy}</Note>
        <div className="acct-withdraw">
          <div>
            <span className="ui-small">{c.available}</span>
            <strong className="ui-num">{usd(overview.withdrawable)}</strong>
            <small className="bill-credits">{n(overview.withdrawable)} credits</small>
          </div>
          {verified ? (
            <RequestPayoutButton withdrawable={overview.withdrawable} minimum={overview.minimum} email={overview.paypalEmail} enabled={stage === 'eligible'} />
          ) : closed ? (
            <Button look="white" disabled>{c.closedTag}</Button>
          ) : (
            <Button look="primary" icon="wallet" disabled>
              {c.request}
            </Button>
          )}
        </div>
        {closed && <Note tone="warn">{kyc === 'none' ? t.payouts.identity.closed.none : t.payouts.identity.closed.resubmit}</Note>}
        {(overview.maturing > 0 || overview.locked > 0) && (
          <p className="acct-fine">
            {overview.maturing > 0 && overview.nextMaturesAt && (
              <>
                {fill(c.maturing, { amount: usd(overview.maturing), days: String(EARNED_MATURITY_DAYS), next: usd(overview.nextMaturing), date: formatShortDate(overview.nextMaturesAt, Date.now(), locale) })}
                {overview.locked > 0 && <br />}
              </>
            )}
            {overview.locked > 0 && fill(c.locked, { amount: usd(overview.locked) })}
          </p>
        )}
        {blocked && verified && <Note tone="warn" icon="clock">{blocked}</Note>}
        {open && <Progress t={t} locale={locale} payout={open} />}
        <p className="acct-fine">{c.flow}</p>
      </Section>

      <Section title={c.historyTitle}>
        {overview.history.length === 0 ? (
          <StateCard icon="wallet" title={c.historyEmpty} body={closed ? c.historyEmptyClosed : c.historyEmptyBody} />
        ) : (
          /* Each payout in one line (v47 dz-row): the amount, then its day and what happened to it. */
          <div>
            {overview.history.map((payout) => {
              const outcome =
                payout.status === 'paid' && payout.paidCents !== null
                  ? `${fill(c.net, { paid: formatCentsUsd(payout.paidCents), fee: usd(payout.feeCredits ?? 0) })} · ${fill(c.transfer, { id: payout.transferId ?? '—' })}`
                  : payout.status === 'rejected'
                    ? payout.reviewNote
                    : payout.status === 'failed'
                      ? payout.failureReason
                      : null;
              return (
                <Row
                  key={payout.id}
                  title={<strong>{usd(payout.credits)}</strong>}
                  note={
                    <p>
                      <time dateTime={new Date(payout.createdAt).toISOString()} title={formatDateTime(payout.createdAt, locale)}>
                        {formatShortDate(payout.createdAt, Date.now(), locale)}
                      </time>
                      {outcome && ` · ${outcome}`}
                    </p>
                  }
                >
                  <PayoutStateTag status={payout.status} label={c.status[payout.status]} />
                </Row>
              );
            })}
          </div>
        )}
      </Section>
    </>
  );
}

function Step({ icon, title, body, children }: { icon: IconName; title: string; body: string; children: ReactNode }) {
  return (
    <Row coral icon={<Icon name={icon} className="" />} title={<strong>{title}</strong>} note={<p>{body}</p>}>
      {children}
    </Row>
  );
}

/** The payout in progress in three steps (8.2: the prototype shows none). */
function Progress({ t, locale, payout }: { t: Awaited<ReturnType<typeof serverMessages>>['t']; locale: 'zh' | 'en'; payout: PayoutRow }) {
  const c = t.payouts.card;
  const current = payout.status === 'pending' ? 1 : 2;
  return (
    <div className="acct-progress">
      <p>
        <strong>{c.progress}</strong>
        <span>
          {usd(payout.credits)} · {formatDate(payout.createdAt, locale)}
        </span>
      </p>
      <ol>
        {c.steps.map((step, index) => (
          <li key={step.title} className={index < current ? 'is-done' : index === current ? 'is-now' : ''} aria-current={index === current ? 'step' : undefined}>
            <span className={`acct-row-icon${index < current ? ' is-done' : ''}`}>{index < current ? <Icon name="check" className="" /> : index + 1}</span>
            <strong>{step.title}</strong>
            <small>{step.body}</small>
          </li>
        ))}
      </ol>
    </div>
  );
}

function PayoutStateTag({ status, label }: { status: PayoutRow['status']; label: string }) {
  return <Badge tone={status === 'paid' ? 'ok' : status === 'failed' || status === 'rejected' ? 'err' : 'warn'}>{label}</Badge>;
}
