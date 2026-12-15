'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import type { FeedTab, PostPage, PostView } from '@/lib/domain/post';
import { withoutCitations } from '@/lib/domain/answer-blocks';
import { avatarColor } from '@/lib/domain/ree-mark';
import { answerRee } from '@/components/content/answer';
import { Action } from '@/components/content/bits';
import { PostImageThumb } from '@/components/content/post-images';
import { ChannelChips, PostHelpful, PostMeta, PostSave, PostState, QuoteCard, useCopyPostLink } from '@/components/content/post-parts';
import { useMore } from '@/components/content/use-more';
import { UnansweredActions } from '@/components/explore/unanswered-actions';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { TileSkeleton } from '@/components/ui/kit/discover';
import { Badge, buttonClass, Citation, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, plural } from '@/i18n/format';
import '@/components/content/post.css';
import './explore.css';

/**
 * A post in Explore's 帖子 (v47 `.pcard`): who asked, the question, the top
 * answer (else the AI's, else where the post stands), and how many Rees
 * answered. One no Ree has answered yet (v48 unanswered card) offers to
 * build a Ree for it, to have one's own Ree answer it, and to be told when
 * one does. The card keeps its own votes, saves and follow.
 */
function ExplorePostCard({ post: initial, now, signedIn, hasRees }: { post: PostView; now: number; signedIn: boolean; hasRees: boolean }) {
  const { t, locale } = useI18n();
  const x = t.explore;
  const c = t.posts.card;
  const [post, setPost] = useState(initial);
  const copyLink = useCopyPostLink(post.id);
  const href = `/p/${post.id}`;
  const shown = post.status === 'published' && !post.deleted;
  const top = post.answers[0];
  const ai = post.answerState === 'done' && (post.aiAnswer?.state === 'answered' || post.aiAnswer?.state === 'skipped_balance') ? post.aiAnswer : null;
  /* No Ree has answered it (the AI's answer, if any, shown in its place): the unanswered card's actions. */
  const waiting = shown && post.answerState === 'done' && post.answered === 0 && post.visibility === 'public';
  const unanswered = waiting && !ai;
  const n = (value: number) => formatNumber(value, locale);
  return (
    <article className="ui-card pcard xpl-pcard" aria-label={post.question}>
      <PostMeta post={post} now={now} />
      <h2 className="pcard-q">
        <Link href={href}>{post.question}</Link>
      </h2>
      <ChannelChips channels={post.channels} />
      <PostImageThumb images={post.images} />
      {post.quote && <QuoteCard quote={post.quote} now={now} />}
      {top ? (
        <div className="pcard-a" style={{ '--c': `var(--color-re-${avatarColor(answerRee(top))})` } as CSSProperties}>
          <ReeMarkAvatar ree={answerRee(top)} size={30} />
          <div>
            <b>
              {top.reeName}
              {top.official && <Badge tone="ok">{c.official}</Badge>}
            </b>
            <p>{withoutCitations(top.text)}</p>
            {top.citations[0] && <Citation index={top.citations[0].index} title={top.citations[0].title} />}
          </div>
        </div>
      ) : ai ? (
        /* Not a Ree's: greyed, and it says so. */
        <div className="pcard-a is-ai">
          <span className="pcard-ai" aria-hidden="true">
            <Icon name="sparkle" className="" />
          </span>
          <div>
            <b>{ai.state === 'answered' ? t.posts.ai.preview : t.posts.ai.previewSkipped}</b>
            {ai.state === 'answered' && <p>{ai.text}</p>}
          </div>
        </div>
      ) : unanswered ? (
        <div className="pcard-empty">
          <Icon name="clock" className="" />
          <div>
            <b>{x.noAnswerYet}</b>
            <p>{x.notifyAsker}</p>
          </div>
        </div>
      ) : (
        <PostState post={post} />
      )}
      {waiting && <UnansweredActions post={post} signedIn={signedIn} hasRees={hasRees} onFollow={(following) => setPost((current) => ({ ...current, following }))} />}
      {/* The design's unanswered card has its actions in place of the foot; one with the AI's answer keeps its foot under them. */}
      {!unanswered && (
        <div className="pcard-foot">
          <div className="xpl-foot-lead">
            {post.answered > 0 ? (
              <Link href={`${href}#answers`} className="xpl-more">
                {fill(plural(post.answered, x.answered), { n: n(post.answered) })}{' '}
                {/* Left out where the card is narrow (explore.css), so the foot stays one row. */}
                <span className="xpl-more-all">· {x.seeAll}</span>
                <Icon name="arrow" className="" />
              </Link>
            ) : (
              <Link href={href} className="xpl-more">
                {x.seeAll}
                <Icon name="arrow" className="" />
              </Link>
            )}
            {post.followupCount > 0 && (
              <Link href={`${href}#followup`} className="content-act">
                <Icon name="reply" className="" />
                {fill(plural(post.followupCount, c.followups), { n: n(post.followupCount) })}
              </Link>
            )}
          </div>
          <div className="pcard-acts">
            <PostHelpful post={post} signedIn={signedIn} onChange={(vote) => setPost((current) => ({ ...current, ...vote }))} />
            <PostSave post={post} signedIn={signedIn} onChange={(saved) => setPost((current) => ({ ...current, saved }))} />
            {shown && <Action icon="share" title={c.share} label={c.share} onClick={() => void copyLink()} />}
          </div>
        </div>
      )}
    </article>
  );
}

/**
 * Explore's posts from the feed's API: the first page from the server, the
 * rest as it scrolls. `q` searches them. For another tab or search, give it
 * a new `key`.
 */
export function PostsFeed({ tab, q, initial, now, signedIn, hasRees = false, empty }: { tab: FeedTab; q: string | null; initial: PostPage; now: number; signedIn: boolean; hasRees?: boolean; empty: ReactNode }) {
  const { t } = useI18n();
  const x = t.explore;
  const { page, foot } = useMore<PostView>(
    initial,
    async (cursor) => {
      const params = new URLSearchParams({ tab, cursor, ...(q && { q }) });
      const response = await fetch(`/api/posts?${params}`, { headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(String(response.status));
      return (await response.json()) as PostPage;
    },
    (post) => post.id,
  );
  if (page.items.length === 0) return <>{empty}</>;
  return (
    <>
      <div className="xpl-plist" aria-busy={foot.loading || undefined}>
        {page.items.map((post) => (
          <ExplorePostCard key={post.id} post={post} now={now} signedIn={signedIn} hasRees={hasRees} />
        ))}
      </div>
      <div ref={foot.sentinel} className="xpl-lend is-posts">
        {!foot.more ? (
          foot.grew && <p>{t.posts.home.end}</p>
        ) : foot.failed ? (
          <>
            <p role="alert">{x.postsFailed}</p>
            <button type="button" className={buttonClass('secondary', { small: true })} onClick={foot.onMore}>
              {x.retry}
            </button>
          </>
        ) : (
          <>
            <TileSkeleton post />
            <p role="status">{x.loadingPosts}</p>
            {!foot.observing && (
              <button type="button" className={buttonClass('secondary', { small: true })} disabled={foot.loading} onClick={foot.onMore}>
                {t.posts.home.more}
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}
