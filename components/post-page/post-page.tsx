import { listFeed } from '@/lib/services/posts';
import type { PostPage, PostView as Post } from '@/lib/domain/post';
import { PostView } from '@/components/post-page/post-view';
import { postBackHref } from '@/components/post-page/rules';
import { SuggestedRail } from '@/components/post-page/suggested-rees';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { PageBack } from '@/components/ui/kit/back-link';
import { ReeMarkAvatar } from '@/components/ui/kit/parts';
import type { Messages } from '@/i18n';
import { fill, formatNumber } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import './post-page.css';

/**
 * A post's page (post-view.tsx), and beside it: what it cost its author,
 * the Rees in it, and on a private one what private means. `quoting`: the
 * posts that quote it, when the caller has them already.
 */
export async function PostPageView({ post, viewerId, t, locale, quoting: given }: { post: Post; viewerId: string | null; t: Messages; locale: Locale; quoting?: PostPage }) {
  const w = t.postPage;
  const isPrivate = post.visibility === 'private';
  const quoting = given ?? (post.quotes > 0 ? await listFeed('latest', { quotesOf: post.id, viewerId: viewerId ?? undefined }) : undefined);
  /* A private post's Rees are the ones its author chose, in it and its follow-ups; a public one's, those that answered or are answering. */
  const rees = isPrivate
    ? [...post.answers, ...post.followups.flatMap((round) => round.answers)].filter((entry, at, all) => all.findIndex((other) => other.reeId === entry.reeId) === at)
    : post.answers.filter((entry) => ['answered', 'queued', 'answering'].includes(entry.state));
  const mine = 'mine' in post.author && post.author.mine;
  /* v48: on the author's own public post no Ree answered, under the AI's answer, the rail names the Rees that may know instead. */
  const suggesting = mine && !isPrivate && post.status === 'published' && !post.deleted && rees.length === 0 && post.answered === 0 && post.aiAnswer?.state === 'answered';
  return (
    <div className="postpg">
      {/* The way out of a post, over both columns: back where the reader came from on this site, else to where posts like it are (postBackHref). */}
      <PageBack href={postBackHref(post)} label={t.common.actions.back} />
      <div className="postpg-main">
        {/* Another account gets a page of its own: nothing of the last one's is left on it. */}
        <PostView key={`${post.id}:${viewerId ?? ''}`} initial={post} quoting={quoting} viewerId={viewerId} now={Date.now()} />
      </div>
      <aside className="postpg-side" aria-label={isPrivate ? w.railPrivateRees : w.railRees}>
        {mine && post.spent !== null && post.spent > 0 && (
          <section className="postpg-spent">
            <span>{fill(w.spent, { n: formatNumber(post.spent, locale) })}</span>
          </section>
        )}
        {suggesting ? (
          <SuggestedRail postId={post.id} />
        ) : (
          <section className="postpg-rel">
            <h2>{isPrivate ? w.railPrivateRees : w.railRees}</h2>
            {rees.length === 0 ? (
              <p className="postpg-rel-none">—</p>
            ) : (
              rees.map((entry) => (
                <Link key={entry.id} href={`/r/${entry.reeSlug}`} className="postpg-mini">
                  <ReeMarkAvatar ree={{ id: entry.reeId, name: entry.reeName, avatar: entry.reeAvatar, color: entry.reeColor }} size={32} />
                  <span>
                    <b>{entry.reeName}</b>
                    <small>{fill(w.price, { n: formatNumber(entry.price, locale) })}</small>
                  </span>
                </Link>
              ))
            )}
          </section>
        )}
        {isPrivate && (
          <section className="postpg-rel">
            <ul className="postpg-rules">
              {[w.rule1, w.rule2, w.rule3].map((line) => (
                <li key={line}>
                  <Icon name="lock" className="" />
                  {line}
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>
    </div>
  );
}
