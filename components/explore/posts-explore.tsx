import { EXPLORE_BATCH_SIZES } from '@/lib/constants';
import { parseExploreQuery } from '@/lib/domain/explore';
import type { FeedTab } from '@/lib/domain/post';
import { POSTS_PARAM, POSTS_TABS, postsHref, type PostsView } from '@/lib/domain/posts-view';
import { appBaseUrl } from '@/lib/http/cookies';
import type { SessionUser } from '@/lib/services/auth';
import { listChannels } from '@/lib/services/channels';
import { explore } from '@/lib/services/explore';
import { rewardSettings } from '@/lib/services/invites';
import { listFeed, unansweredCount } from '@/lib/services/posts';
import { ownShareableRee } from '@/lib/services/public-rees';
import { favoriteReeIds } from '@/lib/services/ree-favorites';
import { ComposeLink } from '@/components/ask/compose-link';
import { PostList } from '@/components/content/post-list';
import { ReeCard } from '@/components/content/ree-card';
import { Channels } from '@/components/explore/channels';
import { ExploreHead } from '@/components/explore/explore-head';
import { EarnPromo, ReeStrip, SharePromo } from '@/components/explore/promos';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Button, buttonClass, StateCard } from '@/components/ui/kit/parts';
import type { Messages } from '@/i18n';
import { fill, formatNumber } from '@/i18n/format';
import type { Locale } from '@/i18n/locale';
import './explore.css';

/** While there are no posts at all, this many Rees stand in. */
const STAND_IN_REES = 6;
/** Otherwise this many of the most active Rees are linked. */
const LINKED_REES = 5;

/**
 * Explore's 帖子: public posts, in three orders or searched, and 频道
 * (lib/domain/posts-view.ts). It was 首页's feed, at `/?tab=…` and `/?q=…`.
 */
export async function PostsExplore({ view: { tab: asked, q }, user, t, locale }: { view: PostsView; user: SessionUser | null; t: Messages; locale: Locale }) {
  const channelsTab = asked === 'channels';
  const tab: FeedTab = channelsTab ? 'latest' : asked;
  const [feed, waiting, active, channels, own, rewards] = await Promise.all([
    channelsTab ? { items: [], next: null } : listFeed(tab, { viewerId: user?.id, q }),
    unansweredCount(),
    explore(parseExploreQuery({}), { cursor: null, size: EXPLORE_BATCH_SIZES[0] }),
    channelsTab ? listChannels({ q }) : null,
    user ? ownShareableRee(user.id) : null,
    user ? rewardSettings() : null,
  ]);
  /* 为你推荐 with nothing answered yet shows 最新; with no posts at all, a few Rees. */
  const shown = !channelsTab && !q && tab === 'for_you' && feed.items.length === 0 ? await listFeed('latest', { viewerId: user?.id }) : feed;
  const standIns = !channelsTab && !q && tab !== 'unanswered' && shown.items.length === 0 ? active.items.slice(0, STAND_IN_REES) : [];
  const favorites = user && standIns.length > 0 ? new Set(await favoriteReeIds(user.id, standIns.map((ree) => ree.id))) : null;
  const example = active.items[0]?.slug;
  const now = Date.now();
  const p = t.posts;
  const x = t.explore;
  const signedIn = Boolean(user);
  const label = channelsTab ? p.channels.search : p.explore.searchPosts;
  const clear = postsHref(channelsTab ? 'channels' : 'for_you');
  /* A search of posts has no order of its own. */
  const current = q && !channelsTab ? null : asked;
  return (
    <>
      <header className="xpl-intro">
        <h1 className="ui-h2">{x.titles[asked]}</h1>
        <p className="ui-small">{x.postsBody}</p>
      </header>
      <ExploreHead
        current="posts"
        total={active.total}
        search={
          <form key={`${asked}:${q ?? ''}`} role="search" action="/explore" className="xpl-box" aria-label={label}>
            <input type="hidden" name={POSTS_PARAM} value={channelsTab ? 'channels' : 'latest'} />
            <Icon name="search" className="" />
            <input type="search" name="q" defaultValue={q ?? ''} maxLength={channelsTab ? 64 : 200} autoComplete="off" enterKeyHint="search" placeholder={label} aria-label={label} />
            <Button type="submit" look="primary">
              {t.discover.explore.submit}
            </Button>
          </form>
        }
        filters={
          <>
            <nav className="xpl-chips" aria-label={p.tabs.label}>
              {POSTS_TABS.map((key) => (
                <Link key={key} href={postsHref(key)} scroll={false} className="ui-chip" aria-current={current === key ? 'page' : undefined}>
                  {p.tabs[key]}
                  {key === 'unanswered' && waiting > 0 && <small>{formatNumber(waiting, locale)}</small>}
                </Link>
              ))}
            </nav>
            {signedIn && (
              <ComposeLink className={buttonClass('white', { small: true })} label={t.ui.nav.ask}>
                <Icon name="plus" className="" />
                {t.ui.nav.ask}
              </ComposeLink>
            )}
          </>
        }
      />
      {q && (
        <div className="xpl-count" role="status">
          <b>{fill(channelsTab ? p.channels.searchResults : p.home.searchResults, { q })}</b>
          <Link href={clear} className="ui-link">
            {channelsTab ? p.channels.searchClear : p.home.searchClear}
          </Link>
        </div>
      )}
      {channels ? (
        <Channels key={q ?? ''} q={q} initial={channels} now={now} />
      ) : (
        <PostList
          key={`${tab}:${q ?? ''}`}
          tab={shown === feed ? tab : 'latest'}
          q={q}
          initial={shown}
          now={now}
          signedIn={signedIn}
          empty={
            <StateCard
              icon="chat"
              title={q ? p.explore.noPosts : tab === 'unanswered' ? p.home.emptyUnanswered : p.home.empty}
              actions={
                q ? (
                  <Link href={clear} className={buttonClass('white')}>
                    {p.home.searchClear}
                  </Link>
                ) : (
                  <Link href={tab === 'unanswered' ? postsHref('latest') : '/explore'} className={buttonClass('white')}>
                    {tab === 'unanswered' ? p.tabs.latest : t.site.visitor.allRees}
                  </Link>
                )
              }
            />
          }
        />
      )}
      {standIns.length > 0 ? (
        <div className="rcard-grid">
          {standIns.map((ree) => (
            <ReeCard key={ree.id} ree={ree} returnTo={postsHref(asked)} favorite={favorites?.has(ree.id)} viewerId={user?.id} pinned={ree.pinned} now={now} heading="h2" />
          ))}
        </div>
      ) : (
        <ReeStrip label={x.rees} rees={active.items.slice(0, LINKED_REES)} all={{ href: '/explore', label: t.site.visitor.allRees }} />
      )}
      <div className="xpl-promos">
        <SharePromo
          t={t}
          locale={locale}
          signedIn={signedIn}
          example={example ? { slug: example, url: `${appBaseUrl()}/s/${example}` } : null}
          own={own}
          inviteCredits={rewards?.invitesEnabled && rewards.inviteCredits > 0 ? rewards.inviteCredits : null}
        />
        <EarnPromo t={t} signedIn={signedIn} />
      </div>
    </>
  );
}
