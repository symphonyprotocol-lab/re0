import type { FeedTab } from '@/lib/domain/post';
import { FEED_TABS } from '@/lib/domain/post';
import { postsHref, type PostsView } from '@/lib/domain/posts-view';
import type { SessionUser } from '@/lib/services/auth';
import { listChannels } from '@/lib/services/channels';
import { hasPublicRees } from '@/lib/services/post-help';
import { listFeed, unansweredCount } from '@/lib/services/posts';
import { Channels } from '@/components/explore/channels';
import { PostsFeed } from '@/components/explore/posts-feed';
import { PostsTop } from '@/components/explore/posts-top';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { buttonClass, StateCard } from '@/components/ui/kit/parts';
import type { Messages } from '@/i18n';
import { fill, formatNumber } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import './explore.css';

/**
 * Explore's 帖子 (v47): public posts in three orders. A search of posts
 * (`?posts=…&q=`) and 频道 (`?posts=channels`) still open from their
 * addresses (lib/domain/posts-view.ts); v47 draws no way to them here.
 */
export async function PostsExplore({ view: { tab: asked, q }, user, total, t, locale }: { view: PostsView; user: SessionUser | null; total: number | null; t: Messages; locale: Locale }) {
  const channelsTab = asked === 'channels';
  const tab: FeedTab = channelsTab ? 'latest' : asked;
  const [feed, waiting, channels, hasRees] = await Promise.all([
    channelsTab ? { items: [], next: null } : listFeed(tab, { viewerId: user?.id, q }),
    unansweredCount(),
    channelsTab ? listChannels({ q }) : null,
    /* "我的 Ree 能答" is offered only to a reader with a public Ree of their own. */
    user && !channelsTab ? hasPublicRees(user.id) : false,
  ]);
  /* 为你推荐 with nothing answered yet shows 最新. */
  const shown = !channelsTab && !q && tab === 'for_you' && feed.items.length === 0 ? await listFeed('latest', { viewerId: user?.id }) : feed;
  const now = Date.now();
  const p = t.posts;
  const signedIn = Boolean(user);
  const clear = postsHref(channelsTab ? 'channels' : 'for_you');
  /* A search of posts has no order of its own. */
  const current = q && !channelsTab ? null : asked;
  return (
    <>
      <h1 className="sr-only">{t.explore.titles[asked]}</h1>
      <PostsTop
        total={total}
        tabs={FEED_TABS.map((key) => ({ key, href: postsHref(key), label: t.explore.postTabs[key], on: current === key, count: key === 'unanswered' && waiting > 0 ? formatNumber(waiting, locale) : null }))}
      />
      {q && (
        <div className="xpl-shead is-posts" role="status">
          <b>{fill(channelsTab ? p.channels.searchResults : p.home.searchResults, { q })}</b>
          <Link href={clear} className="ui-link">
            {channelsTab ? p.channels.searchClear : p.home.searchClear}
          </Link>
        </div>
      )}
      {channels ? (
        <div className="xpl-plist">
          <Channels key={q ?? ''} q={q} initial={channels} now={now} />
        </div>
      ) : (
        <PostsFeed
          key={`${tab}:${q ?? ''}`}
          tab={shown === feed ? tab : 'latest'}
          q={q}
          initial={shown}
          now={now}
          signedIn={signedIn}
          hasRees={hasRees}
          empty={
            <div className="xpl-plist">
              <StateCard
                icon="chat"
                title={q ? p.explore.noPosts : tab === 'unanswered' ? p.home.emptyUnanswered : p.home.empty}
                actions={
                  <Link href={q ? clear : tab === 'unanswered' ? postsHref('latest') : '/explore'} className={buttonClass('white')}>
                    {q ? p.home.searchClear : tab === 'unanswered' ? p.tabs.latest : t.site.visitor.allRees}
                  </Link>
                }
              />
            </div>
          }
        />
      )}
    </>
  );
}
