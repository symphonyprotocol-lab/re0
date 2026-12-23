import { NextResponse, type NextRequest } from 'next/server';
import { ADMIN_SESSION_COOKIE, LOCALE_COOKIE, PATH_HEADER, SESSION_COOKIE } from '@/lib/http/cookies';
import { adminLoginHref } from '@/lib/http/admin-next';
import { WORKSPACE_PATHS, withoutRetiredParams } from '@/lib/http/private-paths';
import { contentSecurityPolicy, createNonce, policyHeaderName } from '@/lib/http/csp';
import { indexNowKeyFile } from '@/lib/http/indexnow-key';
import { movedPostsPath } from '@/lib/domain/posts-view';
import { localeFromRequest } from '@/i18n/locale';
import { isLocalizedPath, isUnlocalizedRoute, LOCALE_HEADER, localePath, SEARCH_DEFAULT_LOCALE, splitLocale } from '@/i18n/paths';

/**
 * Three jobs, on every page request (and one rewrite: `/sitemap.xml` is
 * the sitemap index, built at SITEMAP_INDEX_ROUTE):
 *
 * 0. Language URLs (i18n/paths.ts). `/en/pricing` is served by the
 *    `/pricing` page with the language fixed by the URL, whatever cookie or
 *    Accept-Language the request carries -- a crawler always sees the
 *    language it asked for. A plain public path (`/pricing`, `/r/x`)
 *    redirects to the visitor's language, temporarily (307), so old links,
 *    share links and bookmarks keep working. A request that says nothing
 *    about its language -- no language cookie, no Accept-Language, which is
 *    how Googlebot crawls -- moves permanently (308) to the English page,
 *    the hreflang x-default: Search Console had picked the plain 307 URLs
 *    as canonicals (docs/research/gsc-seo-review-2026-11.md, 问题 4). Not
 *    stored (`no-store`), so a client that ignores `Vary` and later sends a
 *    language is not stuck on English. A prefix in front of a page with no
 *    language URLs (`/en/dashboard`) is dropped; a prefix in front of no page
 *    at all (`/en/nonexistent`) is kept, and the path is served like a
 *    language URL, so it is a 404 there, in that language. A public page
 *    asked for with a parameter it no longer reads (`?from=`, `&rp=`:
 *    lib/http/private-paths.ts) moves permanently (308) to the page
 *    without it, so the old copies of a page fold into the page.
 *
 * 1. The Content-Security-Policy (lib/http/csp.ts) with a fresh nonce. It is
 *    set on the request too, which is where Next finds the nonce to stamp on
 *    its own script tags, and on the response, which is what the browser
 *    enforces. Every page is already rendered per request (the root layout
 *    reads the session and language cookies), so a per-request nonce costs
 *    no static rendering or CDN caching that existed before.
 *
 * 2. A cheap gate that saves anonymous visitors a render: no cookie, no page.
 *    The real check -- session row live, account not disabled -- happens in
 *    the layouts against the database; a cookie alone never decides
 *    permission. User and console sessions never cross. Redirects carry no
 *    document, so they need no policy.
 */

/** Where `/sitemap.xml`, the sitemap index, is built (app/sitemap-index.xml/route.ts, lib/sitemaps.ts). */
export const SITEMAP_INDEX_ROUTE = '/sitemap-index.xml';

/**
 * `pathAndSearch` on this request's own origin. Set as a path, never parsed
 * as a URL against this one, so whatever the path holds it cannot name
 * another host.
 */
function onSite(request: NextRequest, pathAndSearch: string): URL {
  const url = request.nextUrl.clone();
  const at = pathAndSearch.indexOf('?');
  url.pathname = at < 0 ? pathAndSearch : pathAndSearch.slice(0, at);
  url.search = at < 0 ? '' : pathAndSearch.slice(at);
  return url;
}

