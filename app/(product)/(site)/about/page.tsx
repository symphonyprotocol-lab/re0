import { currentPricing } from '@/lib/services/pricing';
import { welcomeCredits } from '@/lib/services/signup-reward';
import { fill, formatNumber } from '@/i18n/format';
import { pricingFaqValues } from '@/components/site/product-price';
import type { Metadata } from 'next';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { HOME_EXAMPLE_REES } from '@/lib/constants';
import { PRIVATE_POST_MAX_REES } from '@/lib/domain/post';
import { currentUser } from '@/lib/http/session';
import { activeRees } from '@/lib/services/explore';
import { favoriteReeIds } from '@/lib/services/ree-favorites';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { Icon, type IconName } from '@/components/ui/icons';
import { Badge, buttonClass, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { AnswerDemo, DemoButton } from '@/components/site/answer-demo';
import { Faq } from '@/components/site/faq';
import { HeroLines } from '@/components/site/hero-lines';
import { PublicPage } from '@/components/site/public-page';
import { FavoriteButton } from '@/components/content/favorite-button';
import { publicPage, SITE_NAME } from '@/lib/seo';
import { publicCopyValues } from '@/lib/services/public-copy';
import '@/components/site/pricing.css';
import '@/components/site/about.css';

export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await serverMessages();
  return publicPage({ path: '/about', title: `${t.site.visitor.aboutTitle} · ${SITE_NAME}`, absoluteTitle: true, description: t.site.seo.description, locale });
}

const FAQ = ['q1', 'q2', 'q8', 'q3', 'q4'] as const;

const SOURCES = ['file', 'text', 'mic', 'code', 'globe', 'pen'] as const satisfies readonly IconName[];
const FEATURES = ['book', 'shield', 'users'] as const satisfies readonly IconName[];

/**
 * `/about` (了解 re0): what a Ree is, with a sample answer; official Rees;
 * the six kinds of source; what it does; building one with an agent over
 * MCP; the three steps; the price in a line and the questions.
 */
