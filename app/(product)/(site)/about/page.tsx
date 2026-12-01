import { currentPricing } from '@/lib/services/pricing';
import { welcomeCredits } from '@/lib/services/signup-reward';
import { fill, formatNumber } from '@/i18n/format';
import { pricingFaqValues } from '@/components/site/product-price';
import type { Metadata } from 'next';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { HOME_EXAMPLE_REES } from '@/lib/constants';
import { currentUser } from '@/lib/http/session';
import { activeRees } from '@/lib/services/explore';
import { favoriteReeIds } from '@/lib/services/ree-favorites';
import { serverMessages } from '@/i18n/server';
import { Icon, type IconName } from '@/components/ui/icons';
import { Badge, buttonClass, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { FavoriteButton } from '@/components/content/favorite-button';
import { AnswerDemo, DemoButton } from '@/components/site/answer-demo';
import { Faq } from '@/components/site/faq';
import { Price, Promotion } from '@/components/site/price';
import { joined } from '@/components/site/joined';
import { PublicPage } from '@/components/site/public-page';
import { publicPage, SITE_NAME } from '@/lib/seo';
import { publicCopyValues } from '@/lib/services/public-copy';
import '@/components/site/pricing.css';
import '@/components/site/about.css';

export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await serverMessages();
  return publicPage({ path: '/about', title: `${t.site.visitor.aboutTitle} · ${SITE_NAME}`, absoluteTitle: true, description: t.site.seo.description, locale });
}

const FAQ = ['q1', 'q2', 'q8', 'q3', 'q4'] as const;

const SOURCES = [
  ['file', 'document'],
  ['text', 'markdown'],
  ['audio', 'audio'],
  ['github', 'github'],
  ['globe', 'web'],
  ['text', 'notes'],
] as const satisfies readonly (readonly [IconName, string])[];

const FEATURES = [
  ['book', 'teach'],
  ['shield', 'ask'],
  ['users', 'connect'],
] as const satisfies readonly (readonly [IconName, string])[];

/**
 * `/about` (了解 re0): what a Ree is, with a sample answer; the six kinds of
 * source; what it does and how to start; official Rees; the price in brief
 * and the questions.
 */
