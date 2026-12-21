import { createHash } from 'node:crypto';
import { plainOf, redact } from '@/lib/domain/public-qa';

/*
 * The words on a link preview (`next/og`), before layout: satori's
 * `lineClamp` draws the ellipsis, but it cuts at the last glyph that fits,
 * mid-word in English, and every glyph it may draw is fetched in the font
 * subset (lib/og/font.ts). So text is laid out here first, by an estimate
 * of each word's width, and cut after the last whole word of its last
 * line; the clamp ends whatever the estimate let through, and the subset
 * stays small.
 */

const WIDE = /[\u1100-\u11FF\u2E80-\u9FFF\uA960-\uA97F\uAC00-\uD7FF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/;

/* Nunito's advance widths, in hundredths of an em, for " " to "~": at 600 (body) and 900 (headings). */
const NUNITO_600 = [26, 24, 42, 60, 60, 94, 71, 23, 34, 34, 45, 60, 24, 43, 24, 30, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 24, 24, 60, 60, 60, 45, 95, 74, 68, 68, 75, 59, 55, 73, 77, 27, 34, 64, 55, 86, 74, 78, 64, 78, 68, 62, 61, 73, 70, 111, 66, 61, 60, 33, 30, 33, 60, 50, 37, 54, 59, 47, 59, 54, 35, 59, 58, 24, 25, 52, 31, 87, 58, 56, 59, 59, 37, 48, 36, 57, 52, 85, 53, 52, 47, 37, 28, 37, 60];
const NUNITO_900 = [29, 27, 52, 60, 60, 96, 77, 27, 41, 41, 46, 60, 27, 44, 27, 35, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 27, 27, 60, 60, 60, 48, 95, 76, 70, 69, 79, 61, 58, 75, 79, 31, 39, 71, 58, 88, 76, 81, 68, 81, 71, 65, 64, 75, 74, 113, 70, 64, 62, 40, 35, 40, 60, 50, 40, 57, 62, 48, 62, 56, 40, 63, 61, 28, 29, 58, 35, 90, 61, 60, 62, 62, 43, 50, 43, 60, 54, 87, 57, 54, 49, 44, 32, 44, 60];

/**
 * The width of `text` in ems, as the cards set it (lib/og/font.ts): CJK and
 * full-width in Noto Sans SC, 1 each; ASCII by Nunito's own widths, at the
 * body's weight or, `bold`, the headings'; other Latin about 0.6.
 */
export function ems(text: string, bold = false): number {
  const widths = bold ? NUNITO_900 : NUNITO_600;
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    width += WIDE.test(char) ? 1 : code >= 32 && code <= 126 ? widths[code - 32]! / 100 : 0.6;
  }
  return width;
}

/** Words (a run of non-space, non-CJK characters, with the spaces after it) and single CJK characters, in order. */
function tokens(text: string): string[] {
  const out: string[] = [];
  let word = '';
  for (const char of text) {
    if (WIDE.test(char)) {
      if (word) out.push(word);
      out.push(char);
      word = '';
    } else if (char === ' ' || !word.endsWith(' ')) {
      word += char;
    } else {
      out.push(word);
      word = char;
    }
  }
  if (word) out.push(word);
  return out;
}

/**
 * `text` (whitespace folded) as it fits `lines` lines of `perLine` ems:
 * whole if it does, else cut after the last whole word of the last line --
 * anywhere in CJK, which has no words -- with room left for "…". A word
 * longer than a line is cut by its characters.
 */
export function fitLines(text: string, perLine: number, lines: number, bold = false): string {
  const line = text.replace(/\s+/g, ' ').trim();
  const all = tokens(line);
  const cut: string[] = [];
  let row = 1;
  let width = 0;
  for (const [index, token] of all.entries()) {
    const size = ems(token.trimEnd(), bold);
    /* The last line keeps an em for the ellipsis, unless this is the last word. */
    const room = row === lines && index < all.length - 1 ? perLine - 1 : perLine;
    if (width + size <= room) {
      cut.push(token);
      width += ems(token, bold);
      continue;
    }
    if (row < lines && size <= perLine) {
      row += 1;
      cut.push(token);
      width = ems(token, bold);
      continue;
    }
    if (width === 0 || size > perLine) {
      /* A word longer than a line: what fits of it, by its characters. */
      for (const char of token) {
        const next = ems(char, bold);
        if (width + next > perLine - 1) break;
        cut.push(char);
        width += next;
      }
    }
    return `${cut.join('').replace(/[\s,，、。.:：;；·-]+$/u, '')}…`;
  }
  return line;
}

/** One line of at most `budget` ems (`fitLines` with one line). */
export function fitText(text: string, budget: number, bold = false): string {
  return fitLines(text, budget, 1, bold);
}

/**
 * An answer as the preview quotes it: plain text (no Markdown), no
 * citation markers, and what could identify a person replaced as in an
 * asker's question -- answers are not redacted when written (they keep
 * their sources' links), and a link is no use in an image anyway.
 */
export function coverExcerpt(markdown: string, lang: 'zh' | 'en'): string {
  return redact(plainOf(markdown).replace(/ ?\[\d{1,3}\]/g, ''), lang).replace(/\s+/g, ' ').trim();
}

/**
 * What the post's preview shows, as a short hash for its URL (`?v=`): the
 * question, the language, how many Rees answered and which answer leads.
 * A new answer, a different first answer or an edit gives a new URL, so a
 * platform that fetches the page again also fetches the image again; more
 * helpful votes that leave the order alone keep it.
 */
export function coverVersion(input: { question: string; lang: string; answers: number; firstAnswerId: string | null; firstText?: string | null }): string {
  return createHash('sha256')
    .update(JSON.stringify([input.question, input.lang, input.answers, input.firstAnswerId, input.firstText ?? null]))
    .digest('base64url')
    .slice(0, 12);
}

/**
 * What a Ree's preview shows (lib/og/ree-image.tsx), as a short hash for
 * its URL (`?v=`): its name, description, avatar and colour, its price and
 * how many sources it has. Any of them changing gives a new URL; nothing
 * else about the Ree does.
 *
 * Not how many answers it has given, though the card draws that count
 * too: it grows with every answer, and a new address each time made
 * every crawler and platform fetch the picture again for one digit. So
 * the version -- and the ETag made from it (lib/og/cache.ts) -- does not
 * cover the answer count: a card already held may show an older count
 * until its cache runs out, and a 304 says only that the rest is the same.
 */
export function reeCardVersion(ree: { name: string; description: string; color: string | null; avatarBlob: string | null; queryFee: number; sources: number }): string {
  return createHash('sha256')
    .update(JSON.stringify([ree.name, ree.description.slice(0, REE_CARD_DESCRIPTION_CHARS), ree.color, ree.avatarBlob, ree.queryFee, ree.sources]))
    .digest('base64url')
    .slice(0, 12);
}

/** How much of a Ree's description its card may draw. */
export const REE_CARD_DESCRIPTION_CHARS = 240;

/** A Ree's card (app/og/r/[slug]), at its current version: one address from every page that shows it. */
export function reeCardPath(ree: Parameters<typeof reeCardVersion>[0] & { slug: string }): string {
  return `/og/r/${ree.slug}?v=${reeCardVersion(ree)}`;
}
