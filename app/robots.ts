import type { MetadataRoute } from 'next';
import { mayBeCrawled } from '@/lib/environment';
import { appBaseUrl } from '@/lib/http/cookies';
import { CRAWL_DISALLOWED, QUERY_VARIANTS_DISALLOWED } from '@/lib/http/private-paths';

export const dynamic = 'force-dynamic';

/** `/robots.txt`: the public site is open; anything but production is closed (lib/environment.ts). */
export default function robots(): MetadataRoute.Robots {
  const base = appBaseUrl();
  if (!mayBeCrawled()) return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: { userAgent: '*', allow: '/', disallow: [...CRAWL_DISALLOWED, ...QUERY_VARIANTS_DISALLOWED] },
    sitemap: `${base}/sitemap.xml`,
  };
}
