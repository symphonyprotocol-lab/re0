import { currentPricing } from '@/lib/services/pricing';
import { ProductPrice, PromotionNotice } from '@/components/site/product-price';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { billingSummary } from '@/lib/services/billing';
import { serverMessages } from '@/i18n/server';
import { fill, formatDate, formatNumber, formatUsd } from '@/i18n/format';
import { ArrivalNotice } from '@/components/billing/arrival';
import { RenewalControl } from '@/components/billing/renewal';
import { RedeemCard } from '@/components/billing/redeem-card';
import { ConvertEarned } from '@/components/billing/convert-earned';
import { earnedSettings } from '@/lib/services/earned';
import { PayoutCard } from '@/components/payouts/payout-card';
import { Perks, Section } from '@/components/account/parts';
import { ScrollToHash } from '@/components/account/scroll-to-hash';
import { Badge, Button, buttonClass, Note } from '@/components/ui/kit/parts';

/** Current balances, subscriptions, purchases, and payout management. */
export async function BalanceTab({ userId, query }: { userId: string; query: Record<string, string | undefined> }) {
  const { t, locale } = await serverMessages();
  const b = t.billing;
  const [summary, prices, earnedRules] = await Promise.all([billingSummary(userId), currentPricing(), earnedSettings()]);
  const earned = summary.earned;
  const plan = summary.plan;
  const periodEnd = plan.periodEnd ? formatDate(plan.periodEnd, locale) : '';
  const redeemed = plan.source === 'redeemed';
  const redeemedUntil = plan.redeemedUntil ? formatDate(plan.redeemedUntil, locale) : '';
  /* A redeemed Plan in force or waiting: no subscribing until it ends (checkout refuses it too). */
  const redeemedHeld = redeemed || Boolean(plan.redeemedNext);
  const arriving = typeof query.checkout === 'string' && /^txn_[a-z0-9]{10,64}$/.test(query.checkout) ? query.checkout : null;
  const n = (value: number) => formatNumber(value, locale);
  return (
    <>
      {arriving && <ArrivalNotice transactionId={arriving} />}
      <section className="ui-card acct-total" aria-labelledby="billing-total-label">
        <p className="ui-small" id="billing-total-label">
          {b.total.label}
        </p>
        <p className="acct-total-number">
          <strong className="ui-num">{n(summary.total)}</strong> <span>credits</span>
        </p>
        {summary.buckets.welcome > 0 && <p className="ui-small">{fill(b.total.includesWelcome, { n: n(summary.buckets.welcome) })}</p>}
        {!summary.official && <p className="ui-small">{b.total.spendNote}</p>}
      </section>
      <ul className={`acct-buckets${summary.official ? ' is-three' : ''}`} aria-label={b.total.buckets}>
        <li>
          <p className="acct-bucket-name">
            {b.total.plan.label}
            <Badge tone={plan.active ? (plan.cancelAtPeriodEnd ? 'warn' : 'info') : undefined}>
              {plan.active ? (redeemed ? (plan.paidWithEarned ? b.total.plan.earned : b.total.plan.redeemed) : plan.cancelAtPeriodEnd ? b.total.plan.ending : b.total.plan.monthly) : b.total.plan.inactive}
            </Badge>
          </p>
          <strong>{n(summary.buckets.plan)}</strong>
          <small>{plan.active ? fill(b.total.plan.expires, { date: periodEnd }) : fill(b.total.plan.idle, { credits: n(prices.plan.credits) })}</small>
        </li>
        <li>
          <p className="acct-bucket-name">{b.total.welcome.label}</p>
          <strong>{n(summary.buckets.welcome)}</strong>
          <small>{b.total.welcome.note}</small>
        </li>
        <li>
          <p className="acct-bucket-name">{b.total.pack.label}</p>
          <strong>{n(summary.buckets.pack)}</strong>
          <small>{b.total.pack.note}</small>
        </li>
        {!summary.official && (
          <li className="is-earned">
            <p className="acct-bucket-name">{b.total.earned.label}</p>
            <strong>{n(summary.buckets.earned)}</strong>
            <small>{b.total.earned.note}</small>
          </li>
        )}
      </ul>
      {!summary.official && (earned.total > 0 || earned.checkoutHeld > 0) && (
        <Section title={t.account.earned}>
          <dl className="acct-sums">
            {earned.total > 0 && (
              <>
                <dt>{b.total.earned.withdrawable}</dt>
                <dd>{n(earned.withdrawable)}</dd>
                {earned.maturing > 0 && (
                  <>
                    <dt>
                      {b.total.earned.maturing}
                      {earned.nextMaturesAt && (
                        <small>
                          {fill(b.total.earned.nextMaturing, { n: n(earned.nextMaturing), date: formatDate(earned.nextMaturesAt, locale) })}
                          {earned.laterMaturing > 0 && ` · ${fill(b.total.earned.laterMaturing, { k: n(earned.laterMaturing) })}`}
                        </small>
                      )}
                    </dt>
                    <dd>{n(earned.maturing)}</dd>
                  </>
                )}
                {earned.locked > 0 && (
                  <>
                    <dt>{b.total.earned.locked}</dt>
                    <dd>{n(earned.locked)}</dd>
                  </>
                )}
                {earned.invite > 0 && (
                  <>
                    <dt>{b.total.earned.invite}</dt>
                    <dd>{n(earned.invite)}</dd>
                  </>
                )}
              </>
            )}
            {earned.checkoutHeld > 0 && (
              <>
                <dt>{b.total.earned.checkoutHeld}</dt>
                <dd>{n(earned.checkoutHeld)}</dd>
              </>
            )}
          </dl>
          <div className="acct-acts">
            <ConvertEarned
              earned={earned.total}
              withdrawable={earned.withdrawable}
              maturing={earned.maturing}
              locked={earned.locked}
              rateBp={earnedRules.convertRateBp}
              minimum={earnedRules.convertMinCredits}
              enabled={earnedRules.convertEnabled}
            />
          </div>
        </Section>
      )}
      {summary.refundDebt > 0 && <Note tone="warn">{fill(b.debt.refund, { n: n(summary.refundDebt) })}</Note>}
      {summary.usageDebt > 0 && <Note tone="warn">{fill(b.debt.usage, { n: n(summary.usageDebt) })}</Note>}
      <div className="acct-pair">
        <Section
          title={b.plan.title}
          aside={
            <Badge tone={plan.active ? 'info' : undefined}>{plan.active ? (redeemed ? (plan.paidWithEarned ? b.plan.earned : b.plan.redeemed) : plan.cancelAtPeriodEnd ? b.plan.cancelling : b.plan.current) : b.plan.start}</Badge>
          }
        >
          {plan.active && <p className="ui-small">{b.plan.offerPrice}</p>}
          <p className="acct-price">
            <ProductPrice price={prices.plan} kind="plan" locale={locale} labels={t.site.prices} /> <small>/ {b.plan.per}</small>
          </p>
          <div className="acct-promo">
            <PromotionNotice price={prices.plan} kind="plan" locale={locale} labels={t.site.prices} />
          </div>
          <p>{fill(b.plan.perCycle, { credits: n(prices.plan.credits) })}</p>
          <Perks items={[b.plan.perk1, b.plan.perk2, b.plan.perk3]} />
          {plan.active && (
            <p className="ui-small">{redeemed ? fill(plan.paidWithEarned ? b.plan.earnedUntil : b.plan.redeemedUntil, { date: redeemedUntil }) : fill(plan.cancelAtPeriodEnd ? b.plan.ends : b.plan.renews, { date: periodEnd })}</p>
          )}
          {plan.redeemedNext && (
            <p className="ui-small">{fill(b.plan.redeemedNext, { date: formatDate(plan.redeemedNext, locale), until: redeemedUntil })}</p>
          )}
          <div className="acct-acts is-end">
            {plan.active && !redeemed && plan.cancelAtPeriodEnd && plan.redeemedNext ? (
              /* A redeemed Plan follows this paid period: renewing would overlap it, and the API refuses it. */
              <p className="ui-small">{b.plan.resumeBlocked}</p>
            ) : plan.active && !redeemed ? (
              <RenewalControl cancelAtPeriodEnd={plan.cancelAtPeriodEnd} periodEndLabel={periodEnd} />
            ) : redeemedHeld ? (
              <p className="ui-small">{plan.paidWithEarned ? b.plan.earnedLater : b.plan.redeemedLater}</p>
            ) : (
              <Link href="/checkout?kind=plan" className={buttonClass('primary')}>
                {fill(b.plan.subscribe, { price: formatUsd(prices.plan.effectivePriceMinor, locale) })}
              </Link>
            )}
          </div>
        </Section>
        <Section title={b.pack.title} aside={<Badge>{b.pack.tag}</Badge>}>
          <p className="acct-price">
            <ProductPrice price={prices.pack} kind="pack" locale={locale} labels={t.site.prices} /> <small>/ {b.pack.per}</small>
          </p>
          <div className="acct-promo">
            <PromotionNotice price={prices.pack} kind="pack" locale={locale} labels={t.site.prices} />
          </div>
          <p>{fill(b.pack.perPack, { credits: n(prices.pack.credits) })}</p>
          <Perks items={[b.pack.perk1, b.pack.perk2, b.pack.perk3]} />
          <div className="acct-acts is-end">
            {plan.active ? (
              <Link href="/checkout?kind=pack" className={buttonClass('primary')}>
                {fill(b.pack.buy, { price: formatUsd(prices.pack.effectivePriceMinor, locale) })}
              </Link>
            ) : (
              <Button icon="lock" disabled>
                {b.pack.locked}
              </Button>
            )}
          </div>
        </Section>
      </div>
      <RedeemCard initialCode={typeof query.code === 'string' ? query.code.slice(0, 60) : ''} />
      <Note>{b.info}</Note>
      <h2 id="payouts" className="ui-h2 acct-payouts">
        {t.payouts.card.heading}
      </h2>
      <PayoutCard userId={userId} />
      <ScrollToHash />
    </>
  );
}