export function middleware(request: NextRequest): NextResponse {
  if (request.nextUrl.pathname === '/sitemap.xml') return NextResponse.rewrite(new URL(SITEMAP_INDEX_ROUTE, request.url));
  /* The IndexNow key file, `/<key>.txt` at the root as the protocol asks (lib/http/indexnow-key.ts); no such path without a key. */
  const keyFile = indexNowKeyFile(request.nextUrl.pathname);
  if (keyFile) return new NextResponse(keyFile.body, keyFile);
  const localized = splitLocale(request.nextUrl.pathname);
  const publicPath = isLocalizedPath(localized?.path ?? request.nextUrl.pathname);
  const trimmed = publicPath ? withoutRetiredParams(request.nextUrl.search) : null;
  const search = trimmed ?? request.nextUrl.search;
  if (localized && trimmed !== null) return NextResponse.redirect(onSite(request, request.nextUrl.pathname + trimmed), 308);
  if (localized && !isLocalizedPath(localized.path) && isUnlocalizedRoute(localized.path)) return NextResponse.redirect(onSite(request, localized.path + search));
  const path = localized?.path ?? request.nextUrl.pathname;
  if (!localized && isLocalizedPath(path)) {
    const acceptLanguage = request.headers.get('accept-language');
    const unspoken = !request.cookies.has(LOCALE_COOKIE) && !acceptLanguage?.trim();
    const locale = unspoken ? SEARCH_DEFAULT_LOCALE : localeFromRequest((name) => request.cookies.get(name), acceptLanguage);
    /* An old address of the posts goes straight to its new one, never for good (below). */
    const moved = movedPostsPath(path, request.nextUrl.searchParams);
    const response = NextResponse.redirect(onSite(request, moved ? localePath(locale, '/') + moved : localePath(locale, path) + search), unspoken && !moved ? 308 : 307);
    response.headers.set('Vary', 'Cookie, Accept-Language');
    if (unspoken || moved) response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }
  /* The posts feed's old addresses: Explore's 帖子 tab now (lib/domain/posts-view.ts), in the same language. Temporary and not stored, so no browser goes on using one that changes again. */
  const moved = localized ? movedPostsPath(path, request.nextUrl.searchParams) : null;
  if (localized && moved) {
    const response = NextResponse.redirect(onSite(request, localePath(localized.locale, '/') + moved), 307);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }
  const headers = new Headers(request.headers);
  /* Only the URL says which language a page is in; a client cannot send it. */
  headers.delete(LOCALE_HEADER);
  if (localized) headers.set(LOCALE_HEADER, localized.locale);
  if ((path === '/admin' || path.startsWith('/admin/')) && path !== '/admin/login' && path !== '/admin/recover') {
    // A signed-out deep link signs in first, then comes back (`next`).
    if (!request.cookies.has(ADMIN_SESSION_COOKIE)) return NextResponse.redirect(new URL(adminLoginHref(path + request.nextUrl.search), request.url));
    headers.set(PATH_HEADER, path + request.nextUrl.search);
  } else if (WORKSPACE_PATHS.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) {
    if (!request.cookies.has(SESSION_COOKIE)) {
      const login = new URL('/login', request.url);
      login.searchParams.set('returnTo', path + request.nextUrl.search);
      return NextResponse.redirect(login);
    }
    headers.set(PATH_HEADER, path + request.nextUrl.search);
  }
  const policy = contentSecurityPolicy({ nonce: createNonce(), dev: process.env.NODE_ENV === 'development', paddleSandbox: process.env.PADDLE_ENVIRONMENT === 'sandbox' });
  const name = policyHeaderName();
  /* Drop whatever a client sent under either name: Next reads the nonce from the first it finds. */
  headers.delete('content-security-policy');
  headers.delete('content-security-policy-report-only');
  headers.set(name, policy);
  const response = localized ? NextResponse.rewrite(onSite(request, path + search), { request: { headers } }) : NextResponse.next({ request: { headers } });
  response.headers.set(name, policy);
  return response;
}

/*
 * Every page. Not API routes, Next's static and image files, `/media` blobs,
 * link-preview images (`/og/…`) or files under public/ (none of them is a
 * document; next.config.mjs gives them a policy that allows nothing).
 */
export const config = {
  matcher: ['/((?!api/|_next/static/|_next/image|media/|video/|og/|favicon.ico).*)'],
};
