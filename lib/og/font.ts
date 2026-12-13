/**
 * Fonts for the `next/og` cards, as the site sets its text (kit root.ts):
 * Latin and numbers in Nunito, Chinese in a Chinese face -- the site leaves
 * that to the system, the cards take Noto Sans SC. Satori's built-in font is
 * Latin only and has no bold, so both are fetched from Google Fonts, subset
 * by `text=` to the glyphs a card draws (tens of KB, where a whole Chinese
 * face is ~8 MB a weight and satori cannot read woff2). Satori draws each
 * glyph in the first family that has it, so Nunito comes first. Without the
 * network, null: a caller draws a card that needs no font instead of one
 * with boxes for letters.
 */

export const OG_LATIN = 'Nunito';
export const OG_CJK = 'Noto Sans SC';
/** A card's `fontFamily`. */
export const OG_FONT_FAMILY = `${OG_LATIN}, ${OG_CJK}`;

/** The kit's body text, labels and headings (kit.css `.ui`, `.ui-h2`, `.ui-h1`). */
export type OgWeight = 600 | 800 | 900;
export const OG_WEIGHTS: readonly OgWeight[] = [600, 800, 900];

export type OgFont = { name: string; data: ArrayBuffer; weight: OgWeight; style: 'normal' };

const TIMEOUT_MS = 3_000;

async function subset(family: string, text: string, weight: OgWeight): Promise<ArrayBuffer> {
  const query = `family=${encodeURIComponent(family)}:wght@${weight}&text=${encodeURIComponent(text)}`;
  const css = await fetch(`https://fonts.googleapis.com/css2?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) }).then((response) => {
    if (!response.ok) throw new Error(`fonts.googleapis.com ${response.status}`);
    return response.text();
  });
  const url = /src: url\(([^)]+)\) format\('(?:opentype|truetype)'\)/.exec(css)?.[1];
  if (!url) throw new Error('no font in the stylesheet');
  return fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) }).then((response) => {
    if (!response.ok) throw new Error(`font ${response.status}`);
    return response.arrayBuffer();
  });
}

/** The glyphs of `text` (each once) in the given weights, in Nunito and, if it has more than Latin, Noto Sans SC; or null if any could not be fetched. */
export async function ogFonts(text: string, weights: readonly OgWeight[] = OG_WEIGHTS): Promise<OgFont[] | null> {
  /* With the ellipsis satori's lineClamp may draw, whether or not the text has one. */
  const glyphs = [...new Set(`${text.replace(/\s/g, '')}…`)].join('') + ' ';
  /* Nunito has Latin and its punctuation; anything else (Chinese, "→") needs the second family. */
  const families = /[^\u0000-\u024F\u2000-\u206F]/u.test(glyphs) ? [OG_LATIN, OG_CJK] : [OG_LATIN];
  const wanted = families.flatMap((name) => weights.map((weight) => ({ name, weight })));
  try {
    const data = await Promise.all(wanted.map(({ name, weight }) => subset(name, glyphs, weight)));
    return wanted.map(({ name, weight }, index) => ({ name, data: data[index]!, weight, style: 'normal' }));
  } catch {
    return null;
  }
}

/** Every string in a card's tree, for the subset: what `ogFonts` needs to be given. */
export function textOf(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (typeof node === 'object' && 'props' in node) {
    const element = node as { type: unknown; props: { children?: unknown } };
    if (typeof element.type === 'function') return textOf((element.type as (props: unknown) => unknown)(element.props));
    return textOf(element.props.children);
  }
  return '';
}
