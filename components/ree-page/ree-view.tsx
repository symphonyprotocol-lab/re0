'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AskBox, prefillAsk } from '@/components/ask/ask-box';
import { openingAsk, preloadsAskBox } from '@/components/ask/compose-link';
import { askDraftKey } from '@/components/ask/drafts';
import { composeHref } from '@/components/ask/rules';
import { RoleTag } from '@/components/content/bits';
import { FavoriteButton } from '@/components/content/favorite-button';
import { ReeCover } from '@/components/content/ree-card';
import { ShareButton } from '@/components/content/share-button';
import { TopBar } from '@/components/content/top-bar';
import { PublicVisit, rememberExploreReturn, useExploreReturn } from '@/components/discover/public-visit';
import { ReeAnswers, type AnsweredPosts } from '@/components/ree-page/answers';
import { ReeAuthor } from '@/components/ree-page/author';
import { ReeComments } from '@/components/ree-page/comments';
import { OtherRees } from '@/components/ree-page/other-rees';
import { reeTabAddress, reeTabOfHash, type ReeTab } from '@/components/ree-page/rules';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { Tabs } from '@/components/ui/kit/choices';
import { Badge, Button, buttonClass, Note, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatRelative } from '@/i18n/format';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { publicTags } from '@/lib/domain/explore';
import { askOption, REE_ASK_ANCHOR } from '@/lib/domain/post';
import type { ReeCommentPage } from '@/lib/domain/ree-comment';
import type { PublicList, PublicRee } from '@/lib/services/public-rees';
import type { SourceMix } from '@/lib/services/share-landing';
import './ree-page.css';

const RELATED = 3;
const SAMPLES = 3;

export interface ReeViewProps {
  ree: PublicRee;
  tab: ReeTab;
  viewerId?: string;
  now: number;
  /** null, like the rest, where there is none to show: the owner's preview. */
  related: PublicList | null;
  author: PublicList | null;
  comments: ReeCommentPage | null;
  posts: AnsweredPosts | null;
  /** Its ready sources by kind. Never their titles. */
  mix?: readonly SourceMix[];
  /** 已回答的问题, from the server (examples.tsx). */
  examples?: ReactNode;
  favoriteIds?: string[];
  /** The owner's preview: the page as others see it, with nothing to press. `coverSrc` replaces the cover (one that is not saved yet). */
  preview?: { coverSrc?: string | null };
}

/**
 * A public Ree's page: who it is and what it has done, the box that asks
 * it, then 回答的帖子, 评论 and 介绍. All three are in the page's HTML; the
 * tabs only choose which one shows.
 */
