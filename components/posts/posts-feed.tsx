import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { EXPLORE_BATCH_SIZES } from '@/lib/constants';
import { parseExploreQuery } from '@/lib/domain/explore';
import type { FeedTab } from '@/lib/domain/post';
import { POSTS_TABS, type PostsView } from '@/lib/domain/posts-view';
import { appBaseUrl } from '@/lib/http/cookies';
import type { SessionUser } from '@/lib/services/auth';
import { listChannels } from '@/lib/services/channels';
import { explore } from '@/lib/services/explore';
import { rewardSettings } from '@/lib/services/invites';
import { listFeed, unansweredCount } from '@/lib/services/posts';
import { ownShareableRee } from '@/lib/services/public-rees';
import { favoriteReeIds } from '@/lib/services/ree-favorites';
import { fill, formatNumber } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import type { Messages } from '@/i18n';
import { ExploreView, RailSearch, SiteRail, type RailShare } from '@/components/discover/explore-view';
import { ChannelList } from '@/components/posts/channel-list';
import { HomeComposer } from '@/components/posts/composer';
import { PostFeed } from '@/components/posts/post-feed';
import { FeedColumns } from '@/components/shell/feed-columns';
import '@/components/ui/tabs.css';

/** While there are no posts at all, this many Rees stand in. */
const FEED_REES = 6;
/** Once there are posts, the right column links this many of the most active Rees. */
const RAIL_REES = 5;

/**
 * The posts feed, in its old look: `/?tab=for_you|latest|unanswered|channels`
 * and `/?q=…`, at the addresses it has always had, until Explore has its
 * 帖子 tab. Then this goes and those addresses redirect there. Public posts
 * rendered on the server, with post search, channels, the composer and the
 * right column (search, active Rees, the 分享 card). While there are no
 * posts at all, a few of the most active Rees stand in.
 */
export async function PostsFeed({ view: { tab: asked, q }, user, t, locale }: { view: PostsView; user: SessionUser | null; t: Messages; locale: Locale }) {
  const channelsTab = asked === 'channels';
  const tab: FeedTab = channelsTab ? 'latest' : asked;
  const query = parseExploreQuery({});
  const [feed, waiting, active, channels, own, rewards] = await Promise.all([
    channelsTab ? { items: [], next: null } : listFeed(tab, { viewerId: user?.id, q }),
    unansweredCount(),
    explore(query, { cursor: null, size: EXPLORE_BATCH_SIZES[0] }, { includeIntros: false }),
    channelsTab ? listChannels({ q }) : null,
    user ? ownShareableRee(user.id) : null,
    user ? rewardSettings() : null,
  ]);
  /* 为你推荐 with nothing answered yet reads as 最新; no posts at all, a few Rees. */
  const shown = !channelsTab && !q && tab === 'for_you' && feed.items.length === 0 ? await listFeed('latest', { viewerId: user?.id }) : feed;
  const showRees = !channelsTab && !q && tab !== 'unanswered' && shown.items.length === 0;
  const result = showRees ? active : null;
  const rees = result?.items.slice(0, FEED_REES) ?? [];
  /* Without the stand-in list, the right column carries the Ree links. */
  const popular = showRees ? undefined : active.items.slice(0, RAIL_REES);
  const favoriteIds = result && user ? await favoriteReeIds(user.id, rees.map((ree) => ree.id)) : undefined;
  /* The 分享 card: the most active public Ree's share page as the example (a live link), the user's own Ree to share, and what an invitation pays while it pays anything. */
  const exampleSlug = active.items[0]?.slug;
  const share: RailShare = {
    example: exampleSlug ? { slug: exampleSlug, url: `${appBaseUrl()}/s/${exampleSlug}` } : null,
    own,
    inviteCredits: rewards?.invitesEnabled && rewards.inviteCredits > 0 ? rewards.inviteCredits : null,
  };
  const ph = t.posts.home;
  const searchLabel = t.posts.explore.searchPosts;
  const now = Date.now();
  /* The tab shown as current: 频道 even while searching it; no feed tab during a post search. */
  const current = q && !channelsTab ? null : asked;
  const tabs = (
    <div className="cl-tabs" role="tablist" aria-label={t.posts.tabs.label}>
      {POSTS_TABS.map((key) => (
        <Link key={key} href={`/?tab=${key}`} role="tab" aria-selected={current === key} className={`cl-tab${current === key ? ' active' : ''}`} scroll={false}>
          {t.posts.tabs[key]}
          {key === 'unanswered' && waiting > 0 && <span>{formatNumber(waiting, locale)}</span>}
        </Link>
      ))}
    </div>
  );
  return (
    <FeedColumns title={t.posts.pageTitle} back="/" tabs={tabs} rail={<SiteRail search={{ action: '/', label: searchLabel, defaultValue: q ?? '' }} popular={popular} share={share} signedIn={Boolean(user)} />}>
      {/* Where the right column has folded away (under 1200px), its search sits here. */}
      {!channelsTab && (
        <div className="xcol-search">
          <RailSearch action="/" label={searchLabel} defaultValue={q ?? ''} />
        </div>
      )}
      {q && !channelsTab && (
        <div className="xsearch-head">
          <p>{fill(ph.searchResults, { q })}</p>
          <Link href="/?tab=for_you" className="text-link">
            {ph.searchClear}
          </Link>
        </div>
      )}
      {user && !q && <HomeComposer signedIn />}
      {channels ? (
        <ChannelList key={q ?? ''} q={q} initial={channels} now={now} />
      ) : (
        <PostFeed
          key={`${tab}:${q ?? ''}`}
          tab={shown === feed ? tab : 'latest'}
          q={q}
          initial={shown}
          now={now}
          signedIn={Boolean(user)}
          empty={q ? <p className="px-[18px] py-10 text-center text-[13px] text-muted">{t.posts.explore.noPosts}</p> : tab === 'unanswered' ? <p className="px-[18px] py-10 text-center text-[13px] text-muted">{ph.emptyUnanswered}</p> : null}
        />
      )}
      {result && (
        <>
          <p className="px-[18px] pt-6 text-[13px] text-muted">{ph.empty}</p>
          <ExploreView query={query} result={{ ...result, items: rees, nextCursor: null }} limited={false} signedIn={Boolean(user)} favoriteIds={favoriteIds} viewerId={user?.id} renderedAt={now} variant="home" />
          <p className="px-[18px] pt-2 pb-10 text-center text-[13px]">
            <Link href="/explore" className="text-link">
              {t.site.visitor.allRees} →
            </Link>
          </p>
        </>
      )}
    </FeedColumns>
  );
}
