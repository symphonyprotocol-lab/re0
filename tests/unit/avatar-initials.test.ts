import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DefaultCover } from '@/components/rees/default-cover';
import { avatarInitials, UserAvatar } from '@/components/ui/ree-avatar';
import { graphemes } from '@/lib/domain/graphemes';
import { reeInitials } from '@/lib/domain/ree-mark';

const FAMILY = '👨‍👩‍👧';

describe('avatarInitials', () => {
  it.each([
    ['Refund Helper', 'RH'], ['Singapore HR Basics', 'SB'], ['Runbook', 'RU'], ['re0 User Guide', 'RG'], ['x', 'X'], ['  mia   chen ', 'MC'],
    ['海洋知识', '海洋'], ['设计系统 笔记', '设笔'], ['新', '新'], ['K8s 手册', 'K手'], ["O'Neil", "O'"], ['', 'R'], ['   ', 'R'],
  ])('keeps an ordinary name as it was: %j', (name, expected) => {
    expect(avatarInitials(name)).toBe(expected);
  });

  it.each([
    ['first word', '🚀 Rocket Guide', '🚀G'], ['first word, Chinese', '📚 知识库', '📚知'], ['last word', 'AI 🚀', 'A🚀'], ['only word', '🚀', '🚀'],
    ['both words', '🚀 📚', '🚀📚'], ['one word of two', '🚀📚', '🚀📚'], ['one word with text', '🚀Rocket', '🚀R'],
    ['joined, only word', FAMILY, FAMILY], ['joined, one word', `${FAMILY}Family`, `${FAMILY}F`], ['joined, first word', `${FAMILY} Home`, `${FAMILY}H`],
    ['joined, last word', `Our ${FAMILY}`, `O${FAMILY}`], ['joined with a variation selector', '❤️‍🔥 Love', '❤️‍🔥L'],
    ['skin tone', '👍🏽 Yes', '👍🏽Y'], ['flag', '🇸🇬 Law', '🇸🇬L'], ['two flags', '🇸🇬🇨🇳', '🇸🇬🇨🇳'], ['tag flag', '🏴󠁧󠁢󠁥󠁮󠁧󠁿 Cup', '🏴󠁧󠁢󠁥󠁮󠁧󠁿C'], ['keycap', '1️⃣ Step', '1️⃣S'],
  ])('keeps an emoji whole: %s', (_, name, expected) => {
    expect(avatarInitials(name)).toBe(expected);
  });

  it('keeps a letter with its marks, decomposed Hangul and rare characters whole', () => {
    expect(avatarInitials('école Ville')).toBe('ÉV');
    expect(avatarInitials('한글')).toBe('한글');
    expect(avatarInitials('𠮷野 家')).toBe('𠮷家');
    /* Damaged text never fails. */
    for (const name of ['́', '‍', '\ud83d']) expect(() => avatarInitials(name)).not.toThrow();
  });

  it('splits these names as Intl.Segmenter does', () => {
    const segments = new Intl.Segmenter('en', { granularity: 'grapheme' });
    for (const word of ['🚀Rocket', '📚知识库', `${FAMILY}Family`, '❤️‍🔥Love', '👍🏽Yes', '🇸🇬🇨🇳Law', '🏴󠁧󠁢󠁥󠁮󠁧󠁿Cup', '1️⃣Step', 'école', '한글', '海洋知识', 'Runbook']) {
      expect(avatarInitials(word), word).toBe([...segments.segment(word)].slice(0, 2).map(({ segment }) => segment).join('').toUpperCase());
    }
  });

  it('reaches the page as valid text, so the sent HTML and the browser’s text match', () => {
    for (const name of ['🚀 Rocket Guide', '📚 知识库', 'AI 🚀', '🚀', FAMILY]) {
      for (const [html, initials] of [
        [renderToStaticMarkup(createElement(DefaultCover, { id: 'a', name })), reeInitials(name)],
        [renderToStaticMarkup(createElement(UserAvatar, { name })), avatarInitials(name)],
      ] as const) {
        expect(html).toContain(`>${initials}<`);
        /* What UTF-8 turns half an emoji into. */
        expect(Buffer.from(html, 'utf8').toString('utf8')).toBe(html);
      }
    }
  });
});

it('graphemes gives whole characters, and none for empty text', () => {
  expect(graphemes('')).toEqual([]);
  expect(graphemes('新👩\u200d🔬e\u0301🇸🇬')).toEqual(['新', '👩\u200d🔬', 'e\u0301', '🇸🇬']);
  expect(graphemes('\ud83d')).toHaveLength(1);
});
