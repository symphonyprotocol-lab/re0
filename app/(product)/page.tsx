import type { Metadata } from 'next';
import { Suspense } from 'react';
import { EXPLORE_BATCH_SIZES } from '@/lib/constants';
import { parseExploreQuery } from '@/lib/domain/explore';
import type { WallItem } from '@/lib/domain/home';
import { currentUser } from '@/lib/http/session';
import { explore } from '@/lib/services/explore';
import { homeCounts, homeWall } from '@/lib/services/home';
import { listFeed, unansweredCount } from '@/lib/services/posts';
import { publicPage, siteJsonLd, SITE_NAME } from '@/lib/seo';
import { serverMessages } from '@/i18n/server';
import { HomeHero } from '@/components/home/hero';
import { HomePosts, HOME_QAS, HOME_REES, sampleQuestions } from '@/components/home/home-posts';
import { JsonLd } from '@/components/site/json-ld';
import { UI_ROOT } from '@/components/ui/kit/root';

/** The site's front page: its title, description, canonical `/` and the site's structured data. */
export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await serverMessages();
  return publicPage({ path: '/', title: `${t.site.home.title} · ${SITE_NAME}`, absoluteTitle: true, description: t.site.seo.description, locale });
}

/**
 * `/` -- 首页 (components/home): one box to ask in, over the bubble wall.
 * With `?tab=` or `?q=` the address is the posts feed instead
 * (app/(product)/posts-feed, served there by the middleware).
 *
 * The first screen is in the first response: its reads are a kept count and
 * a look-up by id. Only what is under it streams in, out of sight.
 */
export default async function Page() {
  const [user, { t, locale }, counts] = await Promise.all([currentUser(), serverMessages(), homeCounts()]);
  const wall = await homeWall(locale);
  return (
    <>
      <JsonLd data={siteJsonLd(t.site.seo.description)} />
      <main className={`${UI_ROOT} ui-page`}>
        <HomeHero counts={counts} wall={wall} samples={sampleQuestions(wall)} signedIn={Boolean(user)} />
        <Suspense fallback={null}>
          <Below wall={wall} viewerId={user?.id} />
        </Suspense>
      </main>
    </>
  );
}

async function Below({ wall, viewerId }: { wall: WallItem[]; viewerId: string | undefined }) {
  const [{ t }, active, waiting, posts] = await Promise.all([
    serverMessages(),
    explore(parseExploreQuery({}), { cursor: null, size: EXPLORE_BATCH_SIZES[0] }, { includeIntros: false }),
    unansweredCount(),
    /* Nothing for the wall in this language: the newest posts, so the page always links some. */
    wall.length === 0 ? listFeed('latest', { viewerId, size: HOME_QAS }).then((feed) => feed.items) : [],
  ]);
  return <HomePosts t={t} wall={wall} posts={posts} rees={active.items.slice(0, HOME_REES)} waiting={waiting} />;
}
