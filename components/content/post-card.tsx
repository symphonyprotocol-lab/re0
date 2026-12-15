'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import { isShared, type PostView } from '@/lib/domain/post';
import { withoutCitations } from '@/lib/domain/answer-blocks';
import { Action, actionClass } from '@/components/content/bits';
import { PostImageThumb } from '@/components/content/post-images';
import { acceptVote, changeMarks, firstMarks, receiveMarks } from '@/components/content/post-marks';
import { MineAi, MineExtras, MineMeta, MineMore, MineState } from '@/components/content/post-mine';
import { ChannelChips, PostHelpful, PostMeta, PostSave, PostState, QuoteCard, useCopyPostLink } from '@/components/content/post-parts';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Badge, Citation, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, plural } from '@/i18n/format';
import { answerRee } from '@/components/content/answer';
import { avatarColor } from '@/lib/domain/ree-mark';
import './post.css';

/**
 * One post in a list: who asked and when, the question, what it quotes, and
 * the top answer (else the AI's, else where the post stands). The question,
 * 查看全部 and the follow-ups all open the post.
 *
 * A private post (only ever in its author's own list) shows its rename. One
 * that others cannot see has no 有帮助, save or link. `footer`: one more
 * row, such as a Ree owner's 置顶 and 隐藏. It always shows `post` as it is
 * now, with the reader's own votes and saves since (post-marks.ts).
 *
 * The question is an h2: a list of cards sits right under its page's h1
 * (a Ree page's answers, a channel, Explore's posts), and an h3 there skips
 * a level (Lighthouse heading-order, 2026-12-15). It looks the same either
 * way (post.css styles `.pcard-q`).
 *
 * `mine`: on its author's own list (我的帖子, v47 mpCard): the post's marks,
 * where it stands as one line, its topics as labels, and 打开帖子 when no
 * Ree has answered. `'trash'`: it is in the trash, so nothing but opening it.
 */
export function PostCard({ post: latest, now, signedIn, loginHref, footer, mine = false }: {
  post: PostView;
  /** When the page was rendered, so the server and the browser say the same "3 小时前". */
  now: number;
  signedIn: boolean;
  /** Where a visitor signs in to vote or save; by default it comes back to the post. */
  loginHref?: string;
  footer?: ReactNode;
  mine?: boolean | 'trash';
}) {
  const { t, locale } = useI18n();
  const c = t.posts.card;
  /* Everything is as the page has it now, but for the reader's own votes and saves since. */
  const [kept, setMarks] = useState(() => firstMarks(latest));
  const marks = receiveMarks(kept, latest);
  if (marks !== kept) setMarks(marks);
  const post = { ...latest, ...marks.shown };
  const copyLink = useCopyPostLink(post.id);
  const href = `/p/${post.id}`;
  const isPrivate = post.visibility === 'private';
  const top = post.answers[0];
  const ai = post.answerState === 'done' && (post.aiAnswer?.state === 'answered' || post.aiAnswer?.state === 'skipped_balance') ? post.aiAnswer : null;
  const title = (isPrivate && post.title) || post.question;
  const n = (value: number) => formatNumber(value, locale);
  if (mine) {
    const trash = mine === 'trash';
    const live = post.status === 'published' && !post.deleted;
    return (
      <article className="ui-card pcard is-mine" aria-label={title}>
        <MineMeta post={post} now={now} trash={trash} />
        <h2 className="pcard-q">
          <Link href={href}>{title}</Link>
        </h2>
        <MineExtras post={post} />
        {post.quote && <QuoteCard quote={post.quote} now={now} />}
        <MineAi post={post} />
        {top && (
          <div className="pcard-a" style={{ '--c': `var(--color-re-${avatarColor(answerRee(top))})` } as CSSProperties}>
            <ReeMarkAvatar ree={answerRee(top)} size={30} />
            <div>
              <b>
                {top.reeName}
                {top.official && <Badge tone="ok">{c.official}</Badge>}
              </b>
              <p>{withoutCitations(top.text)}</p>
            </div>
          </div>
        )}
        <MineState post={post} />
        <div className="pcard-foot">
          <MineMore post={post} href={href} />
          {post.followupCount > 0 && <span className="pcard-fine">{fill(plural(post.followupCount, c.followups), { n: n(post.followupCount) })}</span>}
          {!isPrivate && live && !trash && (
            <div className="pcard-acts">
              <PostHelpful key={`vote-${post.id}`} post={post} signedIn={signedIn} loginHref={loginHref} onChange={(vote, before) => setMarks((current) => acceptVote(current, latest.id, before, vote))} />
              <PostSave key={`save-${post.id}`} post={post} signedIn={signedIn} loginHref={loginHref} onChange={(saved) => setMarks((current) => changeMarks(current, latest.id, { saved }))} />
              <Action icon="link" title={c.share} label={c.share} onClick={() => void copyLink()} />
            </div>
          )}
        </div>
        {footer}
      </article>
    );
  }
  return (
    <article className="ui-card pcard" aria-label={title}>
      <PostMeta post={post} now={now} />
      <h2 className="pcard-q">
        <Link href={href}>{title}</Link>
      </h2>
      <ChannelChips channels={post.channels} />
      <PostImageThumb images={post.images} />
      {post.quote && <QuoteCard quote={post.quote} now={now} />}
      {/* A post that is not published says so first, whatever is under it. */}
      {post.status !== 'published' && <PostState post={post} />}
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
      ) : (
        post.status === 'published' && <PostState post={post} />
      )}
      <div className="pcard-foot">
        {post.answered > 0 ? (
          <Link href={`${href}#answers`} className="ui-link">
            {fill(plural(post.answered, t.explore.answered), { n: n(post.answered) })} · {t.explore.seeAll}
            <Icon name="arrow" className="" />
          </Link>
        ) : (
          <Link href={href} className={actionClass()} aria-label={`${c.answers} ${n(post.answered)}`} title={c.answers}>
            <Icon name="chat" className="" />
            {n(post.answered)}
          </Link>
        )}
        {post.followupCount > 0 && (
          <Link href={`${href}#followup`} className={actionClass()}>
            <Icon name="reply" className="" />
            {fill(plural(post.followupCount, c.followups), { n: n(post.followupCount) })}
          </Link>
        )}
        {isShared(post) && (
          <div className="pcard-acts">
            {/* Another post has buttons of its own: the last one's request does not hold them. */}
            <PostHelpful key={`vote-${post.id}`} post={post} signedIn={signedIn} loginHref={loginHref} onChange={(vote, before) => setMarks((current) => acceptVote(current, latest.id, before, vote))} />
            <PostSave key={`save-${post.id}`} post={post} signedIn={signedIn} loginHref={loginHref} onChange={(saved) => setMarks((current) => changeMarks(current, latest.id, { saved }))} />
            <Action icon="share" title={c.share} label={c.share} onClick={() => void copyLink()} />
          </div>
        )}
      </div>
      {footer}
    </article>
  );
}
