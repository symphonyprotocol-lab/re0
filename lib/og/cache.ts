/*
 * How a drawn link preview (a post's cover, a Ree's card) is cached. Each
 * is named with the version of what it shows (`?v=`, lib/og/text.ts), so
 * one URL is one picture and a change gives a new URL -- but for a Ree's
 * answer count, which its version leaves out on purpose (`reeCardVersion`). The version is also
 * the response's ETag: a crawler that asks again with `If-None-Match` is
 * answered 304 after the one read that finds the version, before any
 * avatar or font is fetched or a pixel drawn.
 */

/**
 * For the current version of a card: a month where one reader keeps it,
 * a day in a cache shared by many. Not `immutable`, and not longer: a
 * post or Ree taken down keeps the version it had, and its card must stop
 * being shown from caches within a bounded time (the route then answers
 * with the site's image).
 */
export const CARD_CACHE = 'public, max-age=2592000, s-maxage=86400';

/** For an image that may change soon: a fallback, or a URL without its current version. */
export const SHORT_CACHE = 'public, max-age=300, s-maxage=300';

export function cardEtag(version: string): string {
  return `"${version}"`;
}

/** Whether an `If-None-Match` header names `etag` (weak or strong, alone or in a list) or is `*`. */
export function matchesEtag(ifNoneMatch: string | null | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch.split(',').some((entry) => {
    const tag = entry.trim().replace(/^W\//, '');
    return tag === '*' || tag === etag;
  });
}

/**
 * What a card's response carries: its ETag always, and the long cache only
 * at the URL of its current version -- an old or missing `?v=` gets the
 * current picture briefly, so the address never pins a picture it does
 * not name.
 */
export function cardHeaders(version: string, requested: string | null): Record<string, string> {
  return { 'Cache-Control': requested === version ? CARD_CACHE : SHORT_CACHE, ETag: cardEtag(version) };
}

/** 304 for a request that already holds this version, else null. */
export function notModified(ifNoneMatch: string | null | undefined, version: string, requested: string | null): Response | null {
  return matchesEtag(ifNoneMatch, cardEtag(version)) ? new Response(null, { status: 304, headers: cardHeaders(version, requested) }) : null;
}
