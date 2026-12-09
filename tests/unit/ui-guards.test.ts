/**
 * Small rules behind forms and confirms: when a dialog may close, when 兑换
 * waits, what a refused image becomes, what an empty comment says, and how a
 * primary confirm looks.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { messages } from '@/i18n';
import { I18nProvider } from '@/i18n/client';
import { formMayClose } from '@/components/admin/redeem-codes';
import { redeemLockedUntil } from '@/components/billing/redeem-card';
import { ConfirmPrompt } from '@/components/content/bits';
import { expiredImages, type Attachment } from '@/components/posts/post-images';
import { draftIssue } from '@/components/ree-page/comments';

describe('the new redeem batch form', () => {
  it('closes by itself only when it is not sending and has made no codes yet', () => {
    expect(formMayClose(false, null)).toBe(true);
    expect(formMayClose(true, null)).toBe(false);
    /* The codes show next, once: the form's own close must not take them away. */
    expect(formMayClose(false, { codes: ['AAAA-BBBB'] })).toBe(false);
  });
});

describe('兑换 after too many tries', () => {
  const now = Date.parse('2026-12-08T00:00:00.000Z');
  it('waits out the server’s retryAfter, whatever code is typed next', () => {
    expect(redeemLockedUntil({ error: 'too_many_attempts', retryAfter: 120 }, now)).toBe(now + 120_000);
    expect(redeemLockedUntil({ error: 'too_many_attempts' }, now)).toBe(now + 60_000);
    expect(redeemLockedUntil({ error: 'too_many_attempts', retryAfter: 0 }, now)).toBe(now + 1_000);
  });
  it('does not wait after any other refusal', () => {
    for (const error of ['invalid_code', 'used', 'expired', undefined]) expect(redeemLockedUntil({ error }, now)).toBeNull();
  });
});

describe('images the server no longer takes (invalid_images)', () => {
  it('turns every uploaded image into a failed one that sends nothing, and leaves the rest', () => {
    const items: Attachment[] = [
      { key: 'a', preview: 'blob:a', state: 'done', pathname: 'posts/a.png' },
      { key: 'b', preview: 'blob:b', state: 'uploading', pathname: null },
      { key: 'c', preview: 'blob:c', state: 'failed', pathname: null },
    ];
    expect(expiredImages(items)).toEqual([
      { key: 'a', preview: 'blob:a', state: 'failed', pathname: null },
      { key: 'b', preview: 'blob:b', state: 'uploading', pathname: null },
      { key: 'c', preview: 'blob:c', state: 'failed', pathname: null },
    ]);
  });
});

describe('a comment sent empty', () => {
  it('is the invalid note, and a real one is none', () => {
    for (const empty of ['', '   ', '\n\t']) expect(draftIssue(empty)).toBe('invalid');
    expect(draftIssue('Helpful, thanks.')).toBeNull();
  });
});

describe('a confirm once pressed', () => {
  const render = (primary: boolean) =>
    renderToStaticMarkup(
      createElement(I18nProvider, { locale: 'zh', t: messages('zh'), children: createElement(ConfirmPrompt, { question: '隐藏这个回答？', confirmLabel: '确认隐藏', primary, onConfirm: () => {}, onCancel: () => {} }) }),
    );
  it('asks its question beside a danger confirm by default', () => {
    const html = render(false);
    expect(html).toContain('<span>隐藏这个回答？</span>');
    expect(html).toContain('is-danger');
    expect(html).not.toContain('is-primary');
  });
  it('with primary, is a small primary confirm and no question text (v48 ree-own-hide)', () => {
    const html = render(true);
    expect(html).not.toContain('<span>隐藏这个回答？</span>');
    expect(html).toContain('aria-label="隐藏这个回答？"');
    expect(html).toMatch(/class="ui-btn is-primary is-sm"[^>]*>确认隐藏</);
    expect(html).toContain('取消');
  });
});
