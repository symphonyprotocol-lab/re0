import { currentPricing } from '@/lib/services/pricing';
import { pricingFaqValues } from '@/components/site/product-price';
import type { Metadata } from 'next';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import type { ReactNode } from 'react';
import { EARNED_MATURITY_DAYS, QUERY_BASE_FEE, QUERY_FEE } from '@/lib/constants';
import { welcomeCredits } from '@/lib/services/signup-reward';
import { publicCopyValues } from '@/lib/services/public-copy';
import { currentUser } from '@/lib/http/session';
import { db } from '@/lib/infra/db';
import { hasActivePlan } from '@/lib/services/billing';
import { serverMessages } from '@/i18n/server';
import { fill, formatNumber } from '@/i18n/format';
import { Icon, type IconName } from '@/components/ui/icons';
import { Badge, buttonClass } from '@/components/ui/kit/parts';
import { Estimator } from '@/components/site/estimator';
import { Faq } from '@/components/site/faq';
import { joined } from '@/components/site/joined';
import { JsonLd } from '@/components/site/json-ld';
import { Price, Promotion } from '@/components/site/price';
import { PublicPage } from '@/components/site/public-page';
import { publicPage } from '@/lib/seo';
import { pricingJsonLd } from '@/lib/jsonld';
import '@/components/site/pricing.css';

const FAQ = ['q3', 'q4', 'q7', 'q9', 'q5'] as const;
const EARN_ICONS: IconName[] = ['chat', 'wallet', 'clock'];
const PAYOUT_ICONS: IconName[] = ['shield', 'wallet', 'chart', 'users'];

export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await serverMessages();
  return publicPage({ path: '/pricing', title: t.site.pricing.title, description: t.site.pricing.lede, locale });
}

/**
 * `/pricing`: the free trial, Plan and Pack; what credits are spent on; what
 * creators earn and how payouts work; the estimator; the questions. Every
 * number is the console's current setting or the constant the code charges.
 * A signed-in user without an active Plan sees the Pack button disabled
 * with the reason (2.3).
 */