export function ReeView({ ree, tab: asked, viewerId, now, related, author, comments, posts, mix = [], examples, favoriteIds, preview }: ReeViewProps) {
  const { t, locale } = useI18n();
  const p = t.discover.public;
  const q = p.qa;
  const x = t.reePage;
  const n = (value: number) => formatNumber(value, locale);
  const self = `/r/${ree.slug}`;
  const ready = ree.sources > 0;
  const owner = Boolean(viewerId) && viewerId === ree.ownerId;
  const mark = { id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color };
  const category = t.common.categories[ree.category as keyof typeof t.common.categories] ?? ree.category;
  const price = owner ? QUERY_BASE_FEE : ree.price;
  const draftKey = askDraftKey(ree.slug);
  const login = (back: string) => `/login?returnTo=${encodeURIComponent(back)}`;
  /* Where this page was opened from, kept out of its links. */
  const from = useExploreReturn(ree.slug, !preview);

  const [tab, setTab] = useState(asked);
  useEffect(() => {
    const named = reeTabOfHash(window.location.hash);
    if (named) setTab(named);
  }, []);
  function choose(next: ReeTab) {
    setTab(next);
    if (!preview) window.history.replaceState(window.history.state, '', reeTabAddress(window.location.pathname, window.location.search, next));
  }

  const title = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  function goAsk() {
    box.current?.scrollIntoView({ block: 'center' });
    (box.current?.querySelector('textarea') ?? box.current?.querySelector<HTMLElement>('a, button'))?.focus({ preventScroll: true });
  }
  /* Coming back from signing in (`#ask`): a hash only scrolls to what was there when the page first drew. */
  useEffect(() => {
    if (window.location.hash === `#${REE_ASK_ANCHOR}`) box.current?.scrollIntoView({ block: 'center' });
  }, []);

  const figures: [string, string][] = [
    /* Only numbers that say something: "0 answers" makes a new Ree look empty. */
    ...(ree.answers > 0 ? [[n(ree.answers), p.answers] as [string, string]] : []),
    ...(ree.positiveRate !== null ? [[`${ree.positiveRate}%`, p.rating] as [string, string]] : []),
    ...(posts && posts.total > 0 ? [[n(posts.total), q.count] as [string, string]] : []),
    [n(ree.sources), p.sources],
  ];
  const total = mix.reduce((sum, entry) => sum + entry.count, 0);
  const samples = ree.sampleQuestions.slice(0, SAMPLES);
  const manage: [IconName, string, string][] = [
    ['settings', x.settings, 'settings'],
    ['book', x.knowledgeBase, 'knowledge'],
    ['chart', x.statistics, 'statistics'],
    ['user', x.preview, 'preview'],
  ];

  return (
    <>
      {!preview && (
        <>
          <PublicVisit from={from} />
          <TopBar anchor={title}>
            <ReeMarkAvatar ree={mark} size={34} />
            <div className="thinbar-id">
              <b>{ree.name}</b>
              <small>
                <RoleTag role={ree.role} />
                <span>{fill(x.price, { n: n(price) })}</span>
              </small>
            </div>
            {owner && (
              <Link href={`/rees/${ree.id}/settings`} className={buttonClass('secondary', { small: true })}>
                {x.settings}
              </Link>
            )}
            <Button look="primary" small icon="chat" disabled={!ready} onClick={goAsk}>
              {x.ask}
            </Button>
          </TopBar>
          <Link href={from} className="ui-link reepg-back">
            <Icon name="arrowLeft" className="" />
            {p.back}
          </Link>
        </>
      )}

      {owner && !preview && (
        <nav className="ui-card reepg-owner" aria-label={x.own}>
          <span>
            <b>{x.own}</b>
            <Badge tone="ok" icon="check">
              {x.published}
            </Badge>
          </span>
          {manage.map(([icon, label, page]) => (
            <Link key={page} href={`/rees/${ree.id}/${page}`} className={buttonClass('secondary', { small: true })}>
              <Icon name={icon} className="" />
              {label}
            </Link>
          ))}
        </nav>
      )}

      <div className="reepg">
        <div className="reepg-main">
          <header className="reepg-hero">
            <div className="reepg-cover">
              {/* eslint-disable-next-line @next/next/no-img-element -- a picture only the owner's browser has */}
              {preview?.coverSrc ? <img src={preview.coverSrc} alt="" className="rcard-img" /> : <ReeCover ree={preview?.coverSrc === null ? { ...ree, coverBlob: null } : ree} />}
            </div>
            <div ref={title} className="reepg-title">
              <span className="reepg-avatar">
                <ReeMarkAvatar ree={mark} size={84} />
              </span>
              <div className="reepg-name">
                <h1 className="ui-h1">{ree.name}</h1>
                <p>
                  <button type="button" onClick={() => choose('intro')}>
                    {fill(p.by, { name: ree.ownerName })}
                  </button>
                  <RoleTag role={ree.role} />
                  <span>· {p.publicRee}</span>
                  <span>· {fill(x.updated, { time: formatRelative(ree.updatedAt, now, locale, q.justNow) })}</span>
                </p>
              </div>
              {!preview && (
                <div className="reepg-acts">
                  {!owner && <FavoriteButton ree={ree} favorite={favoriteIds?.includes(ree.id)} returnTo={self} look="button" />}
                  <ShareButton ree={ree} />
                  {/* A public post that names this Ree, so it answers first. */}
                  {ree.takesPosts &&
                    ready &&
                    (viewerId ? (
                      <Link href={composeHref(self, '', { ree: ree.id, name: ree.name })} scroll={false} className={buttonClass('white', { small: true })} onClick={openingAsk} {...preloadsAskBox}>
                        <Icon name="plus" className="" />
                        {t.posts.rees.askIt}
                      </Link>
                    ) : (
                      <Link rel="nofollow" href={login(composeHref(self, '', { ree: ree.id, name: ree.name }))} className={buttonClass('white', { small: true })}>
                        <Icon name="plus" className="" />
                        {t.posts.rees.askIt}
                      </Link>
                    ))}
                </div>
              )}
            </div>
            <p className="reepg-intro">{ree.description}</p>
            <ul className="reepg-tags">
              <li>
                <Link href={`/explore?category=${ree.category}`} className="ui-chip">
                  {category}
                </Link>
              </li>
              {publicTags(ree.tags, category).map((tag) => (
                <li key={tag}>
                  <Link href={`/explore?q=${encodeURIComponent(tag)}`} className="ui-chip">
                    {tag}
                  </Link>
                </li>
              ))}
            </ul>
            <dl className="reepg-figures">
              {figures.map(([value, label]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </header>

          <section ref={box} id={REE_ASK_ANCHOR} className="reepg-ask" aria-label={fill(t.posts.ask.heading, { name: ree.name })}>
            {preview ? (
              <Note>{q.previewNote}</Note>
            ) : !ready ? (
              <Note icon="clock">{p.anonymous.noSources}</Note>
            ) : (
              <>
                <AskBox
                  owner={viewerId ?? null}
                  ree={{ id: ree.id, name: ree.name, option: askOption(ree, owner), takesPosts: ree.takesPosts }}
                  draftKey={draftKey}
                  loginHref={viewerId ? null : login(`${self}#${REE_ASK_ANCHOR}`)}
                />
                {owner && <p className="ui-small">{fill(p.ownerNote, { base: QUERY_BASE_FEE })}</p>}
                {samples.length > 0 && (
                  <div className="reepg-samples">
                    <span className="ui-small">{x.tryAsking}</span>
                    {samples.map((question) => (
                      <button key={question} type="button" className="ui-chip" title={question} onClick={() => prefillAsk(draftKey, question)}>
                        <Icon name="chat" className="" />
                        <span>{question}</span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>

          {examples}

          <div className="reepg-tabs">
            <Tabs
              id="ree"
              label={q.tabs}
              value={tab}
              onChange={choose}
              items={[
                { key: 'qa', label: q.tab, count: posts?.total || undefined },
                { key: 'comments', label: p.comments.heading, count: comments?.total || undefined },
                { key: 'intro', label: q.introTab },
              ]}
            />
          </div>
          <div role="tabpanel" id="ree-panel" aria-labelledby={`ree-${tab}`}>
            <div hidden={tab !== 'qa'}>{posts && <ReeAnswers key={ree.id} reeId={ree.id} initial={posts} signedIn={Boolean(viewerId)} owner={owner && !preview} now={now} />}</div>
            <div hidden={tab !== 'comments'}>
              {comments ? (
                <ReeComments key={ree.id} reeId={ree.id} initial={comments} signedIn={Boolean(viewerId)} loginHref={login(`${self}#comments`)} now={now} />
              ) : (
                <Note>{q.previewNote}</Note>
              )}
            </div>
            <div hidden={tab !== 'intro'} className="reepg-about">
              {samples.length > 0 && (
                <section className="ui-card reepg-section" aria-labelledby="reepg-topics">
                  <h2 id="reepg-topics" className="ui-h3">
                    {p.topics}
                  </h2>
                  <ol className="reepg-topics">
                    {samples.map((question) => (
                      <li key={question}>{question}</li>
                    ))}
                  </ol>
                </section>
              )}
              {total > 0 && (
                <section className="ui-card reepg-section" aria-labelledby="reepg-knowledge">
                  <h2 id="reepg-knowledge" className="ui-h3">
                    {x.knowledge}
                  </h2>
                  <div className="reepg-mix" aria-hidden="true">
                    {mix.map((entry) => (
                      <i key={entry.kind} style={{ flexGrow: entry.count }} />
                    ))}
                  </div>
                  <ul className="reepg-legend">
                    {mix.map((entry) => (
                      <li key={entry.kind}>
                        {t.common.kinds[entry.kind]} {n(entry.count)}
                      </li>
                    ))}
                  </ul>
                  <p className="ui-small">{x.knowledgeNote}</p>
                </section>
              )}
              <ReeAuthor author={{ name: ree.ownerName, avatar: ree.ownerAvatar, role: ree.role, title: ree.ownerTitle, description: ree.ownerDescription, website: ree.ownerWebsite, socialContacts: ree.ownerSocialContacts }} />
              {author && <OtherRees key={ree.id} reeId={ree.id} ownerName={ree.ownerName} initial={author} favoriteIds={favoriteIds} from={from} returnTo={`${self}?tab=intro`} viewerId={viewerId} />}
            </div>
          </div>
        </div>

        <aside className="reepg-side" aria-label={p.use}>
          <section className="ui-card reepg-price" aria-label={p.perAnswer}>
            <div>
              <h2>{p.perAnswer}</h2>
              <p>
                <b className="ui-num">{n(ree.price)}</b> credits
              </p>
            </div>
            <dl>
              <dt>{p.base}</dt>
              <dd>{n(QUERY_BASE_FEE)}</dd>
              <dt>{p.fee}</dt>
              <dd>{n(ree.queryFee)}</dd>
            </dl>
            <p className="ui-small">{p.onlySuccess}</p>
            <p className="reepg-trust">
              <Icon name="shield" className="" />
              {ready ? p.trustReady : p.trustPreparing}
            </p>
            <span>
              <Badge tone={ready ? 'ok' : 'warn'} icon={ready ? 'check' : 'clock'}>
                {ready ? p.ready : p.preparing}
              </Badge>
            </span>
            <Button icon="chat" disabled={Boolean(preview) || !ready} onClick={goAsk}>
              {t.posts.ask.jump}
            </Button>
            {!preview && <p className="ui-small">{t.posts.ask.jumpHint}</p>}
          </section>
          {related && related.items.length > 0 && (
            <section className="ui-card reepg-section" aria-labelledby="reepg-related">
              <h2 id="reepg-related" className="ui-h3">
                {p.related}
              </h2>
              <ul>
                {related.items.slice(0, RELATED).map((item) => (
                  <li key={item.id} className="reepg-mini">
                    <Link href={`/r/${item.slug}`} onClick={() => rememberExploreReturn(item.slug, from)}>
                      <span className="reepg-mini-cover">
                        <ReeCover ree={item} />
                      </span>
                      <span>
                        <b>{item.name}</b>
                        <small>{fill(q.relatedAnswers, { n: n(item.answers) })}</small>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              <Link href={`/explore?category=${ree.category}`} className="ui-link">
                {q.relatedMore}
                <Icon name="arrow" className="" />
              </Link>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
