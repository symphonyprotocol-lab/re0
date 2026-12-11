import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, permanentRedirect } from 'next/navigation';
import { parseExploreQuery, type ExploreQuery } from '@/lib/domain/explore';
import { postsHref, postsView } from '@/lib/domain/posts-view';
import { clientIp } from '@/lib/http/client-ip';
import { currentUser } from '@/lib/http/session';
import { allowSearch, explore } from '@/lib/services/explore';
import { homeCounts } from '@/lib/services/home';
import { favoriteReeIds, listFavoriteRees } from '@/lib/services/ree-favorites';
import { publicPage, siteJsonLd, UNLISTED_ROBOTS } from '@/lib/seo';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { localePath } from '@/i18n/paths';
import type { Messages } from '@/i18n';
import { fill } from '@/i18n/format';
import { EXPLORE_PAGE_SIZE, explorePageCount, explorePagePath, parseExplorePage } from '@/components/discover/explore-pages';
import { PostsExplore } from '@/components/explore/posts-explore';
import { ReesExplore } from '@/components/explore/rees-explore';
import { JsonLd } from '@/components/site/json-ld';
import { ExploreJsonLd } from '@/components/site/structured-data';
import { UI_ROOT } from '@/components/ui/kit/root';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** How many saved Rees are linked above the list. */
const SAVED = 6;

/**
 * What the list is, in words (GSC review 2026-11, A9 / A12): the whole list
 * or one category's, and which numbered page. The h1, the title and the
 * description all come from here.
 */
function describe(t: Messages, query: ExploreQuery, page: number): { heading: string; body: string; title: string } {
  const e = t.discover.explore;
  const category = query.category ? t.common.categories[query.category] : null;
  const heading = category ? fill(e.categoryHeading, { category }) : e.heading;
  const suffix = page > 1 ? ` · ${fill(e.pageSuffix, { page })}` : '';
  return {
    heading: `${heading}${suffix}`,
    body: category ? fill(e.categoryBody, { category }) : e.headingBody,
    title: `${category ? heading : e.seoTitle}${suffix}`,
  };
}

/**
 * Each category and each numbered page is its own canonical page (so a
 * crawler that follows the category and page links finds every Ree); the
 * order is not (`?sort=` shares the unsorted URL), and a search's results
 * are not themselves a search result. Each tab of 帖子 is its own page too;
 * its searches are not.
 */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const [params, { t, locale }] = await Promise.all([searchParams, serverMessages()]);
  const posts = postsView(params);
  if (posts) {
    const page = publicPage({ path: postsHref(posts.tab), title: t.explore.titles[posts.tab], description: t.explore.postsBody, locale });
    return posts.q ? { ...page, robots: UNLISTED_ROBOTS } : page;
  }
  const query = parseExploreQuery(params);
  if (query.q) return { ...publicPage({ path: '/explore', title: t.discover.explore.seoTitle, description: t.discover.explore.headingBody, locale }), robots: UNLISTED_ROBOTS };
  const page = parseExplorePage(params.page) ?? 1;
  const words = describe(t, query, page);
  return publicPage({ path: explorePagePath({ category: query.category }, page), title: words.title, description: words.body, locale });
}

/**
 * `/explore`: Rees, and the public posts (`?posts=…`, posts-explore.tsx).
 *
 * Rees: one box for a question, the categories and orders. With a question,
 * the two-level search (free, rate-limited); without, the most active
 * public Rees, the first batch here and the rest from `GET /api/explore` as
 * the list scrolls. Categories are links, and `?page=N` starts the list N
 * batches in, with plain links to the pages either side, so a crawler
 * reaches every Ree.
 *
 * Old addresses of the posts are redirected by the middleware
 * (lib/domain/posts-view.ts). This page never redirects to them.
 */
export default async function ExplorePage({ searchParams }: Props) {
  const params = await searchParams;
  const [user, { t, locale }] = await Promise.all([currentUser(), serverMessages()]);
  const posts = postsView(params);
  if (posts) {
    const counts = await homeCounts();
    return (
      <I18nScope t={t} locale={locale} names={['home', 'rees', 'chat', 'discover', 'content', 'explore', 'postPage']}>
        <main className={`${UI_ROOT} ui-page xpl-page`}>
          <div className="xpl-bg" aria-hidden="true" />
          <JsonLd data={siteJsonLd(t.site.seo.description)} />
          <div className="ui-page-in">
            <PostsExplore view={posts} user={user} total={counts?.total ?? null} t={t} locale={locale} />
          </div>
        </main>
      </I18nScope>
    );
  }
  const query = parseExploreQuery(params);
  /* A numbered page: `?page=1` or a malformed one is the page without it, in this language; a search has no pages. */
  const page = query.q ? 1 : parseExplorePage(params.page);
  if (page === null || (query.q && params.page !== undefined)) permanentRedirect(localePath(locale, explorePagePath(query, 1)));
  const limited = Boolean(query.q) && !(await allowSearch({ ip: clientIp(await headers()), userId: user?.id ?? null }));
  const listed = limited ? { ...query, q: '' } : query;
  const result = await explore(listed, { cursor: null, size: EXPLORE_PAGE_SIZE }, { offset: (page - 1) * EXPLORE_PAGE_SIZE });
  /* Past the last page there is nothing to show: a real 404 (no loading boundary wraps this page). */
  if (page > 1 && (result.mode !== 'browse' || page > explorePageCount(result.total))) notFound();
  const [favoriteIds, saved, counts] = await Promise.all([
    user ? favoriteReeIds(user.id, result.items.map((ree) => ree.id)) : undefined,
    user ? listFavoriteRees(user.id, 1).then((list) => list.items.slice(0, SAVED)) : [],
    homeCounts(),
  ]);
  const words = describe(t, listed, page);
  return (
    <I18nScope t={t} locale={locale} names={['home', 'rees', 'chat', 'discover', 'content', 'explore', 'postPage']}>
      <main className={`${UI_ROOT} ui-page xpl-page`}>
        <div className="xpl-bg" aria-hidden="true" />
        <ExploreJsonLd query={query} page={page} locale={locale} rees={result.items} name={words.title} description={words.body} />
        <div className="ui-page-in">
          <ReesExplore
            query={query}
            result={result}
            page={page}
            limited={limited}
            favoriteIds={favoriteIds}
            viewerId={user?.id}
            total={counts?.total ?? null}
            saved={saved}
            heading={words.heading}
          />
        </div>
      </main>
    </I18nScope>
  );
}
