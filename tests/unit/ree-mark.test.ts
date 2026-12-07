/**
 * A Ree without a picture: its avatar and its default cover have the same
 * letters and colour, whole characters only, and the cover's can be read.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DefaultCover } from '@/components/rees/default-cover';
import { ReeMarkAvatar } from '@/components/ui/kit/parts';
import { REE_COLORS } from '@/lib/constants';
import { avatarColor, REE_MARK_COLORS, reeInitials } from '@/lib/domain/ree-mark';

describe('reeInitials', () => {
  it.each([
    ['Singapore HR Basics', 'SB'], ['Runbook', 'RU'], ['x', 'X'], ['Q&A (2026)', 'Q2'], ['新加坡 雇佣法', '新加'], ['新', '新'], ['港股 IPO 规则', '港股'], ['K8s 手册', 'K手'], ['ひらがな', 'ひら'],
    ['🧪 Lab Notebook', 'LN'], ['', 'R'], ['   ', 'R'], ['(x)', 'X'],
  ])('keeps its rules: %j', (name, expected) => {
    expect(reeInitials(name)).toBe(expected);
  });

  it.each([
    ['a joined emoji in a Chinese name', '新👩\u200d🔬', '新👩\u200d🔬'], ['a skin tone', '新👍🏽好', '新👍🏽'], ['a flag', '新🇸🇬', '新🇸🇬'],
    ['a letter and its mark, one word', 'e\u0301cole', 'E\u0301C'], ['a letter and its mark, two words', 'e\u0301cole Ville', 'E\u0301V'], ['a mark inside a word', 'Cafe\u0301 Bar', 'CB'],
    ['a keycap', '1️⃣ Step', '1️⃣S'], ['Hangul as separate letters', '\u1112\u1161\u11ab\u1100\u1173\u11af', '\u1112\u1161\u11ab\u1100\u1173\u11af'], ['a rare character', '𠮷野 家', '𠮷野'],
  ])('never splits %s', (_, name, expected) => {
    expect(reeInitials(name)).toBe(expected);
  });

  it('has no letters to take from only emoji, and never fails on damaged text', () => {
    for (const name of ['🧪', '👩\u200d🔬 👍🏽', '🇸🇬🇨🇳', '\u0301', '\u200d', '\ud83d']) expect(reeInitials(name)).toBe('R');
    expect(Buffer.from(reeInitials('新\ud83d'), 'utf8').length).toBeGreaterThan(0);
  });
});

describe('the cover and the avatar', () => {
  const ids = Array.from({ length: 24 }, (_, n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
  const names = ['Singapore HR Basics', '新加坡雇佣法', '🧪 Lab Notebook', '新👩\u200d🔬', 'e\u0301cole', ''];
  const cover = (ree: { id: string; name: string; color?: string | null }) => renderToStaticMarkup(createElement(DefaultCover, ree));
  const avatar = (ree: { id: string; name: string; color?: string | null }) => renderToStaticMarkup(createElement(ReeMarkAvatar, { ree }));
  const letters = (html: string) => /<span[^>]*>([^<]*)<\/span>(?:<\/span>)?$/.exec(html)![1];

  it('have the same letters and colour, with a colour picked or not', () => {
    for (const color of [...REE_COLORS, null, undefined, 'unknown']) {
      for (const id of ids) {
        for (const name of names) {
          const ree = { id, name, color };
          const token = `var(--color-re-${avatarColor(ree)})`;
          const [coverHtml, avatarHtml] = [cover(ree), avatar(ree)];
          expect(coverHtml).toContain(`--cover:${token}`);
          expect(avatarHtml).toContain(`--c:${token}`);
          expect(letters(coverHtml)).toBe(letters(avatarHtml));
          expect(letters(coverHtml)).toBe(reeInitials(name));
        }
      }
    }
  });

  it('use every colour when none is picked, and the picked one whatever the id', () => {
    expect(new Set(ids.map((id) => /--cover:([^;"]+)/.exec(cover({ id, name: 'A', color: 'default' }))![1])).size).toBe(REE_MARK_COLORS.length);
    for (const color of REE_COLORS.filter((entry) => entry !== 'default')) expect(new Set(ids.map((id) => cover({ id, name: 'A', color }))).size).toBe(1);
  });
});

describe('the cover’s letters', () => {
  const root = join(__dirname, '../..');
  const tokens = readFileSync(join(root, 'app/globals.css'), 'utf8');
  const css = readFileSync(join(root, 'components/rees/default-cover.css'), 'utf8');
  type Rgb = [number, number, number];
  const token = (name: string) => {
    const hex = new RegExp(`--color-re-${name}:\\s*#([0-9a-f]{6})`, 'i').exec(tokens)![1]!;
    return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb;
  };
  const luminance = (rgb: Rgb) => {
    const [r, g, b] = rgb.map((value) => (value / 255 <= 0.03928 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: Rgb, b: Rgb) => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (high + 0.05) / (low + 0.05);
  };

  it('can be read on every colour, at both ends of the gradient', () => {
    const shares = [...css.matchAll(/color-mix\(in srgb, var\(--cover\) (\d+)%, #fff\)/g)].map((match) => Number(match[1]) / 100);
    expect(shares).toHaveLength(2);
    const text = css.slice(css.indexOf('.default-cover > span'));
    expect(text).toContain('color: var(--cover-ink)');
    expect(text).not.toContain('opacity');
    expect(renderToStaticMarkup(createElement(DefaultCover, { id: 'a', name: 'A' }))).toContain('--cover-ink:var(--color-re-ink)');
    for (const name of REE_MARK_COLORS) {
      for (const share of shares) {
        const background = token(name).map((value) => value * share + 255 * (1 - share)) as Rgb;
        expect(contrast(token('ink'), background), `${name} at ${share}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
