'use client';

import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { PostAuthor, PostQuote, PostView } from '@/lib/domain/post';
import { channelHref, hashtagSegments } from '@/lib/domain/hashtags';
import { Action, actionClass, Pending } from '@/components/content/bits';
import { useOneAtATime } from '@/components/content/one-at-a-time';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Badge, Note, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { avatarInitials, imageUrl } from '@/components/ui/ree-avatar';
import { useToast } from '@/components/ui/toast';
import type { Messages } from '@/i18n';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatRelative } from '@/i18n/format';
import './post.css';

/*
 * A post's pieces, on its card and on its page. Their data is the server's
 * `PostView`, which never holds the name of an anonymous author.
 */

/** Where a visitor signs in to act on a post, and comes back to. */
export const postLoginHref = (postId: string) => `/login?returnTo=${encodeURIComponent(`/p/${postId}`)}`;

export function authorName(t: Messages, author: PostAuthor): string {
  const c = t.posts.card;
  if (author.kind === 'user') return author.mine ? c.you : author.name;
  if (author.kind === 'example') return c.example;
  if (author.kind === 'visitor') return c.visitor;
  return author.mine ? c.you : c.someone;
}

/** The person who asked; "?" for anyone without a name. Beside the name, so hidden from screen readers. */
export function AuthorAvatar({ author, size }: { author: PostAuthor; size?: number }) {
  const src = author.kind === 'user' ? imageUrl(author.avatar) : null;
  /* The viewer's own is a little larger, in colour. */
  const me = 'mine' in author && author.mine;
  const side = size ?? (me ? 30 : 26);
  return (
    <span className={`post-person${me ? ' is-me' : ''}`} style={{ width: side, height: side }} aria-hidden="true">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- a small avatar, not an optimisable asset
        <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />
      ) : author.kind === 'user' ? (
        avatarInitials(author.name)
      ) : author.kind === 'example' ? (
        <Icon name="sparkle" className="" />
      ) : (
        '?'
      )}
    </span>
  );
}

/**
 * Who asked and when, then the post's marks: its category, or 私密 on a
 * private one, and its state for its author. On its page (`page`) it has
 * its category and then 公开 or 私密 · 仅你可见; the rest is said above it.
 */
export function PostMeta({ post, now, avatar, page = false }: { post: PostView; now: number; avatar?: number; page?: boolean }) {
  const { t, locale } = useI18n();
  const c = t.posts.card;
  const isPrivate = post.visibility === 'private';
  const category = post.category ? t.common.categories[post.category as keyof typeof t.common.categories] : undefined;
  return (
    <div className="pcard-meta">
      <AuthorAvatar author={post.author} size={avatar} />
      <b>{authorName(t, post.author)}</b>
      <span>· {formatRelative(post.createdAt, now, locale, t.discover.public.qa.justNow)}</span>
      {page ? (
        <>
          {category && <span className="post-cat">{category}</span>}
          <Visibility isPrivate={isPrivate} />
        </>
      ) : (
        <>
          {isPrivate ? <Badge icon="lock">{t.posts.page.privateBadge}</Badge> : category && <Badge>{category}</Badge>}
          {isPrivate && post.pinned && <Badge icon="pin">{t.posts.mine.pinned}</Badge>}
          {isPrivate && post.archived && <Badge icon="archive">{t.posts.mine.archived}</Badge>}
          {post.deleted && <Badge icon="trash">{c.trashed}</Badge>}
        </>
      )}
      {post.author.kind === 'example' && <Badge tone="info">{c.exampleTag}</Badge>}
    </div>
  );
}

/** 公开, or 私密 · 仅你可见: a small chip, blue or purple. */
export function Visibility({ isPrivate }: { isPrivate: boolean }) {
  const { t } = useI18n();
  return (
    <span className={`post-vis${isPrivate ? ' is-private' : ''}`}>
      <Icon name={isPrivate ? 'lock' : 'globe'} className="" />
      {isPrivate ? t.postPage.private : t.postPage.public}
    </span>
  );
}

/**
 * What a post quotes, on its page, in one line: 引用了, then the answer's
 * Ree and its words, or the quoted post's author and question. It opens
 * there. Once that can no longer be seen, only a line saying so is left.
 */
