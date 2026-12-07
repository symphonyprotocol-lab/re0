import { describe, expect, it } from 'vitest';
import { messages } from '@/i18n';
import { plural } from '@/i18n/format';

describe('plural', () => {
  it('picks the English form for one and for any other number, and writes the number', () => {
    expect(plural('{n} answer|{n} answers', 1, 'en')).toBe('1 answer');
    expect(plural('{n} answer|{n} answers', 0, 'en')).toBe('0 answers');
    expect(plural('{n} answer|{n} answers', 1200, 'en')).toBe('1,200 answers');
    expect(plural('{n} of {name}|{n} of {name}s', 2, 'en', { name: 'x' })).toBe('2 of xs');
  });

  it('uses a template without forms as it is', () => {
    expect(plural('{n} 个回答', 1, 'zh')).toBe('1 个回答');
    expect(plural('{n} 个回答', 1200, 'zh')).toBe('1,200 个回答');
  });

  it('says one answer, question and public answer on the cards', () => {
    const en = messages('en');
    const zh = messages('zh');
    expect(plural(en.explore.answers, 1, 'en')).toBe('1 answer');
    expect(plural(en.discover.card.weekQuestions, 1, 'en')).toBe('1 new question this week');
    expect(plural(en.discover.card.publicQa, 1, 'en')).toBe('1 public answer');
    expect(plural(en.discover.card.publicQa, 3, 'en')).toBe('3 public answers');
    for (const template of [zh.explore.answers, zh.discover.card.weekQuestions, zh.discover.card.publicQa]) expect(template).not.toContain('|');
  });
});
