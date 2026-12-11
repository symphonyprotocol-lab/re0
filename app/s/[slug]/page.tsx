import type { Metadata } from 'next';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { appBaseUrl } from '@/lib/http/cookies';
import { reeUrl } from '@/lib/seo';
import { currentUser } from '@/lib/http/session';
import { publicReeBySlug as lookup, type PublicRee } from '@/lib/services/public-rees';
import { reeCitedSources, reeSourceMix } from '@/lib/services/share-landing';
import { reePostPicks } from '@/lib/services/posts';
import { publicTags } from '@/lib/domain/explore';
import { askOption, REE_ASK_ANCHOR, SHARE_POST_PICKS, type PostView } from '@/lib/domain/post';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatNumber, plural } from '@/i18n/format';
import { Icon } from '@/components/ui/icons';
import { Badge, buttonClass, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { CreatorContacts } from '@/components/ui/kit/contacts';
import { AuthorAvatar } from '@/components/content/post-parts';
import { RoleTag } from '@/components/content/bits';
import { DefaultCover } from '@/components/rees/default-cover';
import { ShareFrame } from '@/components/share/share-frame';
import { ShareVisit } from '@/components/share/share-visit';
import { AskAbout, AskJump, ShareAsk } from '@/components/share/share-ask';
import type { ProductSheet } from '@/lib/domain/share-style';
import '@/components/site/public-page.css';

/** Metadata and the page share one lookup per request. */
const publicReeBySlug = cache(lookup);

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
type Messages = Awaited<ReturnType<typeof serverMessages>>['t'];

/** How many sample questions 可以这样问它 offers. */
const TRY_QUESTIONS = 4;

/** Not indexed: the public page `/r/[slug]` is the canonical one, in the Ree's content language or else this one (lib/seo.ts `reePage`). The link preview is ./opengraph-image.tsx. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [ree, { locale }] = await Promise.all([params.then(({ slug }) => publicReeBySlug(slug)), serverMessages()]);
  if (!ree) return { title: { absolute: 'RE0' }, robots: { index: false } };
  const base = appBaseUrl();
  return {
    title: ree.name,
    description: ree.description || undefined,
    alternates: { canonical: reeUrl(ree, locale) },
    robots: { index: false, follow: true },
    openGraph: { type: 'website', title: ree.name, description: ree.description || undefined, url: `${base}/s/${ree.slug}`, siteName: 'RE0' },
    twitter: { card: 'summary_large_image', title: ree.name, description: ree.description || undefined },
  };
}

/** A feed answer is already plain text, cut (posts.ts `answerView`); the landing shows no citation markers. */
function excerpt(text: string): string {
  return text.replace(/\s*\[\d+(?:\s*[,，]\s*\d+)*\]/g, '').trim();
}

function askerName(post: PostView, t: Messages): string {
  const author = post.author;
  if (author.kind === 'user') return author.name;
  return author.kind === 'visitor' ? t.posts.card.visitor : author.kind === 'example' ? t.posts.card.example : t.posts.card.someone;
}

/** The sources one answer cited, each once. */
function citedTitles(post: PostView): string[] {
  return [...new Set((post.answers[0]?.citations ?? []).map((entry) => entry.title))].slice(0, 3);
}

/**
 * `/s/[slug]`: the share page -- the link a Ree's owner (or anyone) sends
 * out, laid out as the Ree's own landing page (the mock-up's `.pg-share`).
 * The first screen: who shared it, the Ree, who made it, 向 {name} 提问 and
 * its figures, beside one real exchange from a public post (else its
 * cover). Then the box with 可以这样问它 under it; more of what people
 * asked; where its answers come from; and a dark foot with the last ask
 * and the creator. Only public things: a public Ree's public posts, shown
 * answers and the counts every public page shows -- never a source nobody
 * was shown, a private post or 试问. A section with nothing to show is left
 * out.
 *
 * The owner may pick the product style instead (lib/domain/share-style.ts):
 * the product's photo -- the Ree's cover, or its default one -- leads beside
 * its name, what it is and who makes it; then its features and
 * specifications, as the owner typed them; then the same box and the dark
 * foot -- the page stays on the product, without picks or sources.
 *
 * Each open is a visit and each post published from the box a conversion
 * (lib/services/share.ts).
 */
export default async function SharePage({ params }: Props) {
  const [{ slug }, user, { t, locale }] = await Promise.all([params, currentUser(), serverMessages()]);
  const ree = await publicReeBySlug(slug);
  if (!ree) notFound();
  const s = t.share.page;
  const n = (value: number) => formatNumber(value, locale);
  const product = ree.shareStyle === 'product' ? ree.productSheet : null;
  const [picks, mix, cited] = product
    ? [null, [], []]
    : await Promise.all([reePostPicks(ree.id, SHARE_POST_PICKS, user?.id), reeSourceMix(ree.id), reeCitedSources(ree.id)]);
  const own = user?.id === ree.ownerId;
  const ready = ree.sources > 0;
  const category = t.common.categories[ree.category as keyof typeof t.common.categories] ?? ree.category;
  const tags = publicTags(ree.tags, category);
  const answered = picks?.items.filter((item) => item.answers[0]?.text) ?? [];
  /* The hero's right side: the product's photo, else one real exchange, else the cover. */
  const proof = product ? null : (answered[0] ?? null);
  const listed = proof ? answered.slice(1) : answered;
  const title = product?.product || ree.name;
  const ask = fill(s.ask, { name: ree.name });
  const mark = { id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color };
  const visitorAsk = !user && ree.visitorAsks;
  const sep = locale === 'zh' ? '' : ' ';
  const lede = !ready ? s.preparing : visitorAsk ? fill(s.closing.visitor, { owner: ree.ownerName }) : [ree.takesPosts ? s.closing.body : s.closing.privateOnly, s.closing.cost].join(sep);
  const questions = ree.sampleQuestions.map((question) => question.trim()).filter(Boolean).slice(0, TRY_QUESTIONS);
  const bio = ree.ownerTitle.trim() || ree.ownerDescription.trim();

  const cover = (
    <div className="shp-photo" {...(product ? { role: 'img', 'aria-label': fill(s.product.photo, { name: title }) } : {})}>
      {ree.coverBlob ? (
        // eslint-disable-next-line @next/next/no-img-element -- the cover is served by /media with its own checks, like every Ree cover
        <img src={`/media/${ree.coverBlob}`} alt="" />
      ) : (
        <DefaultCover id={ree.id} name={ree.name} color={ree.color} />
      )}
    </div>
  );

  return (
    <I18nScope t={t} locale={locale} names={['discover', 'posts', 'content', 'postPage']}>
      <ShareFrame
        powered={s.powered}
        signedIn={Boolean(user)}
        action={
          ready ? (
            <AskJump className={buttonClass('primary', { small: true })}>
              <Icon name="chat" className="" />
              {t.posts.ask.jump}
            </AskJump>
          ) : null
        }
      >
        <ShareVisit slug={ree.slug} />
        <section className="shp-hero" aria-labelledby="shp-name">
          <div className="shp-l">
            <p className="shp-by">
              <AuthorAvatar author={{ kind: 'user', name: ree.ownerName, avatar: ree.ownerAvatar, mine: false }} />
              <span>{fill(s.sharedBy, { name: ree.ownerName })}</span>
            </p>
            {product ? product.line && <p className="shp-eyebrow">{product.line}</p> : <ReeMarkAvatar ree={mark} />}
            <h1 id="shp-name">{title}</h1>
            <p className="shp-by">
              {product && (
                <>
                  <ReeMarkAvatar ree={mark} /> <b>{ree.name}</b>
                </>
              )}
              {fill(s.by, { name: ree.ownerName })} <RoleTag role={ree.role} />
            </p>
            {ree.description && <p>{ree.description}</p>}
            {product?.maker && <p className="pub-fine">{fill(s.product.madeBy, { maker: product.maker })}</p>}
            <ul className="shp-tags" aria-label={category}>
              <li>{category}</li>
              {tags.slice(0, 5).map((tag) => (
                <li key={tag}>{tag}</li>
              ))}
            </ul>
            <div className="shp-acts">
              {ready ? (
                <AskJump className={buttonClass('primary')}>
                  <Icon name="chat" className="" />
                  {ask}
                </AskJump>
              ) : (
                <Badge tone="warn" icon="clock">
                  {s.preparing}
                </Badge>
              )}
              {product?.link ? (
                <a href={product.link} className={buttonClass('secondary')} target="_blank" rel="noopener noreferrer nofollow">
                  <Icon name="globe" className="" />
                  {s.product.site}
                </a>
              ) : (
                <Link href={`/r/${ree.slug}`} className={buttonClass('secondary')}>
                  {s.profile}
                </Link>
              )}
            </div>
            <dl className="shp-fig" aria-label={fill(s.facts.label, { name: ree.name })}>
              <div>
                <dt>{s.facts.price}</dt>
                <dd>{n(own ? ree.price - ree.queryFee : ree.price)}</dd>
              </div>
              {ready && (
                <div>
                  <dt>{plural(ree.sources, s.facts.sources)}</dt>
                  <dd>{n(ree.sources)}</dd>
                </div>
              )}
              {ree.answers > 0 && (
                <div>
                  <dt>{plural(ree.answers, s.facts.answers)}</dt>
                  <dd>{n(ree.answers)}</dd>
                </div>
              )}
              {ree.positiveRate !== null && (
                <div>
                  <dt>{s.facts.helpful}</dt>
                  <dd>{ree.positiveRate}%</dd>
                </div>
              )}
            </dl>
          </div>
          {proof ? <Proof post={proof} ree={ree} t={t} n={n} locale={locale} /> : cover}
        </section>

        {product && <ProductSections product={product} ree={ree} ready={ready} t={t} />}

        <ShareAsk
          slug={ree.slug}
          ree={{ id: ree.id, name: ree.name, option: askOption(ree, own), takesPosts: ree.takesPosts }}
          owner={user?.id ?? null}
          heading={ask}
          lede={lede}
          topicsLabel={s.topics}
          topics={questions}
          ready={ready}
          visitorAsk={visitorAsk}
          loginHref={`/login?returnTo=${encodeURIComponent(`/s/${ree.slug}#${REE_ASK_ANCHOR}`)}`}
          conversion={Boolean(user) && !own}
        />

        {picks && listed.length > 0 && (
          <section className="shp-card" aria-labelledby="shp-picks">
            <h2 id="shp-picks">{s.picks}</h2>
            <p className="pub-fine">{fill(plural(picks.total, s.picksCount), { n: n(picks.total) })}</p>
            {listed.map((post) => (
              <Link key={post.id} href={`/p/${post.id}`} className="shp-q">
                <b>{post.question}</b>
                <p>{excerpt(post.answers[0]!.text)}</p>
                {post.helpful > 0 && <small>{fill(s.helpful, { n: n(post.helpful) })}</small>}
              </Link>
            ))}
            <Link href={`/r/${ree.slug}`} className="ui-link">
              {fill(plural(picks.total, s.allAnswers), { n: n(picks.total) })}
              <Icon name="arrow" className="" />
            </Link>
          </section>
        )}

        {!product && ready && <Knowledge ree={ree} mix={mix} cited={cited} t={t} n={n} />}

        <section className="shp-foot" aria-labelledby="shp-last">
          <h2 id="shp-last">{ask}</h2>
          {ready ? (
            <AskJump className={buttonClass('primary')}>
              <Icon name="chat" className="" />
              {t.posts.ask.jump}
            </AskJump>
          ) : (
            <p>{s.preparing}</p>
          )}
          <p>
            <b>{ree.ownerName}</b>
            {bio && ` · ${bio}`}
          </p>
          <Contacts ree={ree} t={t} />
        </section>
      </ShareFrame>
    </I18nScope>
  );
}

/** 一个真实的问答: the top pick beside the hero, its citation markers dropped. */
function Proof({ post, ree, t, n, locale }: { post: PostView; ree: PublicRee; t: Messages; n: (value: number) => string; locale: string }) {
  const s = t.share.page;
  const titles = citedTitles(post);
  return (
    <article className="shp-card">
      <p className="shp-eyebrow">{s.proof.label}</p>
      <div className="shp-q">
        <small>{fill(s.proof.asked, { name: askerName(post, t) })}</small>
        <b>{post.question}</b>
      </div>
      <div className="shp-q">
        <small>{fill(s.proof.answered, { name: ree.name })}</small>
        <p>{excerpt(post.answers[0]!.text)}</p>
      </div>
      {titles.length > 0 && <p className="pub-fine">{`${s.proof.cited}${locale === 'zh' ? '：' : ': '}${titles.join(locale === 'zh' ? '、' : ', ')}`}</p>}
      {post.helpful > 0 && <p className="pub-fine">{fill(s.helpful, { n: n(post.helpful) })}</p>}
      <Link href={`/p/${post.id}`} className="ui-link">
        {s.proof.read}
        <Icon name="arrow" className="" />
      </Link>
    </article>
  );
}

/** 社交媒体与联系方式 in the dark foot, when the creator gave any. */
function Contacts({ ree, t }: { ree: PublicRee; t: Messages }) {
  const shown = Boolean(ree.ownerWebsite.trim()) || ree.ownerSocialContacts.some((contact) => contact.platform.trim() && contact.value.trim());
  if (!shown) return null;
  return (
    <>
      <h3>{t.discover.public.creator.contacts}</h3>
      <CreatorContacts profile={{ website: ree.ownerWebsite, socialContacts: ree.ownerSocialContacts }} />
    </>
  );
}

/**
 * The product style's own cards: 主要功能, each with 问问这个 when it can
 * be asked, and 规格参数 -- the owner's words as typed. Neither shows when
 * it is empty.
 */
function ProductSections({ product, ree, ready, t }: { product: ProductSheet; ree: PublicRee; ready: boolean; t: Messages }) {
  const p = t.share.page.product;
  return (
    <>
      {product.features.length > 0 && (
        <section className="shp-card" aria-labelledby="shp-features">
          <h2 id="shp-features">{p.features}</h2>
          {ready && <p className="pub-fine">{p.featuresLede}</p>}
          <ol className="shp-feat">
            {product.features.map((feature, index) => (
              <li key={`${index}-${feature.title}`}>
                <i aria-hidden="true">{String(index + 1).padStart(2, '0')}</i>
                <h3>{feature.title}</h3>
                {feature.body && <p>{feature.body}</p>}
                {ready && (
                  <AskAbout slug={ree.slug} question={fill(p.askAboutQuestion, { feature: feature.title })}>
                    {p.askAbout}
                  </AskAbout>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      {product.specs.length > 0 && (
        <section className="shp-card" aria-labelledby="shp-specs">
          <h2 id="shp-specs">{p.specs}</h2>
          <p className="pub-fine">{fill(p.specsLede, { owner: ree.ownerName, name: ree.name })}</p>
          <dl className="shp-spec">
            {product.specs.map((spec, index) => (
              <div key={`${index}-${spec.label}`} style={{ display: 'contents' }}>
                <dt>{spec.label}</dt>
                <dd>{spec.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </>
  );
}

/** 它的回答从哪里来: its sources by kind as one bar, and the ones its public answers cited. */
function Knowledge({ ree, mix, cited, t, n }: { ree: PublicRee; mix: Awaited<ReturnType<typeof reeSourceMix>>; cited: Awaited<ReturnType<typeof reeCitedSources>>; t: Messages; n: (value: number) => string }) {
  const k = t.share.page.knows;
  const total = mix.reduce((sum, entry) => sum + entry.count, 0);
  if (!total && !cited.length) return null;
  return (
    <section className="shp-card" aria-labelledby="shp-knows">
      <h2 id="shp-knows">{k.heading}</h2>
      <p className="pub-fine">{fill(plural(ree.sources, k.lede), { name: ree.name, n: n(ree.sources) })}</p>
      {total > 0 && (
        <>
          <div className="shp-kbar" role="img" aria-label={k.mix}>
            {mix.map((entry, index) => (
              <i key={entry.kind} className={`shp-tone-${(index + 1) % 6}`} style={{ flex: entry.count }} />
            ))}
          </div>
          <ul className="shp-klegend">
            {mix.map((entry, index) => (
              <li key={entry.kind}>
                <i className={`shp-tone-${(index + 1) % 6}`} />
                {t.common.kinds[entry.kind]} {n(entry.count)}
              </li>
            ))}
          </ul>
        </>
      )}
      {cited.length > 0 && (
        <>
          <h3>{k.cited}</h3>
          <ul className="shp-cited">
            {cited.map((entry) => (
              <li key={entry.knowledgeId}>
                <b title={entry.title}>{entry.title}</b>
                <small>{entry.answers === 1 ? k.citedOne : fill(k.citedCount, { n: n(entry.answers) })}</small>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
