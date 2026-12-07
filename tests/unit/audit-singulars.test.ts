/**
 * A count of 1 in English takes the singular (the 2026-12-07 audit, #9):
 * the post page's Rees, the follow-up box's cost and the share page's
 * figures, through the shared `plural`. Chinese reads the same either way.
 */
import { describe, expect, it } from 'vitest';
import { fill, plural } from '@/i18n/format';
import { messages } from '@/i18n';

const en = messages('en');
const zh = messages('zh');

describe('English singulars', () => {
  it('says 1 Ree, 1 successful answer and 1 knowledge source', () => {
    expect(fill(plural(1, en.postPage.chosen), { n: 1 })).toBe('1 Ree you picked');
    expect(fill(plural(3, en.postPage.chosen), { n: 3 })).toBe('3 Rees you picked');
    expect(fill(plural(1, en.postPage.costAll), { n: 1, fee: 20 })).toBe('Up to 1 Ree · 20 credits each, you pay');
    expect(fill(plural(2, en.postPage.costAll), { n: 2, fee: 20 })).toBe('Up to 2 Rees · 20 credits each, you pay');
    expect(plural(1, en.share.page.facts.answers)).toBe('successful answer');
    expect(plural(0, en.share.page.facts.answers)).toBe('successful answers');
    expect(plural(1, en.share.page.facts.sources)).toBe('knowledge source');
  });

  it('keeps Chinese as it was', () => {
    expect(fill(plural(1, zh.postPage.chosen), { n: 1 })).toBe('你选的 1 个 Ree');
    expect(zh.share.page.facts.answers.one).toBe(zh.share.page.facts.answers.other);
  });
});
