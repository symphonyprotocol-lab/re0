import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JsonLd } from '@/components/site/json-ld';
import { messages } from '@/i18n';
import { reeCardVersion } from '@/lib/og/text';
import { oneLine, postContentLocale, postUrl, publicPage, reeContentLocale, reeImage, reeJsonLd, reePage, reeTitle, reeTitleLocale, TITLE_WIDTH, titleWidth } from '@/lib/seo';
import type { PublicRee } from '@/lib/services/public-rees';

beforeEach(() => vi.stubEnv('APP_BASE_URL', 'https://re0.io/'));
afterEach(() => vi.unstubAllEnvs());

describe('publicPage', () => {
  it('canonicalises on the page in its language, with hreflang alternates and the site image', () => {
    const meta = publicPage({ path: '/pricing', title: 'Pricing', description: 'd', locale: 'en' });
    expect(meta.alternates?.canonical).toBe('https://re0.io/en/pricing');
    /* x-default is the English page, never the plain path that redirects (GSC 2026-11, 问题 4). */
    expect(meta.alternates?.languages).toEqual({ zh: 'https://re0.io/zh/pricing', en: 'https://re0.io/en/pricing', 'x-default': 'https://re0.io/en/pricing' });
    expect(meta.openGraph).toMatchObject({ url: 'https://re0.io/en/pricing', locale: 'en_US', alternateLocale: ['zh_CN'], images: [{ url: '/og/site/en', alt: 'RE0 — Ask once. Many Rees answer.' }] });
    expect(publicPage({ path: '/pricing', title: 'Pricing', description: 'd', locale: 'zh' }).twitter).toMatchObject({ card: 'summary_large_image', images: [{ url: '/og/site/zh' }] });
    expect(publicPage({ path: '/', title: 'RE0', description: 'd', locale: 'zh' }).alternates?.canonical).toBe('https://re0.io/zh');
  });

  it('canonicalises a one-language page on that language from both URLs, with no other language listed', () => {
    for (const locale of ['zh', 'en'] as const) {
      const meta = publicPage({ path: '/r/x', title: 'X', description: 'd', locale, contentLocale: 'en' });
      expect(meta.alternates).toEqual({ canonical: 'https://re0.io/en/r/x' });
      expect(meta.openGraph).toMatchObject({ url: 'https://re0.io/en/r/x', locale: 'en_US', alternateLocale: [] });
    }
  });

  it('names a page\'s own image once, for Open Graph and Twitter alike', () => {
    const image = { url: '/og/r/x?v=1', width: 1200, height: 630, alt: 'X' };
    const meta = publicPage({ path: '/r/x', title: 'X', description: 'd', locale: 'zh', image });
    expect(meta.openGraph).toMatchObject({ images: [image] });
    expect(meta.twitter).toMatchObject({ images: [image] });
  });
});

