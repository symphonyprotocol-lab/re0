/**
 * The cards' fonts (lib/og/font.ts): Nunito for Latin, and Noto Sans SC only
 * when a card has more than Latin, each subset to the card's glyphs, in the
 * kit's weights; null when any of them cannot be fetched.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ogFonts } from '@/lib/og/font';

afterEach(() => vi.unstubAllGlobals());

/** Google Fonts as far as `ogFonts` sees it, recording each stylesheet asked for. */
function googleFonts(fail = false) {
  const asked: URL[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.hostname === 'fonts.googleapis.com') {
      asked.push(url);
      if (fail) return new Response('', { status: 400 });
      return new Response(`@font-face { src: url(https://fonts.gstatic.com/${url.searchParams.get('family')}) format('truetype'); }`);
    }
    return new Response(new Uint8Array([1, 2, 3]));
  });
  return asked;
}

describe('ogFonts', () => {
  it('fetches only Nunito for a Latin card, in the three weights', async () => {
    const asked = googleFonts();
    const fonts = await ogFonts('Ask once. Many Rees answer — re0.io');
    expect(asked.map((url) => url.searchParams.get('family'))).toEqual(['Nunito:wght@600', 'Nunito:wght@800', 'Nunito:wght@900']);
    expect(fonts?.map(({ name, weight }) => `${name} ${weight}`)).toEqual(['Nunito 600', 'Nunito 800', 'Nunito 900']);
  });

  it('adds Noto Sans SC for Chinese or an arrow, after Nunito', async () => {
    for (const text of ['问一次，多个 Ree 来回答。', 'See every answer on re0 →']) {
      const asked = googleFonts();
      const fonts = await ogFonts(text, [900]);
      expect(fonts?.map(({ name }) => name)).toEqual(['Nunito', 'Noto Sans SC']);
      expect(asked.every((url) => url.searchParams.get('text')!.includes('…'))).toBe(true);
    }
  });

  it('is null when a subset cannot be fetched', async () => {
    googleFonts(true);
    expect(await ogFonts('Ask once.')).toBeNull();
  });
});