export function QuoteStrip({ quote }: { quote: PostQuote }) {
  const { t } = useI18n();
  const q = t.posts.quote;
  if (!quote.available) return <div className="pquote is-gone">{q.gone}</div>;
  const { answer } = quote;
  return (
    <Link href={`/p/${quote.postId}${answer ? `#a-${answer.id}` : ''}`} className="post-qstrip" aria-label={fill(q.open, { question: quote.question })}>
      <span className="post-qstrip-l">{t.postPage.quoting}</span>
      {/* The quote has no id for its Ree: its address is as lasting. */}
      {answer ? <ReeMarkAvatar ree={{ id: answer.reeSlug, name: answer.reeName, avatar: answer.reeAvatar, color: answer.reeColor }} size={28} /> : <AuthorAvatar author={quote.author} size={28} />}
      <span>
        <b>{answer ? answer.reeName : authorName(t, quote.author)}</b>
        {answer ? answer.text : quote.question}
      </span>
    </Link>
  );
}

/** A post's text, its `#tags` linking to the channels the post is filed under, and only those. */
export function HashtagText({ text, channels }: { text: string; channels: readonly string[] }) {
  if (channels.length === 0) return <>{text}</>;
  return (
    <>
      {hashtagSegments(text).map((segment, index) =>
        segment.kind === 'tag' && channels.includes(segment.name) ? (
          <Link key={index} href={channelHref(segment.name)} className="post-tag">
            {segment.raw}
          </Link>
        ) : (
          <span key={index}>{segment.kind === 'tag' ? segment.raw : segment.text}</span>
        ),
      )}
    </>
  );
}

/** A post's channels, on its card: the question there is one link, so its tags cannot be links inside it. */
export function ChannelChips({ channels }: { channels: readonly string[] }) {
  const { t } = useI18n();
  if (channels.length === 0) return null;
  return (
    <ul className="pcard-channels">
      {channels.map((name) => (
        <li key={name}>
          <Link href={channelHref(name)} className="post-tag" aria-label={fill(t.posts.channels.label, { name })}>
            #{name}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * What a post quotes, one level only: the quoted post, or the answer quoted
 * from it. It opens there. Once that can no longer be seen, only a line
 * saying so is left.
 */
export function QuoteCard({ quote, now }: { quote: PostQuote; now: number }) {
  const { t, locale } = useI18n();
  const q = t.posts.quote;
  if (!quote.available) return <div className="pquote is-gone">{q.gone}</div>;
  const { answer } = quote;
  return (
    <Link href={`/p/${quote.postId}${answer ? `#a-${answer.id}` : ''}`} className="pquote" aria-label={fill(q.open, { question: quote.question })}>
      <span className="pquote-by">
        <AuthorAvatar author={quote.author} size={20} />
        <b>{authorName(t, quote.author)}</b>
        <span>· {formatRelative(quote.createdAt, now, locale, t.discover.public.qa.justNow)}</span>
      </span>
      <span className="pquote-q">{quote.question}</span>
      {answer && (
        <span className="pquote-a">
          {/* The quote has no id for its Ree: its address is as lasting. */}
          <ReeMarkAvatar ree={{ id: answer.reeSlug, name: answer.reeName, avatar: answer.reeAvatar, color: answer.reeColor }} size={26} />
          <span>
            <b>{answer.reeName}</b>
            {answer.text}
          </span>
        </span>
      )}
    </Link>
  );
}

/**
 * The post's 有帮助. The number is its own votes and its first-round
 * answers'. A press shows at once and then takes the server's number, or
 * goes back if it failed; a visitor goes to sign in. On a post nobody else
 * can see, it is only a number.
 */
export function PostHelpful({ post, signedIn, loginHref = postLoginHref(post.id), onChange }: {
  post: PostView;
  signedIn: boolean;
  loginHref?: string;
  onChange: (change: { helpful: number; voted: boolean }) => void;
}) {
  const { t, locale } = useI18n();
  const c = t.posts.card;
  const toast = useToast();
  const router = useRouter();
  const { busy, run } = useOneAtATime();
  const count = formatNumber(post.helpful, locale);
  const label = `${c.helpful} ${count}`;
  if (post.status !== 'published' || post.deleted) {
    return (
      <span className="pcard-number">
        <Icon name="thumbUp" className="" />
        {label}
      </span>
    );
  }
  if (!signedIn) {
    return (
      <Link rel="nofollow" href={loginHref} className={actionClass()} title={t.posts.page.signInToVote} aria-label={`${label} · ${t.posts.page.signInToVote}`}>
        <Icon name="thumbUp" className="" />
        {label}
      </Link>
    );
  }
  async function toggle() {
    const before = { helpful: post.helpful, voted: post.voted };
    const on = !post.voted;
    onChange({ helpful: Math.max(0, post.helpful + (on ? 1 : -1)), voted: on });
    try {
      const response = await fetch(`/api/posts/${post.id}/helpful`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on }) });
      if (!response.ok) throw new Error(String(response.status));
      const body = (await response.json()) as { helpful: number; voted: boolean; taskReward?: number };
      onChange({ helpful: Number(body.helpful) || 0, voted: body.voted === true });
      /* A first 有帮助 paid its starter task: the header's reward dot is the layout's, which only a refresh draws again. */
      if (body.taskReward) router.refresh();
    } catch {
      onChange(before);
      toast(t.common.errors.generic);
    }
  }
  return (
    <Action icon="thumbUp" pressed={post.voted} disabled={busy} onClick={() => void run(toggle)}>
      {label}
    </Action>
  );
}

/** Saves or unsaves a post others can see; a visitor goes to sign in. Nothing on any other post: saving one could only fail. */
export function PostSave({ post, signedIn, loginHref = postLoginHref(post.id), withLabel = false, onChange }: {
  post: PostView;
  signedIn: boolean;
  loginHref?: string;
  /** 收藏 beside the icon (the post's page). */
  withLabel?: boolean;
  onChange: (saved: boolean) => void;
}) {
  const { t } = useI18n();
  const c = t.posts.card;
  const toast = useToast();
  const { busy, run } = useOneAtATime();
  if (post.visibility === 'private' || post.status !== 'published' || post.deleted) return null;
  if (!signedIn) {
    return (
      <Link rel="nofollow" href={loginHref} className={actionClass()} title={t.content.post.signInToSave} aria-label={t.content.post.signInToSave}>
        <Icon name="bookmark" className="" />
        {withLabel && c.save}
      </Link>
    );
  }
  async function toggle() {
    try {
      const response = await fetch(`/api/posts/${post.id}/save`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: !post.saved }) });
      if (!response.ok) throw new Error(String(response.status));
      onChange(!post.saved);
    } catch {
      toast(t.common.errors.generic);
    }
  }
  /* The name stays 收藏 whether it is on or off: `aria-pressed` says which. */
  return (
    <Action icon="bookmark" pressed={post.saved} disabled={busy} title={post.saved ? c.unsave : c.save} label={withLabel ? undefined : c.save} onClick={() => void run(toggle)}>
      {withLabel && c.save}
    </Action>
  );
}

/** Copies a link to a post, or to a place in it. */
export function useCopyPostLink(postId: string) {
  const { t } = useI18n();
  const toast = useToast();
  return (anchor?: string) =>
    navigator.clipboard
      .writeText(`${window.location.origin}/p/${postId}${anchor ? `#${anchor}` : ''}`)
      .then(() => toast(t.posts.card.copied), () => toast(t.common.errors.generic));
}

/** A dashed bubble where the answer would be: none yet, and what there is to do. */
export function NoAnswer({ title, body, children }: { title: ReactNode; body?: ReactNode; children?: ReactNode }) {
  return (
    <div className="pcard-empty">
      <Icon name="clock" className="" />
      <div>
        <b>{title}</b>
        {body && <p>{body}</p>}
        {children}
      </div>
    </div>
  );
}

/**
 * Where a post stands when it is not simply answered: under review, refused
 * or taken down (its author only), being answered, waiting for its author to
 * agree to a paid Ree, or unanswered. Nothing otherwise.
 */
export function PostState({ post }: { post: PostView }) {
  const { t } = useI18n();
  const c = t.posts.card;
  if (post.status === 'rejected') return <Note tone="err">{c.rejected}</Note>;
  if (post.status === 'hidden') return <Note tone="err">{post.hiddenBy === 'reports' ? c.hiddenReports : c.hiddenAdmin}</Note>;
  if (post.status === 'pending') return <Pending>{c.pending}</Pending>;
  if (post.answerState !== 'done') return <Pending>{post.answered > 0 ? fill(c.answeringSome, { n: post.answered }) : c.answering}</Pending>;
  if (post.answered > 0) return null;
  /* Only the author has these: they wait for the author, not for a Ree. */
  if (post.paidRequests.length > 0) return <Note tone="warn" icon="wallet">{fill(t.posts.page.paidWaiting, { n: post.paidRequests.length })}</Note>;
  /* A private question is never listed under 待回答. */
  if (post.visibility === 'private') return <NoAnswer title={t.content.post.privateNoAnswer} body={t.content.post.privateNoAnswerBody} />;
  return (
    <NoAnswer title={t.content.post.noAnswer} body={t.content.post.noAnswerBody}>
      <Link href="/rees/new" className="ui-link">
        {c.createRee}
        <Icon name="arrow" className="" />
      </Link>
    </NoAnswer>
  );
}
