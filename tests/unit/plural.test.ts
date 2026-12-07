/**
 * English counts at 1 (redesign audit #9): 「1 page」, not 「1 pages」. The
 * knowledge and My Rees strings that take a count carry both forms, and
 * `plural` picks one; Chinese has the same text in each.
 */
import { describe, expect, it } from 'vitest';
import { messages } from '@/i18n';
import { fill, plural } from '@/i18n/format';

const en = messages('en');
const zh = messages('zh');

describe('a count’s words', () => {
  it('takes the singular only for exactly one', () => {
    const forms = { one: '{n} page', other: '{n} pages' };
    expect(fill(plural(1, forms), { n: 1 })).toBe('1 page');
    expect(fill(plural(0, forms), { n: 0 })).toBe('0 pages');
    expect(fill(plural(18, forms), { n: 18 })).toBe('18 pages');
  });

  it('reads right at one in the knowledge library and on My Rees', () => {
    const lib = en.knowledge.lib;
    expect(fill(plural(1, lib.pages), { n: 1 })).toBe('1 page');
    expect(fill(plural(1, lib.files), { n: 1 })).toBe('1 file');
    expect(fill(plural(1, lib.chunks), { n: 1 })).toBe('1 chunk');
    expect(fill(plural(1, lib.chars), { n: 1 })).toBe('1 char');
    expect(fill(plural(1, lib.crawl), { done: 0, found: 1 })).toBe('0 of 1 page');
    expect(fill(plural(46, lib.crawl), { done: 32, found: 46 })).toBe('32 of 46 pages');
    expect(fill(plural(1, en.knowledge.children.pages), { n: 1 })).toBe('1 page');
    expect(fill(plural(1, en.knowledge.pv.crawlBadge), { status: 'Processing', done: 1, found: 1 })).toBe('Processing · 1 of 1 page');
    expect(fill(plural(1, en.myRees.card.ready), { n: 1 })).toBe('1 source, ready');
    expect(fill(plural(14, en.myRees.card.ready), { n: 14 })).toBe('All 14 sources ready');
  });

  it('says the same in Chinese either way', () => {
    for (const forms of [zh.knowledge.lib.pages, zh.knowledge.lib.files, zh.knowledge.lib.chunks, zh.knowledge.lib.chars, zh.knowledge.lib.crawl, zh.knowledge.children.pages, zh.knowledge.children.files, zh.knowledge.pv.crawlBadge, zh.myRees.card.ready]) {
      expect(forms.one).toBe(forms.other);
    }
  });
});