export default async function AboutPage() {
  const [user, { t, locale }, examples, prices, welcome] = await Promise.all([currentUser(), serverMessages(), activeRees(HOME_EXAMPLE_REES, { officialOnly: true }), currentPricing(), welcomeCredits()]);
  const publicValues = await publicCopyValues(t, locale);
  const favoriteIds = user ? await favoriteReeIds(user.id, examples.map((ree) => ree.id)) : undefined;
  const h = t.site.home;
  const a = t.publicPages.about;
  const createHref = user ? '/rees/new' : `/login?returnTo=${encodeURIComponent('/rees/new')}`;
  const createRel = user ? undefined : 'nofollow';
  const values = { ...pricingFaqValues(prices, locale, t.site.prices), ...publicValues };
  return (
    <I18nScope t={t} locale={locale} names={['rees.favorite', 'site.demo']}>
      <PublicPage>
        <header className="pub-hero">
          <span className="pub-pill">{a.pill}</span>
          <h1>
            <HeroLines lines={a.headline} locale={locale} />
          </h1>
          <p>{a.lede}</p>
          <div className="pub-actions">
            <Link rel={createRel} href={createHref} className={buttonClass('primary')}>
              <Icon name="plus" className="" />
              {a.create}
            </Link>
            <DemoButton label={h.ctaDemo} />
          </div>
          <p className="pub-fine">{welcome.credits > 0 ? fill(a.fine, { welcomeCredits: formatNumber(welcome.credits, locale) }) : a.fineNoGift}</p>
        </header>

        <AnswerDemo />

        <section id="home-ree-examples" className="pub-section about-rees">
          <p className="pub-fine">{examples.length ? a.official : a.samplesNote}</p>
          {/* Official Rees only, pinned then most active; three marked as examples only while there are none. */}
          <div className="about-ree-cards">
            {examples.length
              ? examples.map((ree) => (
                  <article key={ree.id}>
                    <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} />
                    <h3>{ree.name}</h3>
                    <p className="line-clamp-3">{ree.description}</p>
                    <ReePrice price={ree.price} unit={a.perAnswer} />
                    <div className="about-ree-foot">
                      {ree.ownerId !== user?.id && <FavoriteButton ree={ree} favorite={favoriteIds?.includes(ree.id)} returnTo="/about#home-ree-examples" look="icon" />}
                      <Link href={`/r/${ree.slug}`} className={buttonClass('secondary', { small: true })}>
                        {a.details}
                        <span className="ui-sr">{ree.name}</span>
                      </Link>
                    </div>
                  </article>
                ))
              : (['design', 'code', 'read'] as const).map((key) => (
                  <article key={key}>
                    <ReeMarkAvatar ree={{ id: key, name: h.examples[key].name }} />
                    <h3>{h.examples[key].name}</h3>
                    <p>{h.examples[key].body}</p>
                    <ReePrice price={h.examples[key].fee} unit={a.perAnswer} />
                    <div className="about-ree-foot">
                      <Badge>{h.example}</Badge>
                    </div>
                  </article>
                ))}
          </div>
        </section>

        <section className="pub-section">
          <h2>{a.sourcesTitle}</h2>
          <ul className="about-sources">
            {SOURCES.map((icon, index) => (
              <li key={a.sources[index]}>
                <Icon name={icon} className="" />
                <b>{a.sources[index]}</b>
              </li>
            ))}
          </ul>
        </section>

        <section className="pub-section">
          <p className="pub-eyebrow">{a.featEyebrow}</p>
          <div className="pub-tiles about-feat">
            {FEATURES.map((icon, index) => (
              <div key={icon}>
                <Icon name={icon} className="" />
                <h3>{a.feat[index]!.title}</h3>
                <p>{fill(a.feat[index]!.body, { maxRees: String(PRIVATE_POST_MAX_REES) })}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="pub-section about-agent">
          <h2>{a.agentTitle}</h2>
          <p className="pub-fine">{a.agentBody}</p>
          <Steps items={a.agentSteps} four />
          <Link href={user ? '/settings?tab=api' : `/login?returnTo=${encodeURIComponent('/settings?tab=api')}`} rel={createRel} className="ui-link">
            <Icon name="plug" className="" />
            {a.agentLink}
            <Icon name="arrow" className="" />
          </Link>
        </section>

        <section className="pub-section">
          <h2>{a.stepsTitle}</h2>
          <Steps items={a.steps} />
        </section>

        <section className="pub-section">
          <h2>{a.priceTitle}</h2>
          <p className="pub-fine">
            {a.priceBody}{' '}
            <Link href="/pricing" className="ui-link">
              {a.priceLink}
              <Icon name="arrow" className="" />
            </Link>
          </p>
        </section>

        <section className="pub-section">
          <h2>{a.faqTitle}</h2>
          <Faq items={FAQ.map((key) => ({ q: t.site.faq[key].q, a: fill(t.site.faq[key].a, values) }))} />
        </section>

        <section className="pub-hero is-last">
          <h2>{a.ctaTitle}</h2>
          <Link rel={createRel} href={createHref} className={buttonClass('primary')}>
            {a.cta}
          </Link>
        </section>
      </PublicPage>
    </I18nScope>
  );
}

function Steps({ items, four = false }: { items: readonly string[]; four?: boolean }) {
  return (
    <ol className={four ? 'about-steps is-four' : 'about-steps'}>
      {items.map((item, index) => (
        <li key={item}>
          <span className="pub-step" aria-hidden="true">
            {index + 1}
          </span>
          <b>{item}</b>
        </li>
      ))}
    </ol>
  );
}

function ReePrice({ price, unit }: { price: number | string; unit: string }) {
  return (
    <p>
      <b>{price}</b> {unit}
    </p>
  );
}
