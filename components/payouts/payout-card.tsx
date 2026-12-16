import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import type { ReactNode } from 'react';
import { EARNED_MATURITY_DAYS } from '@/lib/constants';
import { formatCentsUsd, formatCreditsUsd as usd, maskWalletAddress, tronscanTxUrl } from '@/lib/domain/payouts';
import { submissionClosed } from '@/lib/domain/kyc';
import { kycOverview } from '@/lib/services/kyc';
import { payoutOverview, type PayoutRow } from '@/lib/services/payouts';
import { serverMessages } from '@/i18n/server';
import { fill, formatDate, formatDateTime, formatNumber, formatShortDate } from '@/i18n/format';
import { PaypalButton, RequestPayoutButton, UsdtButton } from '@/components/payouts/payout-dialogs';
import { OfficialNotice } from '@/components/settings/role-tab';
import { Row, Section } from '@/components/account/parts';
import { Icon, type IconName } from '@/components/ui/icons';
import { Badge, Button, buttonClass, Note, StateCard } from '@/components/ui/kit/parts';
import { StepList } from '@/components/ui/kit/bounty';
import '@/components/billing/billing.css';

/**
 * The billing tab's 收款卡 (prototype manual-kyc.js `userCard`): identity
 * (PayPal's gate), the PayPal address (after verification; a change starts
 * seven days without PayPal payouts), the USDT (TRC20) address (no identity
 * needed; setting it starts seven days without USDT payouts), the
 * withdrawable earnings and the request, the payout in progress in three
 * steps, and the history beside it. Official accounts see their notice
 * instead.
 */
