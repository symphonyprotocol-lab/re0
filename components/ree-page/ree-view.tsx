'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AskBox, prefillAsk } from '@/components/ask/ask-box';
import { askDraftKey } from '@/components/ask/drafts';
import { RoleTag } from '@/components/content/bits';
import { FavoriteButton } from '@/components/content/favorite-button';
import { ReeCover } from '@/components/content/ree-card';
import { ShareButton } from '@/components/content/share-button';
import { TopBar } from '@/components/content/top-bar';
import { PublicVisit, rememberExploreReturn, useExploreReturn } from '@/components/discover/public-visit';
import { PageBack } from '@/components/ui/kit/back-link';
import { ReeAnswers, type AnsweredPosts } from '@/components/ree-page/answers';
import { ReeAuthor } from '@/components/ree-page/author';
import { ReeComments } from '@/components/ree-page/comments';
import { OtherRees } from '@/components/ree-page/other-rees';
import { reeTabAddress, reeTabOfHash, type ReeTab } from '@/components/ree-page/rules';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { Tabs } from '@/components/ui/kit/choices';
import { Badge, Button, buttonClass, Note, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { Tag } from '@/components/ui/kit/showcase';
import { StatTiles } from '@/components/ui/kit/stat-tiles';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatRelative, plural } from '@/i18n/format';
import { QUERY_BASE_FEE, REE_LIMITS } from '@/lib/constants';
import { publicTags } from '@/lib/domain/explore';
import { knowledgeReadiness, type KnowledgeState, type ReeState } from '@/lib/domain/my-rees';
import { askOption, REE_ASK_ANCHOR } from '@/lib/domain/post';
import type { ReeCommentPage } from '@/lib/domain/ree-comment';
import type { PublicList, PublicRee } from '@/lib/services/public-rees';
import type { ReePageFigures } from '@/lib/services/ree-page';
import type { SourceMix } from '@/lib/services/share-landing';
import './ree-page.css';

const RELATED = 3;
/** Every sample question the owner wrote (v48: they show on the Ree page). */
const SAMPLES = REE_LIMITS.sampleQuestions;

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
  /** 本周提问, how much text it knows, and when it was made. */
  figures?: ReePageFigures | null;
  /** 已回答的问题, from the server (examples.tsx). */
  examples?: ReactNode;
  favoriteIds?: string[];
  /** The owner's preview: the page as others see it, with nothing to press. `coverSrc` replaces the cover (one that is not saved yet). */
  preview?: { coverSrc?: string | null };
}

