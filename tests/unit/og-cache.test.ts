import { describe, expect, it } from 'vitest';
import { CARD_CACHE, cardEtag, cardHeaders, matchesEtag, notModified, SHORT_CACHE } from '@/lib/og/cache';

describe('a drawn link preview\'s caching', () => {
  it('keeps the picture at the address of its current version, and any other address briefly', () => {
    expect(cardHeaders('abc', 'abc')).toEqual({ 'Cache-Control': CARD_CACHE, ETag: '"abc"' });
    expect(cardHeaders('abc', 'old')).toEqual({ 'Cache-Control': SHORT_CACHE, ETag: '"abc"' });
    expect(cardHeaders('abc', null)).toEqual({ 'Cache-Control': SHORT_CACHE, ETag: '"abc"' });
    /* Long, but bounded and revalidated: a card taken down must leave caches. */
    expect(CARD_CACHE).toMatch(/^public, max-age=\d{7,}/);
    expect(CARD_CACHE).not.toMatch(/immutable|stale-/);
  });

  it('reads If-None-Match: one tag or a list, weak or strong, or any', () => {
    const etag = cardEtag('abc');
    for (const header of ['"abc"', 'W/"abc"', '"x", "abc"', '"x",W/"abc"', '*']) expect(matchesEtag(header, etag), header).toBe(true);
    for (const header of [null, undefined, '', '"abd"', 'abc', '"x", "y"']) expect(matchesEtag(header, etag), String(header)).toBe(false);
  });

  it('answers 304 with the same headers only to a request that holds the current version', () => {
    const response = notModified('"abc"', 'abc', 'abc')!;
    expect(response.status).toBe(304);
    expect(response.headers.get('etag')).toBe('"abc"');
    expect(response.headers.get('cache-control')).toBe(CARD_CACHE);
    expect(response.body).toBeNull();
    expect(notModified('"old"', 'abc', 'abc')).toBeNull();
    expect(notModified(null, 'abc', 'abc')).toBeNull();
  });
});
