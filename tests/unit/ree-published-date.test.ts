/**
 * The publish date beside 已发布 on a Ree's settings page (mock-up v47
 * rs-pubrow): 「11 月 30 日发布」/ "published 30 Nov", the day in UTC+8,
 * with the year once it is not this year; nothing for a Ree with no date.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import { PublishedDate } from '@/components/ree-form/published-date';

const now = Date.parse('2026-12-08T04:00:00Z');
const render = (locale: 'zh' | 'en', at: Date | string | null) => renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children: createElement(PublishedDate, { at, now }) }));

describe('the publish date in Ree settings', () => {
  it('says the day it was published, in Chinese and English', () => {
    const at = new Date('2026-11-30T03:00:00Z');
    expect(render('zh', at)).toBe('<span class="rform-fine">11 月 30 日发布</span>');
    expect(render('en', at)).toBe('<span class="rform-fine">published 30 Nov</span>');
  });

  it('takes the day in UTC+8, and a date as the page receives it', () => {
    expect(render('zh', '2026-11-29T17:30:00.000Z')).toContain('11 月 30 日发布');
    expect(render('en', '2026-11-29T17:30:00.000Z')).toContain('published 30 Nov');
  });

  it('says the year for one published before this year', () => {
    const at = new Date('2025-06-03T03:00:00Z');
    expect(render('zh', at)).toContain('2025 年 6 月 3 日发布');
    expect(render('en', at)).toContain('published 3 Jun 2025');
  });

  it('shows nothing without a date', () => {
    expect(render('zh', null)).toBe('');
    expect(render('en', null)).toBe('');
  });
});
