import { currentPricing } from '@/lib/services/pricing';
import { pricingFaqValues } from '@/components/site/product-price';
import type { Metadata } from 'next';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import type { ReactNode } from 'react';
import { CREDIT_USD, EARNED_MATURITY_DAYS, KNOWLEDGE_INITIAL_HOLD, QUERY_BASE_FEE, QUERY_FEE } from '@/lib/constants';
import { BOUNTY_DEFAULTS } from '@/lib/domain/bounty';
import { welcomeCredits } from '@/lib/services/signup-reward';
import { publicCopyValues } from '@/lib/services/public-copy';
import { currentUser } from '@/lib/http/session';
import { db } from '@/lib/infra/db';
import { hasActivePlan } from '@/lib/services/billing';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatNumber } from '@/i18n/format';
import { Icon, type IconName } from '@/components/ui/icons';
import { Badge, buttonClass } from '@/components/ui/kit/parts';
import { Estimator } from '@/components/site/estimator';
import { Faq } from '@/components/site/faq';
import { JsonLd } from '@/components/site/json-ld';
import { Price, Promotion } from '@/components/site/price';
import { HeroLines } from '@/components/site/hero-lines';
import { PublicPage } from '@/components/site/public-page';
import { publicPage } from '@/lib/seo';
import { pricingJsonLd } from '@/lib/jsonld';
import '@/components/site/pricing.css';

const EARN_ICONS: IconName[] = ['coins', 'wallet', 'clock'];
const PAYOUT_ICONS: IconName[] = ['shield', 'wallet', 'coins', 'users'];

export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await serverMessages();
  return publicPage({ path: '/pricing', title: t.site.pricing.title, description: t.publicPages.pricing.lede, locale });
}

/**
 * `/pricing`: the free trial, Plan and Pack; what credits are spent on; what
 * creators earn and how payouts work; the estimator; the questions. Every
 * number is the console's current setting or the constant the code charges.
 * A signed-in user without an active Plan sees the Pack button disabled
 * with the reason.
 */