export default async function PricingPage() {
  const [user, { t, locale }, prices, welcome] = await Promise.all([
    currentUser(), serverMessages(), currentPricing(), welcomeCredits(),
  ]);
  const publicValues = await publicCopyValues(t, locale);
  const p = t.site.pricing;
  const more = t.publicPages.pricing;
  const n = (value: number) => formatNumber(value, locale);
  const planActive = user ? await hasActivePlan(db(), user.id) : false;
  const packLocked = Boolean(user) && !planActive;
  /* Public posts (v6): publishing, each answer and the round-table summary, after asking a Ree; then the AI's general answer when no Ree can answer. */
  const costs = (['ask', 'postPublish', 'postAnswer', 'postSummary', 'aiAnswer', 'process', 'audio'] as const).map((key) => p.costs[key]);
  const faqValues = { ...pricingFaqValues(prices, locale, t.site.prices), ...publicValues };
  const earnValues = { baseFee: n(QUERY_BASE_FEE), feeMin: n(QUERY_FEE.min), feeMax: n(QUERY_FEE.max), days: n(EARNED_MATURITY_DAYS) };
  return (
    <PublicPage>
      <JsonLd data={pricingJsonLd(prices, locale, p.lede)} />
      <header className="pub-hero">
        <p className="pub-eyebrow">SMALL PRICE. A WORLD OF KNOWLEDGE.</p>
        <h1>
          <span>{p.headline}</span> <span>{p.headlineEm}</span>
        </h1>
        <p className="pub-lede">{p.lede}</p>
        <span className="pub-pill">1 credit = $0.0001</span>
      </header>

      <div className="price-tiers">
        <Tier
          eyebrow={p.free.eyebrow}
          title={p.free.title}
          price={<span>$0</span>}
          grant={n(welcome.credits)}
          note={p.free.note}
          perks={[p.free.perk1, p.free.perk2, p.free.perk3]}
          action={
            <Link href={user ? '/rees' : '/login'} className={buttonClass('secondary')}>
              {p.free.cta}
            </Link>
          }
        />
        <Tier
          ribbon={p.plan.ribbon}
          eyebrow={p.plan.eyebrow}
          title="Plan"
          price={<Price price={prices.plan} locale={locale} />}
          promotion={<Promotion price={prices.plan} kind="plan" locale={locale} labels={t.site.prices} />}
          per={p.plan.per}
          grant={n(prices.plan.credits)}
          grantPer={p.plan.cycle}
          note={p.plan.note}
          perks={[p.plan.perk1, p.plan.perk2, p.plan.perk3]}
          action={
            planActive ? (
              <Link href="/settings?tab=balance" className={buttonClass('primary')}>
                {p.plan.manage}
              </Link>
            ) : (
              <Link href="/checkout?kind=plan" className={buttonClass('primary')}>
                {p.plan.cta}
                <Icon name="arrow" className="" />
              </Link>
            )
          }
        />
        <Tier
          eyebrow={p.pack.eyebrow}
          title="Pack"
          price={<Price price={prices.pack} locale={locale} />}
          promotion={<Promotion price={prices.pack} kind="pack" locale={locale} labels={t.site.prices} />}
          per={p.pack.per}
          grant={n(prices.pack.credits)}
          note={p.pack.note}
          perks={[p.pack.perk1, p.pack.perk2, p.pack.perk3]}
          action={
            packLocked ? (
              <>
                <button type="button" className={buttonClass('secondary')} disabled aria-describedby="pack-locked">
                  <Icon name="lock" className="" />
                  {p.pack.locked}
                </button>
                <span id="pack-locked" className="ui-small">
                  {p.pack.lockedReason}
                </span>
              </>
            ) : (
              <Link href="/checkout?kind=pack" className={buttonClass('secondary')}>
                {p.pack.cta}
              </Link>
            )
          }
        />
      </div>
      <p className="price-redeem">
        <Link href="/settings?tab=balance#redeem" className="ui-link">
          {t.billing.redeem.link}
        </Link>
      </p>

      <section className="pub-section">
        <div className="pub-head">
          <p className="pub-eyebrow">{p.costs.eyebrow}</p>
          <h2>{p.costs.title}</h2>
          <Badge tone="ok">{p.costs.tag}</Badge>
        </div>
        <table className="price-costs">
          <thead>
            <tr>
              <th scope="col">{p.costs.activity}</th>
              <th scope="col">{p.costs.cost}</th>
              <th scope="col">{p.costs.details}</th>
            </tr>
          </thead>
          <tbody>
            {costs.map((row) => (
              <tr key={row.activity}>
                <th scope="row">{row.activity}</th>
                <td className="price-cost">{fill(row.cost, publicValues)}</td>
                <td>{fill(row.details, publicValues)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="pub-pair">
        <section className="pub-section">
          <h2>{more.earnTitle}</h2>
          <Points icons={EARN_ICONS} items={Object.values(more.earn).map((line) => fill(line, earnValues))} />
        </section>
        <section className="pub-section">
          <h2>{more.payoutTitle}</h2>
          <Points icons={PAYOUT_ICONS} items={Object.values(more.payout).map((line) => fill(line, publicValues))} />
          {/* Said only while identity submissions are closed: nobody new can finish the first step until then. */}
          {publicValues.identityFaq && <p className="pub-text">{publicValues.identityFaq.trim()}</p>}
        </section>
      </div>

      <Estimator planCredits={prices.plan.credits} />

      <section className="pub-section">
        <div className="pub-head">
          <p className="pub-eyebrow">NO SMALL PRINT, JUST CLARITY</p>
          <h2>
            {joined(locale, p.faqTitle1, p.faqTitle2)}
          </h2>
        </div>
        <Faq items={FAQ.map((key) => ({ id: `faq-${key}`, q: t.site.faq[key].q, a: fill(t.site.faq[key].a, faqValues) }))} />
      </section>
    </PublicPage>
  );
}

function Points({ icons, items }: { icons: readonly IconName[]; items: string[] }) {
  return (
    <ul className="pub-points">
      {items.map((item, index) => (
        <li key={item}>
          <Icon name={icons[index] ?? 'check'} className="" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

function Tier({ ribbon, eyebrow, title, price, promotion, per, grant, grantPer, note, perks, action }: {
  ribbon?: string;
  eyebrow: string;
  title: string;
  price: ReactNode;
  promotion?: ReactNode;
  per?: string;
  grant: string;
  grantPer?: string;
  note: string;
  perks: string[];
  action: ReactNode;
}) {
  /* Each card's rows line up with its neighbours' (subgrid, pricing.css), so every card has all six; the ribbon is outside them. */
  return (
    <article className={`price-tier${ribbon ? ' is-hot' : ''}`}>
      {ribbon && <span className="price-ribbon">{ribbon}</span>}
      <div>
        <p className="ui-micro">{eyebrow}</p>
        <h2>{title}</h2>
      </div>
      <div>
        <p className="price-amount">
          {price}
          {per && <small>/ {per}</small>}
        </p>
        {promotion}
      </div>
      <p className="price-grant">
        {grant} credits{grantPer ? ` / ${grantPer}` : ''}
      </p>
      <p className="pub-text">{note}</p>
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
