import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { postsView } from '@/lib/domain/posts-view';
import { currentUser } from '@/lib/http/session';
import { siteJsonLd, UNLISTED_ROBOTS } from '@/lib/seo';
import { serverMessages } from '@/i18n/server';
import { PostsFeed } from '@/components/posts/posts-feed';
import { RouteLoading } from '@/components/shell/route-loading';
import { JsonLd } from '@/components/site/json-ld';
import { generateMetadata as homeMetadata } from '../page';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** 首页's own: the feed has always been `/` with a parameter, and shared its title, canonical URL and hreflang. A post search's results are not themselves a search result. */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const page = await homeMetadata();
  return postsView(await searchParams)?.q ? { ...page, robots: UNLISTED_ROBOTS } : page;
}

/** The posts feed at `/?tab=…` and `/?q=…` (lib/domain/posts-view.ts, middleware.ts). */
export default function Page(props: Props) {
  return (
    <Suspense fallback={<RouteLoading />}>
      <Feed {...props} />
    </Suspense>
  );
}

async function Feed({ searchParams }: Props) {
  const [user, { t, locale }, params] = await Promise.all([currentUser(), serverMessages(), searchParams]);
  const view = postsView(params);
  if (!view) redirect('/');
  return (
    <>
      <JsonLd data={siteJsonLd(t.site.seo.description)} />
      <PostsFeed view={view} user={user} t={t} locale={locale} />
    </>
  );
}