/** 「11 月 24 日」 / 「24 Nov」, with the year only when it is not this year (design v47 oVia). */
function builtDate(value: Date | string, locale: 'zh' | 'en'): string {
  const date = new Date(value);
  const zone = 'Asia/Kuching';
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, ...options }).format(date);
  const thisYear = part({ year: 'numeric' }) === new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric' }).format(new Date());
  if (locale === 'zh') return `${thisYear ? '' : `${part({ year: 'numeric' })} 年 `}${part({ month: 'numeric' })} 月 ${part({ day: 'numeric' })} 日`;
  return part(thisYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Its state on the owner's preview, as 我的 Ree draws it (design v47 STATUS_IC). */
const STATE_BADGE: Record<ReeState, ['ok' | 'info' | 'mute' | 'err', IconName]> = {
  published: ['ok', 'globe'],
  unpublished: ['info', 'lock'],
  private: ['mute', 'lock'],
  moderated: ['err', 'shield'],
};

/**
 * 知识已就绪 only when every live source is ready; otherwise how many are,
 * and what the rest are doing (design v47 我的 Ree's wording). Only the
 * owner has those counts; anyone else gets what the ready count alone says.
 */
function KnowledgeBadge({ knowledge, readySources }: { knowledge?: KnowledgeState | null; readySources: number }) {
  const { t, locale } = useI18n();
  const x = t.reePage;
  const n = (value: number) => formatNumber(value, locale);
  const state = knowledge ? knowledgeReadiness(knowledge) : readySources > 0 ? 'ready' : 'none';
  if (state === 'none') {
    return (
      <Badge tone="warn" icon="clock">
        {t.discover.public.preparing}
      </Badge>
    );
  }
  if (state === 'ready' || !knowledge) {
    return (
      <Badge tone="ok" icon="check">
        {x.ready}
      </Badge>
    );
  }
  const text = fill(x.readiness[state], { ready: n(knowledge.ready), total: n(knowledge.total), n: n(state === 'failed' ? knowledge.failed : knowledge.total - knowledge.ready) });
  return (
    <Badge tone={state === 'failed' ? 'warn' : 'info'} icon={state === 'failed' ? 'alert' : 'loader'}>
      {text}
    </Badge>
  );
}

/** The preview card's heading: 「知识已就绪 · 12 个来源」, or the same line as the badge. */
function KnowledgeHeading({ knowledge, readySources }: { knowledge?: KnowledgeState | null; readySources: number }) {
  const { t, locale } = useI18n();
  const x = t.reePage;
  const n = (value: number) => formatNumber(value, locale);
  const state = knowledge ? knowledgeReadiness(knowledge) : readySources > 0 ? 'ready' : 'none';
  const [icon, text]: [IconName, string] =
    state === 'none'
      ? ['clock', t.discover.public.preparing]
      : state === 'ready' || !knowledge
        ? ['check', fill(plural(knowledge?.total ?? readySources, x.readyCount), { n: n(knowledge?.total ?? readySources) })]
        : [state === 'failed' ? 'alert' : 'loader', fill(x.readiness[state], { ready: n(knowledge.ready), total: n(knowledge.total), n: n(state === 'failed' ? knowledge.failed : knowledge.total - knowledge.ready) })];
  return (
    <>
      <Icon name={icon} className="" />
      {text}
    </>
  );
}

/**
 * A public Ree's page (design v47 「Ree 页」): who it is and what it has
 * done, the box that asks it, then 回答, 评论 and 介绍. All three are in the
 * page's HTML; the tabs only choose which one shows.
 */
export function ReeView({ ree, tab: asked, viewerId, now, related, author, comments, posts, mix = [], figures, examples, favoriteIds, preview }: ReeViewProps) {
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
  const draftKey = askDraftKey(ree.slug);
  const login = (back: string) => `/login?returnTo=${encodeURIComponent(back)}`;
  const updated = formatRelative(ree.updatedAt, now, locale, q.justNow);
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

  /*
   * Only numbers that say something: "0 answers" makes a new Ree look empty.
   * The owner's preview shows all four, as the mock-up does: 0, and — for a rate with no votes yet.
   */
  const all = Boolean(preview);
  const stats = [
    ...(all || ree.answers > 0 ? [{ value: n(ree.answers), label: x.figures.answers }] : []),
    ...(all || ree.positiveRate !== null ? [{ value: ree.positiveRate === null ? '—' : `${ree.positiveRate}%`, label: x.figures.helpful }] : []),
    { value: n(ree.sources), label: x.figures.sources },
    ...(all || (figures && figures.askedThisWeek > 0) ? [{ value: n(figures?.askedThisWeek ?? 0), label: x.figures.week }] : []),
  ];
  const total = mix.reduce((sum, entry) => sum + entry.count, 0);
  const samples = ree.sampleQuestions.slice(0, SAMPLES);
  const manage: [IconName, string, string][] = [
    ['pen', x.settings, 'settings'],
    ['book', fill(x.knowledgeBase, { n: n(ree.sources) }), 'knowledge'],
    ['chart', x.statistics, 'statistics'],
    ['eye', x.preview, 'preview'],
  ];

  return (
    <>
      {!preview && (
        <>
          <PublicVisit from={from} />
          <TopBar anchor={title}>
            <ReeMarkAvatar ree={mark} size={36} />
            <div className="thinbar-id">
              <b>{ree.name}</b>
              <small>
                <RoleTag role={ree.role} />
                <span>{owner ? fill(x.ownPrice, { n: n(QUERY_BASE_FEE) }) : fill(x.price, { n: n(ree.price) })}</span>
              </small>
            </div>
            {owner && (
              <Link href={`/rees/${ree.id}/settings`} className={buttonClass('secondary', { small: true, className: 'thinbar-manage' })} aria-label={x.settings}>
                <Icon name="pen" className="" />
                <span>{x.settings}</span>
              </Link>
            )}
            {viewerId ? (
              <Button look="primary" small icon="msg" disabled={!ready} onClick={goAsk}>
                {x.ask}
              </Button>
            ) : (
              <Link rel="nofollow" href={login(`${self}#${REE_ASK_ANCHOR}`)} className={buttonClass('primary', { small: true })}>
                <Icon name="msg" className="" />
                {x.loginAsk}
              </Link>
            )}
          </TopBar>
          {/* Back where the reader came from on this site, else to the Explore list it was opened from (useExploreReturn), or Explore. */}
          <PageBack href={from} label={t.common.actions.back} />
        </>
      )}

      {owner && !preview && (
        <nav className="reepg-owner" aria-label={x.own}>
          <span className="reepg-owner-t">
            <Icon name="sparkle" className="" />
            <b>{x.own}</b>
            <Badge tone="ok" icon="check">
              {x.published}
            </Badge>
            {figures && <small>{fill(x.builtOn, { date: builtDate(figures.createdAt, locale) })}</small>}
          </span>
          <span className="reepg-owner-links">
            {manage.map(([icon, label, page]) => (
              <Link key={page} href={`/rees/${ree.id}/${page}`} className={buttonClass('secondary', { small: true })}>
                <Icon name={icon} className="" />
                {label}
              </Link>
            ))}
          </span>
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
                <h1>{ree.name}</h1>
                <p>
                  {!preview && x.byBefore && <span>{x.byBefore}</span>}
                  <button type="button" onClick={() => choose('intro')}>
                    {ree.ownerName}
                  </button>
                  {!preview && x.byAfter && <span>{x.byAfter}</span>}
                  <RoleTag role={ree.role} />
                  <span className="reepg-dot" aria-hidden="true">
                    ·
                  </span>
                  <span>{category}</span>
                  <span className="reepg-dot" aria-hidden="true">
                    ·
                  </span>
                  {preview && figures ? (
                    <Badge tone={STATE_BADGE[figures.state][0]} icon={STATE_BADGE[figures.state][1]}>
                      {x.states[figures.state]}
                    </Badge>
                  ) : (
                    <span>{fill(x.updated, { time: updated })}</span>
                  )}
                </p>
              </div>
              {!preview && (
                <div className="reepg-acts">
                  {owner ? (
                    <Link href={`/rees/${ree.id}/settings`} className={buttonClass('secondary', { small: true, className: 'reepg-edit' })}>
                      <Icon name="pen" className="" />
                      {x.edit}
                    </Link>
                  ) : (
                    <FavoriteButton ree={ree} favorite={favoriteIds?.includes(ree.id)} returnTo={self} look="cover" />
                  )}
                  <ShareButton ree={ree} state="public" look="raised" />
                </div>
              )}
            </div>
            <p className="reepg-intro">{ree.description}</p>
            {ree.tags.length > 0 && (
              <ul className="reepg-tags">
                {publicTags(ree.tags, category).map((tag) => (
                  <li key={tag}>{preview ? <Tag>{tag}</Tag> : <Link href={`/explore?q=${encodeURIComponent(tag)}`}>{tag}</Link>}</li>
                ))}
              </ul>
            )}
            <StatTiles label={x.figuresLabel} items={stats} />
          </header>

          {!preview && (
            <section ref={box} id={REE_ASK_ANCHOR} className="reepg-ask" aria-label={fill(t.posts.ask.heading, { name: ree.name })}>
              {!ready ? (
                <Note icon="clock">{p.anonymous.noSources}</Note>
              ) : (
                <>
                  {viewerId ? (
                    <AskBox owner={viewerId} ree={{ id: ree.id, name: ree.name, option: askOption(ree, owner), takesPosts: ree.takesPosts }} draftKey={draftKey} loginHref={null} />
                  ) : (
                    /* A visitor: no box to type in yet, only the way to one (design v47 box.out). */
                    <div className="reepg-askout">
                      <p>
                        <Icon name="msg" className="" />
                        <span>{fill(x.askOut, { name: ree.name })}</span>
                      </p>
                      <div>
                        <span>{x.loginHint}</span>
                        <Link rel="nofollow" href={login(`${self}#${REE_ASK_ANCHOR}`)} className={buttonClass('primary')}>
                          <Icon name="door" className="" />
                          {x.loginAsk}
                        </Link>
                      </div>
                    </div>
                  )}
                  {owner && <p className="reepg-fine">{fill(x.ownNote, { base: QUERY_BASE_FEE })}</p>}
                  {samples.length > 0 && (
                    <div className="reepg-samples">
                      <span>{x.tryAsking}</span>
                      {samples.map((question) =>
                        viewerId ? (
                          <button key={question} type="button" className="ui-chip" title={question} onClick={() => prefillAsk(draftKey, question)}>
                            <Icon name="msg" className="" />
                            <span>{question}</span>
                          </button>
                        ) : (
                          <Link key={question} rel="nofollow" href={login(`${self}#${REE_ASK_ANCHOR}`)} className="ui-chip" title={question} onClick={() => prefillAsk(draftKey, question)}>
                            <Icon name="msg" className="" />
                            <span>{question}</span>
                          </Link>
                        ),
                      )}
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {/* In the HTML whatever the tab, for crawlers; seen with 回答. */}
          {!owner && <div hidden={tab !== 'qa'}>{examples}</div>}

          <div className="reepg-tabs">
            <Tabs
              id="ree"
              label={q.tabs}
              value={tab}
              onChange={choose}
              items={[
                { key: 'qa', label: x.answersTab },
                { key: 'comments', label: p.comments.heading, count: comments?.total || undefined },
                { key: 'intro', label: q.introTab },
              ]}
            />
          </div>
          <div role="tabpanel" id="ree-panel" aria-labelledby={`ree-${tab}`}>
            <div hidden={tab !== 'qa'}>
              {posts ? (
                <ReeAnswers key={ree.id} reeId={ree.id} initial={posts} signedIn={Boolean(viewerId)} owner={owner && !preview} now={now} />
              ) : (
                preview && <Note icon="eye">{q.previewNote}</Note>
              )}
            </div>
            <div hidden={tab !== 'comments'}>
              {comments ? (
                <ReeComments key={ree.id} reeId={ree.id} initial={comments} signedIn={Boolean(viewerId)} loginHref={login(`${self}#comments`)} now={now} />
              ) : (
                <Note icon="msg">{q.previewNote}</Note>
              )}
            </div>
            <div hidden={tab !== 'intro'} className="reepg-about">
              {samples.length > 0 && (
                <section className="reepg-sec" aria-labelledby="reepg-topics">
                  <h2 id="reepg-topics">{x.topics}</h2>
                  <ol className="reepg-topics">
                    {samples.map((question) => (
                      <li key={question}>{question}</li>
                    ))}
                  </ol>
                </section>
              )}
              {total > 0 && (
                <section className="reepg-sec" aria-labelledby="reepg-knowledge">
                  <h2 id="reepg-knowledge">{x.knowledge}</h2>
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
                  <p className="reepg-fine">
                    {[fill(plural(total, x.sourceCount), { n: n(total) }), ...(figures && figures.characters > 0 ? [fill(x.characters, { n: n(figures.characters) })] : []), fill(x.lastUpdated, { time: updated })].join(' · ')}
                  </p>
                </section>
              )}
              <ReeAuthor author={{ name: ree.ownerName, avatar: ree.ownerAvatar, role: ree.role, title: ree.ownerTitle, description: ree.ownerDescription, website: ree.ownerWebsite, socialContacts: ree.ownerSocialContacts }}>
                {author && <OtherRees key={ree.id} reeId={ree.id} ownerName={ree.ownerName} initial={author} from={from} />}
              </ReeAuthor>
            </div>
          </div>
        </div>

        <aside className="reepg-side" aria-label={p.use}>
          {preview ? (
            /* The preview's one card (design v47 访客预览): what it knows, the fees, and the ask button it will have. */
            <section className="reepg-price is-preview" aria-labelledby="reepg-price">
              <h2 id="reepg-price">
                <KnowledgeHeading knowledge={figures?.knowledge} readySources={ree.sources} />
              </h2>
              <dl>
                <dt>{x.base}</dt>
                <dd>{n(QUERY_BASE_FEE)}</dd>
                <dt>{x.fee}</dt>
                <dd>{n(ree.queryFee)}</dd>
                <dt className="is-total">{x.perAnswer}</dt>
                <dd className="is-total">{fill(x.total, { n: n(ree.price) })}</dd>
              </dl>
              <Button look="primary" icon="msg" disabled>
                {t.posts.ask.jump}
              </Button>
              <p className="reepg-fine">{x.previewTrust}</p>
            </section>
          ) : (
            <section className="reepg-price" aria-labelledby="reepg-price">
              <div className="reepg-price-h">
                <h2 id="reepg-price">{x.perAnswer}</h2>
                <p>
                  <b>{n(ree.price)}</b> <small>{x.perUnit}</small>
                </p>
              </div>
              <dl>
                <dt>{x.base}</dt>
                <dd>{n(QUERY_BASE_FEE)}</dd>
                <dt>{x.fee}</dt>
                <dd>{ree.queryFee > 0 ? n(ree.queryFee) : x.noFee}</dd>
              </dl>
              <p className="reepg-trust">
                <Icon name="shield" className="" />
                {ready ? fill(plural(ree.sources, x.trust), { n: n(ree.sources) }) : p.trustPreparing}
              </p>
              <span>
                <KnowledgeBadge knowledge={figures?.knowledge} readySources={ree.sources} />
              </span>
            </section>
          )}
          {related && related.items.length > 0 && (
            <section className="reepg-rel" aria-labelledby="reepg-related">
              <h2 id="reepg-related">{x.related}</h2>
              <ul>
                {related.items.slice(0, RELATED).map((item) => (
                  <li key={item.id}>
                    <Link href={`/r/${item.slug}`} className="reepg-mini" onClick={() => rememberExploreReturn(item.slug, from)}>
                      <span className="reepg-mini-cover">
                        <ReeCover ree={item} />
                      </span>
                      <span>
                        <b>{item.name}</b>
                        <small>
                          {item.ownerName}
                          {item.role === 'official' && ` · ${x.official}`}
                        </small>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
