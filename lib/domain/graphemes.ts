/**
 * Text as people see its characters: a joined emoji, a flag, or a letter and
 * its marks is one. Not `Intl.Segmenter`: its rules come with each runtime's
 * own Unicode version (and some browsers have none), so the server's initials
 * and the browser's could differ and fail hydration.
 */
const EXTEND = '[\\p{M}\\p{Emoji_Modifier}\\u200c\\uff9e\\uff9f\\u{e0020}-\\u{e007f}]';
const GRAPHEME = new RegExp(
  [
    '\\p{Regional_Indicator}{2}',
    `\\p{Extended_Pictographic}${EXTEND}*(?:\\u200d\\p{Extended_Pictographic}${EXTEND}*)*`,
    /* Hangul typed as separate letters. */
    '[\\u1100-\\u115f]+[\\u1160-\\u11a7]*[\\u11a8-\\u11ff]*',
    '.',
  ].map((base) => `${base}(?:${EXTEND}|\\u200d)*`).join('|'),
  'gsu',
);

/** Its characters as people see them; none for empty text. Damaged text (half an emoji) never fails. */
export function graphemes(text: string): string[] {
  return text.match(GRAPHEME) ?? [];
}
