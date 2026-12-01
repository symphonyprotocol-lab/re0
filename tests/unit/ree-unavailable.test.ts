/** When files or lists cannot be read: a cover falls back, and a list that failed is not an empty one. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { loaded, verifiedDomains } from '@/components/knowledge/loaded';
import { CoverImage, imageFailed } from '@/components/ree-form/cover-image';

describe('a cover', () => {
  it('has failed only once loading has ended without a picture', () => {
    expect(imageFailed({ complete: true, naturalWidth: 0 })).toBe(true);
    expect(imageFailed({ complete: true, naturalWidth: 1280 })).toBe(false);
    /* Not started (lazy), or still loading. */
    expect(imageFailed({ complete: false, naturalWidth: 0 })).toBe(false);
  });

  it('is its picture, or the default cover when it has none', () => {
    const cover = (src: string | null) => renderToStaticMarkup(createElement(CoverImage, { src, lazy: true, children: 'default' }));
    expect(cover('/media/a.webp')).toContain('src="/media/a.webp"');
    expect(cover('/media/a.webp')).not.toContain('default');
    expect(cover(null)).toBe('default');
  });
});

describe('a list that could not be read', () => {
  it('is not an empty one', () => {
    expect(loaded({ ok: true, data: { items: [] } })).toEqual([]);
    expect(loaded({ ok: true, data: { items: [1] } })).toEqual([1]);
    expect(loaded({ ok: false, data: {} })).toBe('failed');
    /* An answer without a list says nothing about it. */
    expect(loaded({ ok: true, data: {} })).toBe('failed');
  });

  it('never says there are no verified domains', () => {
    expect(verifiedDomains('failed')).toBe('failed');
    expect(verifiedDomains([{ domain: 'a.test', status: 'verified' }, { domain: 'b.test', status: 'pending' }])).toEqual(['a.test']);
  });
});
