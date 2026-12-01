import { postsHref } from '@/lib/domain/posts-view';
import { listFeed } from '@/lib/services/posts';
import type { PostView as Post } from '@/lib/domain/post';
import { PostView } from '@/components/post-page/post-view';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { buttonClass, ReeMarkAvatar } from '@/components/ui/kit/parts';
import type { Messages } from '@/i18n';
import { formatNumber } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import './post-page.css';

/**
 * A post's page (post-view.tsx), and beside it the Rees that answered. A
 * private one first says what private means. A public post no Ree has
 * answered, whose AI answer the viewer reads, has the way to make a Ree.
 */
export async function PostPageView({ post, viewerId, t, locale }: { post: Post; viewerId: string | null; t: Messages; locale: Locale }) {
  const p = t.posts.page;
  const isPrivate = post.visibility === 'private';
  const quoting = post.quotes > 0 ? await listFeed('latest', { quotesOf: post.id, viewerId: viewerId ?? undefined }) : undefined;
  const answered = post.answers.filter((entry) => entry.state === 'answered');
  return (
    <div className="postpg">
      <div className="postpg-main">
        <Link href={isPrivate ? '/me/posts?tab=private' : postsHref('for_you')} className="ui-link postpg-back">
          <Icon name="arrowLeft" className="" />
          {isPrivate ? p.privateTitle : p.back}
        </Link>
        {/* Another account gets a page of its own: nothing of the last one's is left on it. */}
        <PostView key={`${post.id}:${viewerId ?? ''}`} initial={post} quoting={quoting} viewerId={viewerId} now={Date.now()} />
      </div>
      <aside className="postpg-side" aria-label={isPrivate ? p.privateRailRees : p.railTitle}>
        {isPrivate && (
          <section className="ui-card postpg-card">
            <h2 className="ui-h3">
              <Icon name="lock" className="" />
              {p.privateRailTitle}
            </h2>
            <ul>
              {[p.privateRail1, p.privateRail2, p.privateRail3].map((line) => (
                <li key={line}>
                  <Icon name="lock" className="" />
                  {line}
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className="ui-card postpg-card">
          <h2 className="ui-h3">{isPrivate ? p.privateRailRees : p.railTitle}</h2>
          {answered.length === 0 ? (
            <p>{p.railEmpty}</p>
          ) : (
            <ol>
              {answered.map((entry) => (
                <li key={entry.id}>
                  <Link href={`/r/${entry.reeSlug}`} className="postpg-ree">
                    <ReeMarkAvatar ree={{ id: entry.reeId, name: entry.reeName, avatar: entry.reeAvatar, color: entry.reeColor }} size={34} />
                    <span>
                      <b>{entry.reeName}</b>
                      <small>
                        {t.posts.card.helpful} {formatNumber(entry.helpful, locale)}
                      </small>
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </section>
        {!isPrivate && answered.length === 0 && post.aiAnswer?.state === 'answered' && (
          <section className="ui-card postpg-card">
            <h2 className="ui-h3">{t.posts.ai.railTitle}</h2>
            <p>{t.posts.ai.railBody}</p>
            <Link href="/rees/new" className={buttonClass('secondary', { small: true })}>
              <Icon name="plus" className="" />
              {t.posts.ai.railGo}
            </Link>
          </section>
        )}
      </aside>
    </div>
  );
}
