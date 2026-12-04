/** 我的 Ree: what a Ree's state and sources say, the list's addresses, and when its bar sticks (lib/domain/my-rees.ts). */
import { describe, expect, it } from 'vitest';
import { nextStuck } from '@/components/my-rees/use-stuck';
import { myReesHref, myReesQuery, reeReadiness, reeState } from '@/lib/domain/my-rees';

describe('a Ree’s state', () => {
  it('is taken down whatever its owner chose', () => {
    expect(reeState({ isPublic: true, isPublished: true, moderatedAt: new Date() })).toBe('moderated');
    expect(reeState({ isPublic: false, moderatedAt: '2026-11-01T00:00:00Z' })).toBe('moderated');
  });

  it('tells public and published apart', () => {
    expect(reeState({ isPublic: true, isPublished: true, moderatedAt: null })).toBe('published');
    expect(reeState({ isPublic: true, isPublished: false, moderatedAt: null })).toBe('unpublished');
    expect(reeState({ isPublic: false, isPublished: false, moderatedAt: null })).toBe('private');
  });
});

describe('a Ree’s sources', () => {
  it('say what needs the owner first', () => {
    expect(reeReadiness({ sources: 0, ready: 0, processing: 0, failed: 0 })).toBe('empty');
    expect(reeReadiness({ sources: 5, ready: 2, processing: 2, failed: 1 })).toBe('failed');
    expect(reeReadiness({ sources: 5, ready: 3, processing: 2, failed: 0 })).toBe('processing');
    expect(reeReadiness({ sources: 5, ready: 5, processing: 0, failed: 0 })).toBe('ready');
  });

  it('are not all ready while one is paused', () => {
    expect(reeReadiness({ sources: 5, ready: 4, processing: 0, failed: 0 })).toBe('partial');
  });
});

describe('the list’s address', () => {
  it('reads what it writes', () => {
    for (const href of ['/rees', '/rees?q=marine&visibility=unpublished&sort=sources&order=desc&view=list&size=24&page=3', '/rees?visibility=published', '/rees?sort=name&order=asc']) {
      const search = Object.fromEntries(new URL(href, 'https://re0.test').searchParams);
      expect(myReesHref(myReesQuery(search))).toBe(href);
    }
  });

  it('falls back to the defaults', () => {
    expect(myReesQuery({ visibility: 'secret', sort: 'income', size: '13', page: '-2', view: 'map' })).toEqual({ q: '', visibility: 'all', sort: 'default', size: 12, page: 1, view: 'cards' });
    expect(myReesQuery({ page: '1.5' }).page).toBe(1);
    expect(myReesQuery({ q: ` ${'x'.repeat(300)} ` }).q).toHaveLength(200);
  });

  it('keeps an address’s default direction when it names none', () => {
    expect(myReesQuery({ sort: 'name' }).sort).toBe('name_asc');
    expect(myReesQuery({ sort: 'answers' }).sort).toBe('answers_desc');
  });
});

describe('the bar', () => {
  it('catches and lets go at different places, so it does not flicker as it shrinks', () => {
    expect(nextStuck(false, 10)).toBe(false);
    expect(nextStuck(false, -1)).toBe(true);
    /* It shrank: the marker came back down a little, and it stays. */
    expect(nextStuck(true, 40)).toBe(true);
    expect(nextStuck(true, 64)).toBe(false);
  });
});