export default async function PricingPage() {
  const [user, { t, locale }, prices, welcome] = await Promise.all([
    currentUser(), serverMessages(), currentPricing(), welcomeCredits(),
  ]);
  const publicValues = await publicCopyValues(t, locale);
  const p = t.site.pricing;
  const c = t.publicPages.pricing;
  const n = (value: number) => formatNumber(value, locale);
  const planActive = user ? await hasActivePlan(db(), user.id) : false;
  const packLocked = Boolean(user) && !planActive;
  const values = { ...publicValues, ...pricingFaqValues(prices, locale, t.site.prices), baseFee: n(QUERY_BASE_FEE), feeMin: n(QUERY_FEE.min), feeMax: n(QUERY_FEE.max), days: n(EARNED_MATURITY_DAYS), knowledgeHold: n(KNOWLEDGE_INITIAL_HOLD) };
  return (
    <I18nScope t={t} locale={locale} names={['site.pricing']}>
      <PublicPage>
        <JsonLd data={pricingJsonLd(prices, locale, c.lede)} />
        <header className="pub-hero">
          <p className="pub-eyebrow">{c.eyebrow}</p>
          <h1>
            <HeroLines lines={c.headline} locale={locale} />
          </h1>
          <p className="pub-lede">{c.lede}</p>
          <span className="pub-pill">1 credit = ${CREDIT_USD}</span>
        </header>

        <div className="price-tiers">
          <Tier
            name={c.free.name}
            price={<span>$0</span>}
            credits={fill(c.free.credits, { credits: n(welcome.credits) })}
            perks={c.free.perks}
            action={
              <Link href={user ? '/rees' : '/login'} className={buttonClass('secondary')}>
                {c.free.cta}
              </Link>
            }
          />
          <Tier
            ribbon={c.plan.ribbon}
            name="Plan"
            price={<Price price={prices.plan} locale={locale} />}
            per={c.plan.per}
            credits={fill(c.plan.credits, { credits: n(prices.plan.credits) })}
            promotion={<Promotion price={prices.plan} kind="plan" locale={locale} labels={t.site.prices} />}
            perks={c.plan.perks}
            action={
              planActive ? (
                <Link href="/settings?tab=balance" className={buttonClass('primary')}>
                  {p.plan.manage}
                </Link>
              ) : (
                <Link href="/checkout?kind=plan" className={buttonClass('primary')}>
                  {c.plan.cta}
                </Link>
              )
            }
          />
          <Tier
            name="Pack"
            price={<Price price={prices.pack} locale={locale} />}
            per={c.pack.per}
            credits={fill(c.pack.credits, { credits: n(prices.pack.credits) })}
            promotion={<Promotion price={prices.pack} kind="pack" locale={locale} labels={t.site.prices} />}
            perks={c.pack.perks}
            action={
              packLocked ? (
                <>
                  <button type="button" className={buttonClass('secondary')} disabled aria-describedby="pack-locked">
                    <Icon name="lock" className="" />
                    {p.pack.locked}
                  </button>
                  <small id="pack-locked" className="ui-small">
                    {p.pack.lockedReason}
                  </small>
                </>
              ) : (
                <Link href="/checkout?kind=pack" className={buttonClass('secondary')}>
                  {c.pack.cta}
                </Link>
              )
            }
          />
        </div>
        <p className="price-fine">
          {c.fine}{' '}
          <Link href="/settings?tab=redeem" className="ui-link">
            {c.redeem}
          </Link>
        </p>

        <section className="pub-section">
          <h2>
            {c.costsTitle} <Badge tone="ok">{c.costsTag}</Badge>
          </h2>
          <dl className="price-costs">
            {c.costs.map(({ activity, cost }) => (
              <div key={activity}>
                <dt>{activity}</dt>
                <dd>{fill(cost, values)}</dd>
              </div>
            ))}
            <div>
              <dt>{c.bountyCost.activity}</dt>
              <dd>{fill(c.bountyCost.cost, { fee: n(BOUNTY_DEFAULTS.runFeeCredits) })}</dd>
            </div>
          </dl>
        </section>

        <div className="pub-pair">
          <section className="pub-section">
            <h2>{c.earnTitle}</h2>
            <ul className="pub-points">
              {c.earn.map((line, index) => (
                <Point key={line} icon={EARN_ICONS[index]!}>
                  {fill(line, values)}
                </Point>
              ))}
              <Point icon="trophy">{c.bountyEarn}</Point>
            </ul>
          </section>
          <section className="pub-section">
            <h2>{c.payoutTitle}</h2>
            <ul className="pub-points">
              {c.payout.map((line, index) => (
                <Point key={line} icon={PAYOUT_ICONS[index]!}>
                  {fill(line, values)}
                </Point>
              ))}
            </ul>
            {/* Said only while identity submissions are closed: nobody new can finish the first step until then. */}
            {publicValues.identityFaq && <p className="pub-text">{publicValues.identityFaq.trim()}</p>}
          </section>
        </div>

        <Estimator planCredits={prices.plan.credits} />

        <section className="pub-section">
          <p className="pub-eyebrow">{c.faqEyebrow}</p>
          <h2>{c.faqTitle}</h2>
          <Faq items={c.faq.map(({ q, a }, index) => ({ id: `faq-${index + 1}`, q, a: fill(a, values).trim() }))} firstOpen />
        </section>
      </PublicPage>
    </I18nScope>
  );
}

function Point({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <li>
      <Icon name={icon} className="" />
      <span>{children}</span>
    </li>
  );
}

function Tier({ ribbon, name, price, per, credits, promotion, perks, action }: {
  ribbon?: string;
  name: string;
  price: ReactNode;
  per?: string;
  credits: string;
  promotion?: ReactNode;
  perks: readonly string[];
  action: ReactNode;
}) {
  return (
    <article className={`price-tier${ribbon ? ' is-hot' : ''}`}>
      {ribbon && <span className="price-ribbon">{ribbon}</span>}
      <h2>{name}</h2>
      <p className="price-amount">
        {price}
        {per && <small>{per}</small>}
      </p>
      <div className="price-grant">
        <p>{credits}</p>
        {promotion}
      </div>
      <ul>
        {perks.map((perk) => (
          <li key={perk}>
            <Icon name="check" className="" />
            {perk}
          </li>
        ))}
      </ul>
      <div className="price-action">{action}</div>
    </article>
  );
}
