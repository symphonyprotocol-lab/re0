'use client';

import { useId, type ReactNode } from 'react';
import { consentText, type EarnedOffer, type Totals } from '@/components/checkout/order';
import { Promotion } from '@/components/site/price';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Badge, Button, buttonClass, Checkbox, Field, Input, Note } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatUsd } from '@/i18n/format';
import { PACK } from '@/lib/constants';
import { creditsFor } from '@/lib/domain/billing';
import type { PriceView } from '@/lib/domain/pricing';

export type Phase = 'idle' | 'creating' | 'open' | 'closed' | 'completed';

export interface CheckoutSummaryProps {
  kind: 'plan' | 'pack';
  price: PriceView;
  quantity: number;
  totals: Totals;
  signedIn: boolean;
  planActive: boolean;
  /** Payments are set up on this server. */
  paymentsOn: boolean;
  /** Paddle.js has loaded. */
  ready: boolean;
  phase: Phase;
  error: string | null;
  consent: boolean;
  earned: EarnedOffer | null;
  useEarned: boolean;
  earnedInput: string;
  canReopen: boolean;
  onQuantity: (value: number) => void;
  onConsent: (on: boolean) => void;
  onUseEarned: (on: boolean) => void;
  onEarnedInput: (value: string) => void;
  onEarnedBlur: () => void;
  onConfirm: () => void;
  onReopen: () => void;
}

