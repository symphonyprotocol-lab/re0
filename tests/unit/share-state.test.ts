import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { qrFor, shareFailed, shareLink, SHARE_STATES, shareStateOf } from '@/components/content/share-state';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';

vi.mock('next/navigation', () => ({ usePathname: () => '/zh', useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
const { ShareButton } = await import('@/components/content/share-button');

const on = '2026-12-01T00:00:00Z';

describe('whether a Ree can be shared', () => {
  /* [public, published, taken down, deleted] */
  it.each([
    [1, 1, 0, 0, 'public'], [1, 0, 0, 0, 'unpublished'], [0, 1, 0, 0, 'private'], [0, 0, 0, 0, 'private'],
    [1, 1, 1, 0, 'moderated'], [1, 0, 1, 0, 'moderated'], [0, 1, 1, 0, 'moderated'], [0, 0, 1, 0, 'moderated'],
    [1, 1, 0, 1, 'deleted'], [1, 0, 0, 1, 'deleted'], [0, 1, 0, 1, 'deleted'], [0, 0, 0, 1, 'deleted'],
    [1, 1, 1, 1, 'deleted'], [1, 0, 1, 1, 'deleted'], [0, 1, 1, 1, 'deleted'], [0, 0, 1, 1, 'deleted'],
  ])('public %i, published %i, taken down %i, deleted %i: %s', (isPublic, isPublished, moderated, deleted, expected) => {
    const ree = { isPublic: Boolean(isPublic), isPublished: Boolean(isPublished), moderatedAt: moderated ? on : null, deletedAt: deleted ? on : null };
    expect(shareStateOf(ree)).toBe(expected);
    /* A date from the server or the same one sent to the browser. */
    expect(shareStateOf({ ...ree, moderatedAt: moderated ? new Date(on) : null, deletedAt: deleted ? new Date(on) : null })).toBe(expected);
  });

  it('works without `deletedAt` where deleted Rees are never shown', () => {
    expect(shareStateOf({ isPublic: true, isPublished: true, moderatedAt: null })).toBe('public');
    expect(shareStateOf({ isPublic: true, isPublished: true, moderatedAt: on })).toBe('moderated');
  });
});

describe('what there is to share', () => {
  it('is the share page’s address and nothing more, and only for a public Ree', () => {
    expect(SHARE_STATES.map((state) => shareLink('https://re0.test', 'tax', state))).toEqual(['https://re0.test/s/tax', null, null, null, null]);
  });

  it('never shows another link’s code, as the Ree and its state change', () => {
    const a = shareLink('https://re0.test', 'a', 'public');
    const b = shareLink('https://re0.test', 'b', 'public');
    expect(qrFor(a, null)).toEqual({ state: 'loading' });
    const drawn = { link: a!, image: 'data:a' };
    expect(qrFor(a, drawn)).toEqual({ state: 'ready', image: 'data:a' });
    expect(qrFor(b, drawn)).toEqual({ state: 'loading' });
    expect(qrFor(shareLink('https://re0.test', 'a', 'private'), drawn)).toEqual({ state: 'none' });
    expect(qrFor(a, drawn)).toEqual({ state: 'ready', image: 'data:a' });
    expect(qrFor(b, { link: b!, image: null })).toEqual({ state: 'failed' });
  });

  it('did not fail when the system’s window was only closed', () => {
    expect(shareFailed(new DOMException('closed', 'AbortError'))).toBe(false);
    expect(shareFailed(new DOMException('no', 'NotAllowedError'))).toBe(true);
    expect(shareFailed('?')).toBe(true);
  });
});

describe('the share button', () => {
  const show = (props: Partial<Parameters<typeof ShareButton>[0]>) =>
    renderToStaticMarkup(createElement(I18nProvider, { locale: 'zh', t: messages('zh'), children: createElement(ShareButton, { ree: { name: '个税顾问', slug: 'tax' }, state: 'public', ...props }) }));

  it('is a named icon, or a small white button with its words', () => {
    expect(show({})).toMatch(/<button type="button" class="ui-icon-btn is-flat" aria-label="分享"/);
    expect(show({ look: 'button', label: '分享 Ree' })).toMatch(/<button type="button" class="ui-btn is-white is-sm">.*分享 Ree<\/button>/);
  });

  it('has no link in the page before it is opened', () => {
    for (const state of SHARE_STATES) expect(show({ state, settingsHref: '/rees/1/settings' })).not.toMatch(/\/s\/tax|\/rees\/1/);
  });
});