export async function PayoutCard({ userId }: { userId: string }) {
  const { t, locale } = await serverMessages();
  const c = t.payouts.card;
  const [overview, identity] = await Promise.all([payoutOverview(userId), kycOverview(userId)]);
  const n = (value: number) => formatNumber(value, locale);
  if (overview.official) return <OfficialNotice t={t} />;
  const { stage, stages, kyc, open } = overview;
  const verified = kyc === 'verified';
  /* Submissions are closed and this user would have to submit: no way to the form is offered. */
  const closed = submissionClosed(identity);
  /* v48 acPayout: one sentence per state (已通过 when verified); the record, its dates and any feedback are behind 查看 on the identity page. */
  const detail = closed
    ? t.payouts.identity.closed.title
    : { verified: t.payouts.kyc.status.verified, none: c.identityNone, pending: c.identityPending, rejected: c.identityRejected, reset: c.identityReset }[kyc];
  const blocked =
    stage === 'review' || stage === 'payment'
      ? c.blocked.payout_open
      : stage === 'bounty_banned'
        ? c.blocked.bounty_banned
        : stage === 'hold' && overview.paypalHoldUntil
          ? fill(c.blocked.hold, { date: formatDate(overview.paypalHoldUntil, locale) })
          : stage === 'wallet_hold' && overview.usdtHoldUntil
            ? fill(c.blocked.walletHold, { date: formatDate(overview.usdtHoldUntil, locale) })
            : stage === 'paypal' || stage === 'wallet' || stage === 'identity_pending' || stage === 'identity_required'
              ? c.blocked.method
              : stage === 'threshold'
                ? fill(c.blocked.threshold, { min: n(overview.minimum), usd: usd(overview.minimum) })
                : '';
  const paypalBody = overview.paypalEmail
    ? [maskEmail(overview.paypalEmail), overview.paypalHoldUntil ? fill(c.holdUntil, { date: formatDate(overview.paypalHoldUntil, locale) }) : null].filter(Boolean).join(' · ')
    : c.paypalHint;
  const usdtBody = overview.usdtAddress
    ? [`TRC20 · ${maskWalletAddress(overview.usdtAddress)}`, overview.usdtHoldUntil ? fill(c.holdUntil, { date: formatDate(overview.usdtHoldUntil, locale) }) : null].filter(Boolean).join(' · ')
    : c.usdtHint;
  const iso = (date: Date | null) => (date ? new Date(date).toISOString() : null);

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
          <Step icon={verified ? 'check' : 'shield'} title={c.identityStep} body={detail}>
            {identityAction}
          </Step>
          {/* Masked here (v47); the full address is shown only where it is changed. */}
          <Step icon={overview.paypalEmail ? 'check' : 'wallet'} title={c.paypal} body={paypalBody}>
            {verified && <PaypalButton email={overview.paypalEmail} disabled={false} />}
          </Step>
          <Step icon={overview.usdtAddress ? 'check' : 'wallet'} title={c.usdt} body={usdtBody}>
            <UsdtButton address={overview.usdtAddress} />
          </Step>
        </div>

        <div className="acct-withdraw">
          <div>
            <span className="ui-small">{c.available}</span>
            <strong className="ui-num">{usd(overview.withdrawable)}</strong>
            <small className="bill-credits">{n(overview.withdrawable)} credits</small>
          </div>
          <RequestPayoutButton
            withdrawable={overview.withdrawable}
            minimum={overview.minimum}
            enabled={stage === 'eligible'}
            methods={{
              paypal: { stage: stages.paypal, destination: overview.paypalEmail ? maskEmail(overview.paypalEmail) : null, holdUntil: iso(overview.paypalHoldUntil) },
              usdt: { stage: stages.usdt, destination: overview.usdtAddress ? `TRC20 · ${maskWalletAddress(overview.usdtAddress)}` : null, holdUntil: iso(overview.usdtHoldUntil) },
            }}
          />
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
        {/* While identity submissions are closed, its own note already says how to set up a method. */}
        {blocked && !(closed && blocked === c.blocked.method) && (
          <Note tone="warn" icon={stage === 'bounty_banned' ? 'ban' : 'clock'}>
            {blocked}
          </Note>
        )}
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
              const net = payout.status === 'paid' && payout.paidCents !== null ? fill(c.net, { paid: formatCentsUsd(payout.paidCents), fee: usd(payout.feeCredits ?? 0) }) : null;
              /* A USDT payment's hash links to Tronscan, shortened on the line; PayPal's transfer id is shown as it is. */
              const reference =
                net && payout.method === 'usdt' && payout.txHash ? (
                  <>
                    {' · '}
                    {c.txHash}{' '}
                    <a href={tronscanTxUrl(payout.txHash)} target="_blank" rel="noopener noreferrer" className="is-mono" title={payout.txHash}>
                      {`${payout.txHash.slice(0, 8)}…${payout.txHash.slice(-8)}`}
                    </a>
                  </>
                ) : net ? (
                  ` · ${fill(c.transfer, { id: payout.transferId ?? '—' })}`
                ) : null;
              const outcome =
                net
                  ? net
                  : payout.status === 'rejected'
                    ? payout.reviewNote
                    : payout.status === 'failed'
                      ? payout.failureReason
                      : null;
              return (
                <Row
                  key={payout.id}
                  title={
                    <>
                      <strong>{usd(payout.credits)}</strong> <span className="acct-fine">{payout.method === 'usdt' ? c.methodUsdt : c.methodPaypal}</span>
                    </>
                  }
                  note={
                    <p>
                      <time dateTime={new Date(payout.createdAt).toISOString()} title={formatDateTime(payout.createdAt, locale)}>
                        {formatShortDate(payout.createdAt, Date.now(), locale)}
                      </time>
                      {outcome && ` · ${outcome}`}
                      {reference}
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

/** `lin.wei@example.com` → `lin•••@example.com`: enough to recognise the address, not to read it off the screen. */
export function maskEmail(email: string) {
  const at = email.lastIndexOf('@');
  if (at < 1) return '•••';
  return `${email.slice(0, Math.min(3, at - 1) || 1)}•••${email.slice(at)}`;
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
          {/* v47 `po-m`: 「$62.40 · 11 月 30 日」/ "$62.40 · 30 Nov", the short date the history rows use. */}
          {usd(payout.credits)} · {formatShortDate(payout.createdAt, Date.now(), locale)}
        </span>
      </p>
      <StepList numbered steps={c.steps.map((step, index) => ({ label: step.title, note: step.body, state: index < current ? 'done' : index === current ? 'active' : 'todo' }))} />
    </div>
  );
}

/** v47 history tones: paid ok, rejected err; a failed transfer (credits returned, try again) and anything still under way are warn. */
export function payoutTone(status: PayoutRow['status']): 'ok' | 'err' | 'warn' {
  return status === 'paid' ? 'ok' : status === 'rejected' ? 'err' : 'warn';
}

function PayoutStateTag({ status, label }: { status: PayoutRow['status']; label: string }) {
  return <Badge tone={payoutTone(status)}>{label}</Badge>;
}
