import { sitemapIds, sitemapIndexXml, sitemapResponse } from '@/lib/sitemaps';

export const dynamic = 'force-dynamic';

/**
 * The index of the sitemap's parts (lib/sitemaps.ts), served at
 * `/sitemap.xml` -- the URL robots.txt names and Search Console was given
 * -- by a rewrite in middleware.ts. The parts are app/sitemap/[file]/route.ts.
 */
export async function GET(request: Request): Promise<Response> {
  return sitemapResponse(sitemapIndexXml(await sitemapIds()), request);
}