export default async function AboutPage() {
  const [user, { t, locale }, examples, prices, welcome] = await Promise.all([currentUser(), serverMessages(), activeRees(HOME_EXAMPLE_REES, { officialOnly: true }), currentPricing(), welcomeCredits()]);
  const publicValues = await publicCopyValues(t, locale);
  const favoriteIds = user ? await favoriteReeIds(user.id, examples.map((ree) => ree.id)) : undefined;
  const h = t.site.home;
  const gift = { welcomeCredits: formatNumber(welcome.credits, locale) };
  const createHref = user ? '/rees/new' : `/login?returnTo=${encodeURIComponent('/rees/new')}`;
  const createRel = user ? undefined : 'nofollow';
  const values = { ...pricingFaqValues(prices, locale, t.site.prices), ...publicValues };
  return (
    <PublicPage>
      <header className="pub-hero">
        <span className="pub-pill">{h.pill}</span>
        <h1>
          <span>
            {h.headline1}
            {h.headline2}
          </span>{' '}
          <span>{h.headlineEm}</span>
        </h1>
        <p className="pub-lede">
          {joined(locale, h.lede1, h.lede2)}
        </p>
        <div className="pub-actions">
          <Link rel={createRel} href={createHref} className={buttonClass('primary')}>
            <Icon name="plus" className="" />
            {h.ctaCreate}
          </Link>
          <DemoButton label={h.ctaDemo} />
        </div>
        <p className="ui-small">{[welcome.credits > 0 && fill(h.trialCredits, gift), h.trialScope].filter(Boolean).join(' · ')}</p>
      </header>

      <AnswerDemo />

      <section id="home-ree-examples" className="pub-section about-rees">
        <div className="pub-head">
          <p className="pub-eyebrow">A COMPANION FOR EVERY CURIOSITY</p>
          <h2>
            {joined(locale, h.examplesTitle, h.examplesEm)}
          </h2>
          <Link href="/explore" className="ui-link">
            {h.more}
            <Icon name="arrow" className="" />
          </Link>
        </div>
        <p className="pub-text">{examples.length ? t.discover.home.note : h.examplesNote}</p>
        {/* Official Rees only, pinned then most active; three marked as examples only while there are none. */}
        <div className="pub-tiles">
          {examples.length
            ? examples.map((ree) => (
                <article key={ree.id}>
                  <div className="about-ree-top">
                    <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} />
                    {ree.ownerId !== user?.id && <FavoriteButton ree={ree} favorite={favoriteIds?.includes(ree.id)} returnTo="/about#home-ree-examples" />}
                  </div>
                  <h3>{ree.name}</h3>
                  {ree.role === 'official' && (
                    <Badge tone="info" icon="globe">
                      {t.discover.roles.official}
                    </Badge>
                  )}
                  <p className="line-clamp-3">{ree.description}</p>
                  <ReePrice price={ree.price} unit={h.perAnswer} />
                  <Link href={`/r/${ree.slug}`} className="ui-link">
                    {h.details}
                    <span className="ui-sr">{ree.name}</span>
                    <Icon name="arrow" className="" />
                  </Link>
                </article>
              ))
            : (['design', 'code', 'read'] as const).map((key) => (
                <article key={key}>
                  <ReeMarkAvatar ree={{ id: key, name: h.examples[key].name }} />
                  <h3>{h.examples[key].name}</h3>
                  <Badge>{h.example}</Badge>
                  <p>{h.examples[key].body}</p>
                  <ReePrice price={h.examples[key].fee} unit={h.perAnswer} />
                </article>
              ))}
        </div>
      </section>

      <section className="pub-section">
        <h2>{h.sourcesLead}</h2>
        <ul className="about-sources">
          {SOURCES.map(([icon, key]) => (
            <li key={key}>
              <Icon name={icon} className="" />
              {h.sources[key]}
            </li>
          ))}
        </ul>
      </section>

      <section className="pub-section">
        <div className="pub-head">
          <p className="pub-eyebrow">A SMALL IDEA. A COMPLETE EXPERIENCE.</p>
          <h2>
            {joined(locale, h.featureTitle1, h.featureTitle2)}
          </h2>
        </div>
        <p className="pub-text">
          {joined(locale, h.featureLede1, h.featureLede2)}
        </p>
        <div className="pub-tiles">
          {FEATURES.map(([icon, key]) => (
            <div key={key}>
              <Icon name={icon} className="" />
              <h3>{h[key].title}</h3>
              <p>{h[key].body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="pub-section">
        <div className="pub-head">
          <p className="pub-eyebrow">LESS SETUP. MORE ANSWERS.</p>
          <h2>
            {joined(locale, h.workflowTitle, h.workflowEm)}
          </h2>
          <Link rel={createRel} href={createHref} className="ui-link">
            {h.start}
            <Icon name="arrow" className="" />
          </Link>
        </div>
        <ol className="pub-tiles">
          {(['step1', 'step2', 'step3'] as const).map((key, index) => (
            <li key={key}>
              <span className="pub-step" aria-hidden="true">
                {index + 1}
              </span>
              <h3>{h[key].title}</h3>
              <p>{h[key].body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="pub-section about-price">
        <div>
          <p className="pub-eyebrow">SIMPLE CREDITS. CLEAR VALUE.</p>
          <h2>
            {joined(locale, h.priceTitle1, h.priceTitle2)}
          </h2>
          <p className="pub-text">
            {joined(locale, h.priceBody1, h.priceBody2)}
          </p>
          <Link href="/pricing" className={buttonClass('secondary')}>
            {h.priceCta}
            <Icon name="arrow" className="" />
          </Link>
        </div>
        <div className="about-plan">
          <p>
            <b>Plan</b> <Badge tone="info">{h.monthly}</Badge>
          </p>
          <p className="price-amount">
            <Price price={prices.plan} locale={locale} />
            <small>/ {h.perMonth}</small>
          </p>
          <Promotion price={prices.plan} kind="plan" locale={locale} labels={t.site.prices} />
          <p className="price-grant">{formatNumber(prices.plan.credits, locale)} credits</p>
          <ul className="pub-points">
            {[h.planPerk1, h.planPerk2, h.planPerk3].map((perk) => (
              <li key={perk}>
                <Icon name="check" className="" />
                {perk}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="pub-section">
        <div className="pub-head">
          <p className="pub-eyebrow">{t.site.faq.eyebrow}</p>
          <h2>
            {joined(locale, h.faqTitle1, h.faqTitle2)}
          </h2>
        </div>
        <Faq items={FAQ.map((key) => ({ q: t.site.faq[key].q, a: fill(t.site.faq[key].a, values) }))} />
      </section>

      <section className="pub-hero is-last">
        <p className="pub-eyebrow">YOUR KNOWLEDGE. A NEW POSSIBILITY.</p>
        <h2>
          {joined(locale, h.finalTitle, h.finalEm)}
        </h2>
        {welcome.credits > 0 && <p className="pub-text">{fill(h.finalNote, gift)}</p>}
        <Link rel={createRel} href={createHref} className={buttonClass('dark')}>
          {h.ctaCreate}
          <Icon name="arrow" className="" />
        </Link>
      </section>
    </PublicPage>
  );
}

function ReePrice({ price, unit }: { price: number | string; unit: string }) {
  return (
    <p>
      <b>{price}</b> {unit}
    </p>
  );
}
