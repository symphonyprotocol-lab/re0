/** A Ree's picture and the initials it falls back to (components/ui/kit/avatar-picture.tsx). Failures in a browser are checked there. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pictureFailed } from '@/components/ui/kit/avatar-picture';
import { ReeMarkAvatar } from '@/components/ui/kit/parts';

const id = '7d8ca979-a773-49c8-b726-1bdb3383495c';
const avatar = (value: string | null) => renderToStaticMarkup(createElement(ReeMarkAvatar, { ree: { id, name: 'Sample Tides', avatar: value, color: 'sage' } }));

describe('a Ree’s avatar', () => {
  it('is its picture as before, with no initials behind it', () => {
    const html = avatar('https://example.com/a.png');
    expect(html).toMatch(/<img src="https:\/\/example\.com\/a\.png" alt="" loading="lazy" decoding="async"\/><\/span>$/);
    expect(html).not.toContain('ST');
  });

  it('is its initials without one, hidden from screen readers in the same way', () => {
    const hidden = (html: string) => /^<span class="ui-avatar" style="[^"]*" aria-hidden="true">/.test(html);
    expect(avatar(null)).toMatch(/>ST<\/span>$/);
    expect([hidden(avatar(null)), hidden(avatar('https://example.com/a.png'))]).toEqual([true, true]);
  });

  it('has failed only when loading ended with nothing', () => {
    expect(pictureFailed({ complete: true, naturalWidth: 0 })).toBe(true);
    expect(pictureFailed({ complete: true, naturalWidth: 64 })).toBe(false);
    expect(pictureFailed({ complete: false, naturalWidth: 0 })).toBe(false);
  });

  it('keeps how initials are made out of the browser’s part', () => {
    const imports = readFileSync(join(__dirname, '../../components/ui/kit/avatar-picture.tsx'), 'utf8').match(/from '[^']+'/g);
    expect(imports).toEqual(["from 'react'"]);
  });
});
