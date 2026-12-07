/** `plural` picks a count's words: the singular only for exactly one. */
import { describe, expect, it } from 'vitest';
import { messages } from '@/i18n';
import { fill, plural } from '@/i18n/format';

const forms = { one: '{n} page', other: '{n} pages' };

describe('plural', () => {
  it('takes the singular only for exactly one', () => {
    expect(plural(1, forms)).toBe('{n} page');
    expect(plural(0, forms)).toBe('{n} pages');
    expect(plural(2, forms)).toBe('{n} pages');
    expect(plural(1.5, forms)).toBe('{n} pages');
  });

  it('leaves the placeholders to fill', () => {
    expect(fill(plural(1, forms), { n: 1 })).toBe('1 page');
    expect(fill(plural(0, forms), { n: 0 })).toBe('0 pages');
  });

  it('counts one answer, question and public answer on the Ree cards', () => {
    const en = messages('en');
    const say = (n: number, forms: { one: string; other: string }) => fill(plural(n, forms), { n });
    expect(say(1, en.explore.answers)).toBe('1 answer');
    expect(say(3, en.explore.answers)).toBe('3 answers');
    expect(say(1, en.discover.card.weekQuestions)).toBe('1 new question this week');
    expect(say(1, en.discover.card.publicQa)).toBe('1 public answer');
    expect(say(2, en.discover.card.publicQa)).toBe('2 public answers');
    const zh = messages('zh');
    expect(say(1, zh.discover.card.publicQa)).toBe('1 条公开问答');
  });
});
