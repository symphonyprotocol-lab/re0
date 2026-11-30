import { REE_COLORS, type ReeColor } from '@/lib/constants';

/**
 * How a Ree without a picture is drawn in the new design (设计规范, Ree
 * 头像): two letters of its name on one of six colours. Both depend only on
 * the Ree, so it looks the same everywhere.
 */
export const REE_MARK_COLORS = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'] as const;
export type ReeMarkColor = (typeof REE_MARK_COLORS)[number];

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** A Chinese name's first two characters; otherwise the first and last words' initials, or one word's first two letters. */
export function reeInitials(name: string): string {
  const trimmed = name.trim();
  if (CJK.test(Array.from(trimmed)[0] ?? '')) return Array.from(trimmed.replace(/\s+/g, '')).slice(0, 2).join('');
  /* Only words that start with a letter or a digit: "Q&A (2026)" has no "(" in it. */
  const words = trimmed.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const first = words[0] ?? 'R';
  const letters = words.length > 1 ? `${Array.from(first)[0]}${Array.from(words[words.length - 1]!)[0]}` : Array.from(first).slice(0, 2).join('');
  return letters.toUpperCase();
}

/** Each colour an owner can pick (设置 · 默认头像配色) as the nearest of the six; `default` is not a pick. */
const PICKED: Record<Exclude<ReeColor, 'default'>, ReeMarkColor> = { lilac: 'c5', sand: 'c4', sage: 'c1', rose: 'c3', slate: 'c2' };

/** The owner's colour when they picked one; otherwise the one its id always picks. */
export function avatarColor({ id, color }: { id: string; color?: string | null }): ReeMarkColor {
  if (color && color !== 'default' && REE_COLORS.includes(color as ReeColor)) return PICKED[color as Exclude<ReeColor, 'default'>];
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (Math.imul(hash, 31) + id.charCodeAt(i)) >>> 0;
  return REE_MARK_COLORS[hash % REE_MARK_COLORS.length]!;
}
