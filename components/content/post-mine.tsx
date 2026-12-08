'use client';

import type { ReactNode } from 'react';
import type { PostView } from '@/lib/domain/post';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { Badge } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatRelative, plural } from '@/i18n/format';
import { AuthorAvatar, authorName } from '@/components/content/post-parts';

/*
 * The parts of a post's card that only its author sees, on 我的帖子 (v47
 * mpCard): where the post stands, as one quiet line, its topics as plain
 * labels, its images as a count, and 打开帖子 when no Ree has answered.
 * PostCard takes them with `mine`.
 */

/** Who, when, and the post's own marks: 私密 · 仅你可见, 已置顶, 已归档, 在回收站里. */
export function MineMeta({ post, now, trash }: { post: PostView; now: number; trash: boolean }) {
  const { t, locale } = useI18n();
  const category = post.category ? t.common.categories[post.category as keyof typeof t.common.categories] : undefined;
  const isPrivate = post.visibility === 'private';
  return (
    <div className="pcard-meta">
      <span className="pcard-me">
        <AuthorAvatar author={post.author} size={30} />
      </span>
      <b>{authorName(t, post.author)}</b>
      <span>· {formatRelative(post.createdAt, now, locale, t.discover.public.qa.justNow)}</span>
      {isPrivate ? (
        <Badge tone="private" icon="lock">
          {t.posts.page.privateBadge}
        </Badge>
      ) : (
        category && <Badge>{category}</Badge>
      )}
      {post.pinned && !trash && <Badge tone="info">{t.posts.mine.pinned}</Badge>}
      {post.archived && !trash && <Badge tone="mute">{t.posts.mine.archived}</Badge>}
      {trash && (
        <Badge tone="err" icon="trash">
          {t.posts.card.trashed}
        </Badge>
      )}
    </div>
  );
}

/** Topics and images, as their author's list shows them: labels, and a picture with how many there are. */
export function MineExtras({ post }: { post: PostView }) {
  const { t } = useI18n();
  return (
    <>
      {post.channels.length > 0 && (
        <div className="pcard-x">
          {post.channels.map((name) => (
            <Badge key={name}>{name}</Badge>
          ))}
        </div>
      )}
      {post.images.length > 0 && (
        <div className="pcard-x">
          <span className="pcard-x-img">
            {/* eslint-disable-next-line @next/next/no-img-element -- private media, served per viewer */}
            <img src={post.images[0]!.thumbUrl} alt="" loading="lazy" />
          </span>
          <span className="pcard-x-n">{fill(plural(post.images.length, t.posts.images.count), { n: post.images.length })}</span>
        </div>
      )}
    </>
  );
}

function Line({ icon, tone, children }: { icon: IconName; tone?: 'warn' | 'err'; children: ReactNode }) {
  return (
    <div className={`pcard-st${tone ? ` is-${tone}` : ''}`}>
      <Icon name={icon} className="" />
      <span>{children}</span>
    </div>
  );
}

/** Where the post stands, when that is not "answered": one line, its tone by how it stands. */
export function MineState({ post }: { post: PostView }) {
  const { t, locale } = useI18n();
  const c = t.posts.card;
  if (post.status === 'rejected') return <Line icon="close" tone="err">{c.rejected}</Line>;
  if (post.status === 'hidden') {
    return post.hiddenBy === 'reports' ? (
      <Line icon="alert" tone="warn">
        {c.hiddenReports}
      </Line>
    ) : (
      <Line icon="eyeOff" tone="err">
        {c.hiddenAdmin}
      </Line>
    );
  }
  if (post.status === 'pending') return <Line icon="shield">{c.pending}</Line>;
  if (post.answerState !== 'done') return <Line icon="loader">{post.answered > 0 ? fill(c.answeringSome, { n: formatNumber(post.answered, locale) }) : c.answering}</Line>;
  if (post.answered > 0) return null;
  if (post.paidRequests.length > 0) return <Line icon="wallet">{fill(plural(post.paidRequests.length, t.posts.page.paidWaiting), { n: post.paidRequests.length })}</Line>;
  if (post.visibility === 'private') return <Line icon="clock">{t.posts.mine.privateNoAnswer}</Line>;
  return (
    <Line icon="clock">
      {c.unmatched} <Link href="/rees/new">{c.createRee}</Link>
    </Line>
  );
}

/** The AI's answer while the post waits for a Ree, as a quote; or why there is none, and where to top up. */
export function MineAi({ post }: { post: PostView }) {
  const { t } = useI18n();
  const ai = post.answered === 0 && post.answerState === 'done' ? post.aiAnswer : null;
  if (ai?.state === 'answered') {
    return (
      <div className="pcard-ai-q">
        <small>{t.posts.ai.preview}</small>
        <span>{ai.text}</span>
      </div>
    );
  }
  if (ai?.state === 'skipped_balance') {
    return (
      <p className="pcard-fine">
        {t.posts.ai.previewSkipped}{' '}
        <Link href="/settings?tab=balance" className="ui-link">
          {t.posts.ai.topUp}
        </Link>
      </p>
    );
  }
  return null;
}

/** 「3 个 Ree 回答了 · 查看全部回答 →」, or 「打开帖子 →」 when none has. */
export function MineMore({ post, href }: { post: PostView; href: string }) {
  const { t, locale } = useI18n();
  const c = t.posts.card;
  return (
    <Link href={post.answered > 0 ? `${href}#answers` : href} className="ui-link pcard-more">
      {post.answered > 0 ? `${fill(c.answered, { n: formatNumber(post.answered, locale) })} · ${c.viewAll}` : t.posts.mine.openPost}
      <Icon name="arrow" className="" />
    </Link>
  );
}