describe('a public Ree', () => {
  const card = { description: 'About it', color: 'default', avatarBlob: null, queryFee: 0, sources: 3, answers: 7 };
  const official = { ...card, slug: 'tokio', name: 'Tokio Docs', role: 'official' } as const;
  const someone = { ...card, slug: 'notes', name: '读书笔记', role: 'normal' } as const;
  const en = messages('en').site.seo.reeTitle;
  const zh = messages('zh').site.seo.reeTitle;
  const whole = (title: string) => `${title} · RE0`;

  it('is English when official (no content-language field yet), in both languages otherwise', () => {
    expect(reeContentLocale(official)).toBe('en');
    expect(reeContentLocale({ role: 'verified' })).toBeNull();
    expect(reeContentLocale(someone)).toBeNull();
  });

  it('is titled with its name and what a visitor gets there, in the Ree\'s language', () => {
    expect(reeTitle('Tokio Docs', en)).toBe('Tokio Docs — Cited answers from this source');
    expect(reeTitle('读书笔记', zh)).toBe('读书笔记 — 据此资料作答，附出处');
    /* An official Ree is English at both URLs; anyone else's follows the page. */
    expect(reeTitleLocale(official, 'zh')).toBe('en');
    expect(reeTitleLocale(someone, 'zh')).toBe('zh');
    expect(reeTitleLocale(someone, 'en')).toBe('en');
  });

  it('keeps the whole title within the width a search result shows: short wording, then the name alone, then the name cut', () => {
    const fits = 'Rust Async Book';
    const longer = 'Radiation Oncology Wikibook Assistant';
    const long = 'The Complete Handbook of Radiation Oncology Practice';
    const tooLong = 'The Complete and Unabridged Handbook of Radiation Oncology Practice and Physics';
    expect(reeTitle(fits, en)).toBe(`${fits} — ${en.full}`);
    expect(reeTitle(longer, en)).toBe(`${longer} — ${en.short}`);
    expect(reeTitle(long, en)).toBe(long);
    expect(reeTitle(tooLong, en)).toBe('The Complete and Unabridged Handbook of Radiation Onc…');
    /* A Chinese character takes the room of two letters. */
    expect(titleWidth('读书笔记 — a')).toBe(12);
    expect(reeTitle('中华人民共和国民法典全文及司法解释', zh)).toBe(`中华人民共和国民法典全文及司法解释 — ${zh.short}`);
    expect(reeTitle('中华人民共和国民法典全文及最高人民法院司法解释汇编', zh)).toBe('中华人民共和国民法典全文及最高人民法院司法解释汇编');
    expect(reeTitle('中华人民共和国民法典全文及最高人民法院全部司法解释与指导案例汇编', zh)).toBe('中华人民共和国民法典全文及最高人民法院全部司法解释与…');
    for (const words of [en, zh]) {
      for (const name of [fits, longer, long, tooLong, '读书笔记', '中华人民共和国民法典全文及最高人民法院全部司法解释与指导案例汇编', '  spaced \n name ']) {
        expect(titleWidth(whole(reeTitle(name, words))), name).toBeLessThanOrEqual(TITLE_WIDTH);
      }
    }
    expect(reeTitle('  spaced \n name ', en)).toBe(`spaced name — ${en.full}`);
  });

  it('names one image, the Ree\'s card at its current version, whatever the page or language', () => {
    const image = reeImage(official);
    expect(image).toEqual({ url: `/og/r/tokio?v=${reeCardVersion(official)}`, width: 1200, height: 630, alt: 'Tokio Docs' });
    for (const locale of ['zh', 'en'] as const) {
      const meta = reePage(official, locale, 'd', en);
      expect(meta.openGraph).toMatchObject({ images: [image] });
      expect(meta.twitter).toMatchObject({ images: [image] });
    }
    /* What the card draws changes the address; what it does not draw leaves it alone. */
    for (const change of [{ name: 'Tokio' }, { description: 'About Tokio' }, { color: 'coral' }, { avatarBlob: 'avatars/a.png' }, { queryFee: 5 }, { sources: 4 }]) {
      expect(reeCardVersion({ ...official, ...change }), JSON.stringify(change)).not.toBe(reeCardVersion(official));
    }
    /* A new answer is drawn on the card but does not move it: the count is not part of the version. */
    const answeredAgain = { ...official, answers: official.answers + 1 };
    expect(reeCardVersion(answeredAgain)).toBe(reeCardVersion(official));
    expect(reeImage(answeredAgain)).toEqual(image);
    expect(reeCardVersion({ ...official, description: `${'a'.repeat(240)}b` })).toBe(reeCardVersion({ ...official, description: `${'a'.repeat(240)}c` }));
  });

  it('is canonical on /en for an official Ree, from /zh too; anyone else\'s keeps both languages', () => {
    const page = reePage(official, 'zh', 'About Tokio', en);
    expect(page.alternates).toEqual({ canonical: 'https://re0.io/en/r/tokio' });
    expect(page).toMatchObject({ title: 'Tokio Docs — Cited answers from this source', description: 'About Tokio' });
    /* og:title and twitter:title mirror the title, without the site's name. */
    expect(page.openGraph).toMatchObject({ title: 'Tokio Docs — Cited answers from this source' });
    expect(page.twitter).toMatchObject({ title: 'Tokio Docs — Cited answers from this source' });
    const theirs = reePage(someone, 'zh', 'd', zh);
    expect(theirs.alternates).toEqual({
      canonical: 'https://re0.io/zh/r/notes',
      languages: { zh: 'https://re0.io/zh/r/notes', en: 'https://re0.io/en/r/notes', 'x-default': 'https://re0.io/en/r/notes' },
    });
  });
});

