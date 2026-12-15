import { parseSitemapId, sitemapPart, sitemapResponse, sitemapXml } from '@/lib/sitemaps';

export const dynamic = 'force-dynamic';

/**
 * One part of the sitemap, at `/sitemap/<id>.xml` (lib/sitemaps.ts): the
 * public site, public Rees, or public posts a Ree answered (v5), so search
 * engines can bring people in (2.4); `/sitemap.xml` is their index
 * (app/sitemap-index.xml/route.ts). A route of its own rather than Next's
 * `app/sitemap.ts`, which served the same URLs until 2026-12-15, so the
 * file can go out gzipped (`sitemapResponse`). A part that does not exist
 * is a 404.
 */
export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }): Promise<Response> {
  const { file } = await params;
  const part = file.endsWith('.xml') ? parseSitemapId(file.slice(0, -'.xml'.length)) : null;
  const entries = part && (await sitemapPart(part));
  if (!entries) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
  return sitemapResponse(sitemapXml(entries), request);
}