function Line({ label, total = false, children }: { label: ReactNode; total?: boolean; children: ReactNode }) {
  return (
    <div className={`buy-line${total ? ' is-total' : ''}`}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The order as it stands and its one button. It only shows what it is given (checkout-panel.tsx). */
export function CheckoutSummary(props: CheckoutSummaryProps) {
  const { kind, price, quantity, totals, signedIn, planActive, paymentsOn, ready, phase, error, consent, earned } = props;
  const { t, locale } = useI18n();
  const c = t.site.checkout;
  const names = t.publicPages.checkout;
  const id = useId();
  const n = (value: number) => formatNumber(value, locale);
  const money = (minor: number) => formatUsd(minor, locale);
  const working = phase === 'creating' || phase === 'open';
  const locked = kind === 'pack' && signedIn && !planActive;
  const alreadyPlan = kind === 'plan' && planActive;
  return (
    <section className="buy-summary" aria-labelledby={`${id}-name`}>
      <p className="pub-eyebrow">{c.summary}</p>
      <div className="buy-product">
        <h2 id={`${id}-name`}>{kind === 'plan' ? names.planName : names.packName}</h2>
        <Badge tone="info">{kind === 'plan' ? c.monthly : c.oneTime}</Badge>
        <b>{money(totals.subtotal)}</b>
      </div>
      <p className="pub-fine">{fill(kind === 'plan' ? c.planBody : c.packBody, { credits: n(price.credits) })}</p>
      <Promotion price={price} kind={kind} locale={locale} labels={t.site.prices} />
      {kind === 'pack' && (
        <Field id="pack-quantity" label={c.quantity}>
          <select id="pack-quantity" className="ui-input" value={quantity} disabled={working} onChange={(event) => props.onQuantity(Number(event.target.value))}>
            {Array.from({ length: PACK.maxQuantity }, (_, index) => index + 1).map((value) => (
              <option key={value} value={value}>
                {fill(c.packs, { n: value })}
              </option>
            ))}
          </select>
        </Field>
      )}
      <dl className="buy-lines">
        <Line label={c.subtotal}>{money(totals.subtotal)}</Line>
        {!totals.paidByEarned && <Line label={c.taxes}>{c.taxesNote}</Line>}
      </dl>
      {earned && signedIn && !locked && !alreadyPlan && <PayWithEarned {...props} earned={earned} working={working} />}
      <dl className="buy-lines">
        {totals.earnedMinor > 0 && <Line label={fill(c.earned.line, { credits: n(totals.earnedCredits) })}>−{money(totals.earnedMinor)}</Line>}
        <Line total label={totals.earnedMinor > 0 ? c.earned.payNow : c.total}>
          {money(totals.payMinor)}
        </Line>
        <Line label="Credits">
          {n(creditsFor({ kind, quantity }, price.credits))}
          {kind === 'plan' ? ` / ${c.perCycle}` : ''}
        </Line>
      </dl>

      {locked ? (
        <>
          <Note tone="warn" icon="lock">
            {c.locked}
          </Note>
          <Link href="/checkout?kind=plan" className={buttonClass('primary')}>
            {c.subscribeFirst}
            <Icon name="arrow" className="" />
          </Link>
        </>
      ) : alreadyPlan ? (
        <Link href="/settings?tab=balance" className={buttonClass('primary')}>
          {c.hasPlan}
          <Icon name="arrow" className="" />
        </Link>
      ) : (
        <>
          {/* A link in the label opens its page and leaves the box as it is. */}
          <Checkbox className="buy-consent" checked={consent} disabled={!signedIn || !paymentsOn || working} onChange={(event) => props.onConsent(event.target.checked)}>
            <LegalLinks text={consentText(kind, totals, c, locale)} terms={c.terms} privacy={c.privacy} />
          </Checkbox>
          {!paymentsOn && signedIn && (
            <Note tone="err" icon="alert" role="alert">
              {c.errors.payments_unavailable}
            </Note>
          )}
          {error && (
            <Note tone="err" icon="alert" role="alert">
              {error}{' '}
              {error === c.errors.renewal_pending && <Link href="/settings?tab=balance">{names.balance}</Link>}
            </Note>
          )}
          {phase === 'closed' && (
            <Note tone="warn" icon="alert" role="status">
              {c.closed}
            </Note>
          )}
          <Pay {...props} />
        </>
      )}
      {/* Earned paying for all of it never opens Paddle. */}
      {!totals.paidByEarned && (
        <p className="buy-secure">
          <Icon name="lock" className="" />
          {c.secure}
        </p>
      )}
    </section>
  );
}

/** The consent's words, with the terms and the privacy policy as links where the words name them. */
function LegalLinks({ text, terms, privacy }: { text: string; terms: string; privacy: string }) {
  const parts = text.split(new RegExp(`(${[terms, privacy].map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`));
  return parts.map((part, index) =>
    part === terms || part === privacy ? (
      <Link key={index} href={part === terms ? '/legal/terms' : '/legal/privacy'} className="ui-link" target="_blank">
        {part}
      </Link>
    ) : (
      part
    ),
  );
}

/** Earned credits toward this order: what there is, whether to use it, and how much. */
function PayWithEarned({ kind, totals, earned, useEarned, earnedInput, working, onUseEarned, onEarnedInput, onEarnedBlur }: CheckoutSummaryProps & { earned: EarnedOffer; working: boolean }) {
  const { t, locale } = useI18n();
  const e = t.site.checkout.earned;
  const money = (minor: number) => formatUsd(minor, locale);
  const maturing = earned.maturing ?? 0;
  const about = totals.paidByEarned ? (kind === 'plan' ? e.planFull : e.packFull) : kind === 'plan' ? e.planOnce : '';
  return (
    <div className="buy-earned">
      {totals.maxEarnedMinor > 0 ? (
        <Checkbox
          id="checkout-use-earned"
          checked={useEarned}
          disabled={working}
          onChange={(event) => onUseEarned(event.target.checked)}
          note={fill(e.available, { credits: formatNumber(earned.deductible, locale), usd: money(Math.floor(earned.deductible / earned.creditsPerCent)) })}
        >
          {e.toggle}
        </Checkbox>
      ) : (
        <Checkbox checked={false} disabled note={e.none}>
          {e.toggle}
        </Checkbox>
      )}
      {totals.maxEarnedMinor > 0 || maturing > 0 ? (
      <p className="pub-fine">
        {e.maturedOnly}
        {maturing > 0 ? (
          <>
            {fill(e.maturingConvert, { n: formatNumber(maturing, locale) })}{' '}
            <Link href="/settings?tab=balance" className="ui-link">
              {e.convertLink}
            </Link>
          </>
        ) : (
          e.maturedEnd
        )}
      </p>
      ) : (
        <Link href="/settings?tab=balance" className="ui-link">
          {e.convertLink}
          <Icon name="arrow" className="" />
        </Link>
      )}
      {useEarned && totals.maxEarnedMinor > 0 && (
        <>
          <Field id="checkout-earned-amount" label={e.amount}>
            <Input id="checkout-earned-amount" inputMode="decimal" autoComplete="off" value={earnedInput} disabled={working} onChange={(event) => onEarnedInput(event.target.value)} onBlur={onEarnedBlur} />
          </Field>
          {totals.adjusted && (
            <p className="pub-fine" role="status">
              {fill(e.leaveMin, { min: money(earned.minChargeMinor) })}
            </p>
          )}
          {about && <p className="pub-fine">{about}</p>}
        </>
      )}
    </div>
  );
}

/** The one button, by what it would do now; after paying, where the buyer is being taken. */
function Pay({ totals, signedIn, paymentsOn, ready, phase, canReopen, onConfirm, onReopen }: CheckoutSummaryProps) {
  const { t } = useI18n();
  const c = t.site.checkout;
  const { paidByEarned } = totals;
  if (phase === 'completed') {
    return (
      <div className="ui-note is-ok" role="status">
        <i className="ui-spinner" aria-hidden="true" />
        <span>{paidByEarned ? c.earned.done : c.completed}</span>
      </div>
    );
  }
  if (phase === 'closed' && canReopen) {
    return (
      <Button look="primary" onClick={onReopen}>
        {c.reopen}
        <Icon name="arrow" className="" />
      </Button>
    );
  }
  const working = phase === 'creating' || phase === 'open';
  const loading = signedIn && paymentsOn && !ready;
  const label = paidByEarned ? (phase === 'creating' ? c.earned.paying : c.earned.payWithEarned) : working ? c.opening : loading ? c.loading : c.confirm;
  return (
    <Button look="primary" icon="wallet" busy={working || (!paidByEarned && loading)} disabled={!signedIn || !paymentsOn || (!paidByEarned && !ready)} onClick={onConfirm}>
      {label}
    </Button>
  );
}
