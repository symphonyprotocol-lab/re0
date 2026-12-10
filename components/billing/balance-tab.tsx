import { currentPricing } from '@/lib/services/pricing';
import { ProductPrice, PromotionNotice } from '@/components/site/product-price';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { billingSummary } from '@/lib/services/billing';
import { serverMessages } from '@/i18n/server';
import { fill, formatNumber, formatShortDate, formatUsd } from '@/i18n/format';
import { ArrivalNotice } from '@/components/billing/arrival';
import { RenewalControl } from '@/components/billing/renewal';
import { ConvertEarned } from '@/components/billing/convert-earned';
import { earnedSettings } from '@/lib/services/earned';
import { rewardsHeld } from '@/lib/services/my-bounties';
import { textIn } from '@/components/bounties/words';
import { Section } from '@/components/account/parts';
import { Icon } from '@/components/ui/icons';
import './billing.css';
import { MovedParts } from '@/components/account/moved-parts';
import { Badge, Button, buttonClass, Note } from '@/components/ui/kit/parts';

/** A product's rules, each after a coral tick (v47 `.brules`). */
function Rules({ items }: { items: string[] }) {
  return (
    <ul className="bill-rules">
      {items.map((item) => (
        <li key={item}>
          <Icon name="check" className="" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Current balances, subscriptions, purchases, and payout management (v47 余额):
 * the total with what a credit is worth, the four buckets, the Earned strip
 * with its conversion, then Plan and Pack with their price in the heading.
 */
export async function BalanceTab({ userId, query }: { userId: string; query: Record<string, string | undefined> }) {
  const { t, locale } = await serverMessages();
  const b = t.billing;
  const [summary, prices, earnedRules, rewards] = await Promise.all([billingSummary(userId), currentPricing(), earnedSettings(), rewardsHeld(userId)]);
  const earned = summary.earned;
  const plan = summary.plan;
  const now = Date.now();
  const periodEnd = plan.periodEnd ? formatShortDate(plan.periodEnd, now, locale) : '';
  const redeemed = plan.source === 'redeemed';
  const redeemedUntil = plan.redeemedUntil ? formatShortDate(plan.redeemedUntil, now, locale) : '';
  /* A redeemed Plan in force or waiting: no subscribing until it ends (checkout refuses it too). */
  const redeemedHeld = redeemed || Boolean(plan.redeemedNext);
  const arriving = typeof query.checkout === 'string' && /^txn_[a-z0-9]{10,64}$/.test(query.checkout) ? query.checkout : null;
  const n = (value: number) => formatNumber(value, locale);
  return (
    <>
      {arriving && <ArrivalNotice transactionId={arriving} />}
      <section className="bill-total" aria-labelledby="billing-total-label">
        <div>
          <span id="billing-total-label">{b.total.label}</span>
          <b className="ui-num">{n(summary.total)}</b>
          <small>{[summary.buckets.welcome > 0 && fill(b.total.includesWelcome, { n: n(summary.buckets.welcome) }), !summary.official && b.total.spendNote].filter(Boolean).join(' · ')}</small>
        </div>
        <span className="bill-fine">{b.total.rate}</span>
      </section>
      <ul className={`bill-buckets${summary.official ? ' is-three' : ''}`} aria-label={b.total.buckets}>
        <li>
          <p className="bill-bucket-name">
            {b.total.plan.label}
            <Badge tone={plan.active ? (plan.cancelAtPeriodEnd ? 'warn' : 'info') : undefined}>
              {plan.active ? (redeemed ? (plan.paidWithEarned ? b.total.plan.earned : b.total.plan.redeemed) : plan.cancelAtPeriodEnd ? b.total.plan.ending : b.total.plan.monthly) : b.total.plan.inactive}
            </Badge>
          </p>
          <strong>{n(summary.buckets.plan)}</strong>
          <small>{plan.active ? fill(b.total.plan.expires, { date: periodEnd }) : fill(b.total.plan.idle, { credits: n(prices.plan.credits) })}</small>
        </li>
        <li>
          <p className="bill-bucket-name">{b.total.welcome.label}</p>
          <strong>{n(summary.buckets.welcome)}</strong>
          <small>{b.total.welcome.note}</small>
        </li>
        <li>
          <p className="bill-bucket-name">{b.total.pack.label}</p>
          <strong>{n(summary.buckets.pack)}</strong>
          <small>{b.total.pack.note}</small>
        </li>
        {!summary.official && (
          <li className="is-earned">
            <p className="bill-bucket-name">
              {b.total.earned.label}
              <Badge tone="ok">{b.total.earned.tag}</Badge>
            </p>
            <strong>{n(summary.buckets.earned)}</strong>
            {/* v47: with a bounty reward in it, the card says that in place of its usual note. */}
            <small>{rewards.amount > 0 ? fill(b.total.earned.bounty, { n: n(rewards.amount), titles: rewards.titles.map((title) => textIn(title, locale)).join(locale === 'zh' ? '、' : ', ') }) : b.total.earned.note}</small>
          </li>
        )}
      </ul>
      {!summary.official && (earned.total > 0 || earned.checkoutHeld > 0) && (
        <section className="bill-earned" aria-label={t.account.earned}>
          {earned.total > 0 && (
            <>
              <div>
                <span>{b.total.earned.withdrawable}</span>
                <b>{n(earned.withdrawable)}</b>
              </div>
              <div>
                <span>{b.total.earned.maturing}</span>
                <b>
                  {n(earned.maturing)}
                  {earned.maturing > 0 && earned.nextMaturesAt && ` · ${fill(b.total.earned.maturesOn, { date: formatShortDate(earned.nextMaturesAt, now, locale) })}`}
                </b>
              </div>
              <div>
                <span>{b.total.earned.locked}</span>
                <b>{n(earned.locked)}</b>
              </div>
              <div>
                <span>{b.total.earned.invite}</span>
                <b>{n(earned.invite)}</b>
              </div>
            </>
          )}
          {earned.checkoutHeld > 0 && (
            <div>
              <span>{b.total.earned.checkoutHeld}</span>
              <b>{n(earned.checkoutHeld)}</b>
            </div>
          )}
          <ConvertEarned
            earned={earned.total}
            withdrawable={earned.withdrawable}
            maturing={earned.maturing}
            locked={earned.locked}
            rateBp={earnedRules.convertRateBp}
            minimum={earnedRules.convertMinCredits}
            enabled={earnedRules.convertEnabled}
          />
        </section>
      )}
      {summary.refundDebt > 0 && (
        <Note tone="warn" icon="alert">
          {fill(b.debt.refund, { n: n(summary.refundDebt) })}
        </Note>
      )}
      {summary.usageDebt > 0 && (
        <Note tone="warn" icon="alert">
          {fill(b.debt.usage, { n: n(summary.usageDebt) })}
        </Note>
      )}
      <div className="bill-pair">
        <Section
          className="bill-product"
          title={
            /* One span: the heading is a flex row, and its gap would split the price from its period. */
            <span>
              Plan · <ProductPrice price={prices.plan} kind="plan" locale="en" labels={t.site.prices} /> / {b.plan.per}
            </span>
          }
        >
          <p className="bill-tag">
            <Badge tone={plan.active ? 'info' : 'mute'}>{plan.active ? (redeemed ? (plan.paidWithEarned ? b.plan.earned : b.plan.redeemed) : plan.cancelAtPeriodEnd ? b.plan.cancelling : b.plan.current) : b.plan.start}</Badge>
          </p>
          {plan.active && <p className="bill-fine">{b.plan.offerPrice}</p>}
          <PromotionNotice price={prices.plan} kind="plan" locale={locale} labels={t.site.prices} />
          <p className="bill-fine">{fill(b.plan.perCycle, { credits: n(prices.plan.credits) })}</p>
          <Rules items={[b.plan.perk2, b.plan.perk3]} />
          {plan.active && (
            <p className="bill-fine">{redeemed ? fill(plan.paidWithEarned ? b.plan.earnedUntil : b.plan.redeemedUntil, { date: redeemedUntil }) : fill(plan.cancelAtPeriodEnd ? b.plan.ends : b.plan.renews, { date: periodEnd })}</p>
          )}
          {plan.redeemedNext && <p className="bill-fine">{fill(b.plan.redeemedNext, { date: formatShortDate(plan.redeemedNext, now, locale), until: redeemedUntil })}</p>}
          <div className="bill-acts">
            {plan.active && !redeemed && plan.cancelAtPeriodEnd && plan.redeemedNext ? (
              /* A redeemed Plan follows this paid period: renewing would overlap it, and the API refuses it. */
              <p className="bill-fine">{b.plan.resumeBlocked}</p>
            ) : plan.active && !redeemed ? (
              <RenewalControl cancelAtPeriodEnd={plan.cancelAtPeriodEnd} periodEndLabel={periodEnd} />
            ) : redeemedHeld ? (
              <p className="bill-fine">{plan.paidWithEarned ? b.plan.earnedLater : b.plan.redeemedLater}</p>
            ) : (
              <Link href="/checkout?kind=plan" className={buttonClass('primary', { small: true })}>
                {fill(b.plan.subscribe, { price: formatUsd(prices.plan.effectivePriceMinor, 'en') })}
              </Link>
            )}
          </div>
        </Section>
        <Section
          className="bill-product"
          title={
            <span>
              Pack · <ProductPrice price={prices.pack} kind="pack" locale="en" labels={t.site.prices} />
            </span>
          }
        >
          <p className="bill-tag">
            <Badge tone="mute">{b.pack.tag}</Badge>
          </p>
          <PromotionNotice price={prices.pack} kind="pack" locale={locale} labels={t.site.prices} />
          <p className="bill-fine">{fill(b.pack.perPack, { credits: n(prices.pack.credits) })}</p>
          <Rules items={[b.pack.perk1, b.pack.perk3]} />
          <div className="bill-acts">
            {plan.active ? (
              <Link href="/checkout?kind=pack" className={buttonClass('primary', { small: true })}>
                {fill(b.pack.buy, { price: formatUsd(prices.pack.effectivePriceMinor, 'en') })}
              </Link>
            ) : (
              <Button small icon="lock" disabled>
                {b.pack.locked}
              </Button>
            )}
          </div>
        </Section>
      </div>
      <p className="bill-fine">{b.info}</p>
      <MovedParts />
    </>
  );
}