describe('a public post', () => {
  it('is in the language recorded for it only when its question is written in that language', () => {
    expect(postContentLocale({ lang: 'en', question: 'What was the Fleet Prison, according to Arthur Griffiths?' })).toBe('en');
    expect(postContentLocale({ lang: 'zh', question: '租房合同还没到期，押金怎么算？' })).toBe('zh');
    /* A name in Latin letters does not make a Chinese question unknown. */
    expect(postContentLocale({ lang: 'zh', question: 'Paddle 的退款规则是什么？' })).toBe('zh');
    /* Asked in the other language than the site was read in, in a third one, or in no letters at all. */
    expect(postContentLocale({ lang: 'en', question: '押金怎么算？' })).toBeNull();
    expect(postContentLocale({ lang: 'zh', question: 'What was the Fleet Prison?' })).toBeNull();
    expect(postContentLocale({ lang: 'en', question: '東京の天気はどうですか' })).toBeNull();
    expect(postContentLocale({ lang: 'en', question: '1 + 1 = ?' })).toBeNull();
  });

  it('has its canonical page in that language, else in the reader\'s', () => {
    expect(postUrl({ id: 'p1', lang: 'en', question: 'What is it?' }, 'zh')).toBe('https://re0.io/en/p/p1');
    expect(postUrl({ id: 'p1', lang: 'zh', question: '这是什么？' }, 'en')).toBe('https://re0.io/zh/p/p1');
    expect(postUrl({ id: 'p1', lang: 'zh', question: 'What is it?' }, 'zh')).toBe('https://re0.io/zh/p/p1');
  });
});

describe('oneLine', () => {
  it('collapses whitespace and cuts by code points, never splitting an emoji', () => {
    expect(oneLine('  a\n\n b\tc ', 10)).toBe('a b c');
    const cut = oneLine(`${'x'.repeat(198)}😀😀😀`, 200);
    expect(cut).toBe(`${'x'.repeat(198)}😀…`);
    expect(Array.from(cut)).toHaveLength(200);
    expect(cut).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    expect(oneLine('😀'.repeat(200), 200)).toBe('😀'.repeat(200));
  });
});

describe('JSON-LD', () => {
  it('cannot be closed early by a name holding </script>', () => {
    const html = renderToStaticMarkup(JsonLd({ data: { name: '</script><script>alert(1)</script>' } }));
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(JSON.parse(html.replace(/^<script[^>]*>|<\/script>$/g, '')).name).toBe('</script><script>alert(1)</script>');
  });

  it('describes a Ree with its breadcrumb and owner, nothing invented', () => {
    const ree = { slug: 'dw200', name: 'DW200', role: 'official', ownerName: 'RE0', ownerWebsite: '', tags: [], updatedAt: new Date('2026-11-01T00:00:00Z') } as unknown as PublicRee;
    const graph = reeJsonLd(ree, 'zh', { home: 'Home', explore: 'Explore', category: 'Expertise', description: 'About DW200' })['@graph'] as Record<string, unknown>[];
    expect(graph.map((node) => node['@type'])).toEqual(['WebPage', 'BreadcrumbList', 'CreativeWork']);
    /* An official Ree is English: its /zh page describes the canonical /en page. */
    expect(graph[0]).toMatchObject({ '@id': 'https://re0.io/en/r/dw200', inLanguage: 'en' });
    expect((graph[1]!.itemListElement as { item: string }[]).map((item) => item.item)).toEqual(['https://re0.io/zh', 'https://re0.io/zh/explore', 'https://re0.io/en/r/dw200']);
    const theirs = reeJsonLd({ ...ree, role: 'normal' } as PublicRee, 'zh', { home: 'Home', explore: 'Explore', category: 'Expertise', description: 'About DW200' })['@graph'] as Record<string, unknown>[];
    expect(theirs[0]).toMatchObject({ '@id': 'https://re0.io/zh/r/dw200', inLanguage: 'zh-CN' });
    expect(graph[2]).toMatchObject({ author: { '@type': 'Organization', name: 'RE0' }, keywords: undefined });
    expect(JSON.stringify(graph)).not.toMatch(/aggregateRating|opengraph-image/);
  });
});
