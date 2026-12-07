/**
 * The kit's AudioPlayer (components/ui/kit/audio-player.tsx), the mock-up's
 * `.player`: its own play button, bar and time over one hidden `<audio>`,
 * which keeps what the page gives it (source, preload) so a transcript can
 * still seek it. And a document's page count, which the knowledge preview
 * reads from its record (lib/domain/knowledge.ts).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages, type Locale } from '@/i18n';
import { activity, documentPages } from '@/lib/domain/knowledge';

const { AudioPlayer, clock } = await import('@/components/ui/kit/audio-player');

const player = (locale: Locale) =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children: createElement(AudioPlayer, { label: 'Lecture', src: '/file/a.m4a', preload: 'metadata' }) }));

describe('the audio player', () => {
  it('draws its own controls over one hidden audio element', () => {
    const html = player('zh');
    expect(html).toContain('role="group" aria-label="Lecture"');
    expect(html.match(/<audio/g)).toHaveLength(1);
    expect(html).not.toContain('controls');
    expect(html).toMatch(/<audio[^>]*src="\/file\/a\.m4a"/);
    expect(html).toMatch(/<audio[^>]*preload="metadata"/);
    expect(html).toContain('aria-label="播放"');
    expect(html).toMatch(/<input[^>]*type="range"[^>]*aria-label="播放位置"/);
    /* Nothing to seek until the recording says how long it is. */
    expect(html).toMatch(/<input[^>]*disabled/);
    expect(html).toContain('0:00 / 0:00');
  });

  it('speaks English too', () => {
    const html = player('en');
    expect(html).toContain('aria-label="Play"');
    expect(html).toContain('aria-label="Position"');
  });

  it('tells the time as the mock-up does', () => {
    expect(clock(381)).toBe('6:21');
    expect(clock(1122.9)).toBe('18:42');
    expect(clock(3729)).toBe('1:02:09');
    expect(clock(Number.NaN)).toBe('0:00');
    expect(clock(-4)).toBe('0:00');
  });
});

describe('a document’s page count', () => {
  it('is the last reading that counted pages', () => {
    expect(documentPages([])).toBeNull();
    expect(documentPages([activity('added'), activity('parsed', { chars: 900 })])).toBeNull();
    expect(documentPages([activity('parsed', { chars: 900, pages: 12 }), activity('chunked', { chunks: 4 })])).toBe(12);
    expect(documentPages([activity('parsed', { chars: 900, pages: 12 }), activity('parsed', { chars: 1200, pages: 18 }), activity('ready')])).toBe(18);
    /* A later reading without pages does not hide the count an earlier one found. */
    expect(documentPages([activity('parsed', { chars: 900, pages: 18 }), activity('parsed', { chars: 950 })])).toBe(18);
    expect(documentPages([activity('parsed', { chars: 900, pages: 0 })])).toBeNull();
  });
});
