'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import { isShared, type PostView } from '@/lib/domain/post';
import { withoutCitations } from '@/lib/domain/answer-blocks';
import { Action, actionClass } from '@/components/content/bits';
import { PostImageThumb } from '@/components/content/post-images';
import { changeMarks, firstMarks, receiveMarks, type PostMarks } from '@/components/content/post-marks';
import { ChannelChips, PostHelpful, PostMeta, PostSave, PostState, QuoteCard, useCopyPostLink } from '@/components/content/post-parts';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Badge, Citation, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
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
 */
export function PostCard({ post: latest, now, signedIn, loginHref, footer }: {
  post: PostView;
  /** When the page was rendered, so the server and the browser say the same "3 小时前". */
  now: number;
  signedIn: boolean;
  /** Where a visitor signs in to vote or save; by default it comes back to the post. */
  loginHref?: string;
  footer?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const c = t.posts.card;
  /* Everything is as the page has it now, but for the reader's own votes and saves since. */
  const [kept, setMarks] = useState(() => firstMarks(latest));
  const marks = receiveMarks(kept, latest);
  if (marks !== kept) setMarks(marks);
  const post = { ...latest, ...marks.shown };
  const change = (next: Partial<PostMarks>) => setMarks((current) => changeMarks(current, latest.id, next));
  const copyLink = useCopyPostLink(post.id);
  const href = `/p/${post.id}`;
  const isPrivate = post.visibility === 'private';
  const top = post.answers[0];
  const ai = post.answerState === 'done' && (post.aiAnswer?.state === 'answered' || post.aiAnswer?.state === 'skipped_balance') ? post.aiAnswer : null;
  const title = (isPrivate && post.title) || post.question;
  const n = (value: number) => formatNumber(value, locale);
  return (
    <article className="ui-card pcard" aria-label={title}>
      <PostMeta post={post} now={now} />
      <h3 className="pcard-q">
        <Link href={href}>{title}</Link>
      </h3>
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
      ) : (
        <PostState post={post} />
      )}
      <div className="pcard-foot">
        {post.answered > 0 ? (
          <Link href={`${href}#answers`} className="ui-link">
            {fill(t.content.post.viewAnswers, { n: n(post.answered) })}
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
            {fill(c.followups, { n: n(post.followupCount) })}
          </Link>
        )}
        {isShared(post) && (
          <div className="pcard-acts">
            <PostHelpful post={post} signedIn={signedIn} loginHref={loginHref} onChange={change} />
            <PostSave post={post} signedIn={signedIn} loginHref={loginHref} onChange={(saved) => change({ saved })} />
            <Action icon="link" title={c.share} label={c.share} onClick={() => void copyLink()} />
          </div>
        )}
      </div>
      {footer}
    </article>
  );
}
