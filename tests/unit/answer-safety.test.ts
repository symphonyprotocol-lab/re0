/**
 * What a model or a person writes is only ever text. The new answers and
 * posts allow exactly what the old renderer did: no markup, and no links at
 * all in an answer; in a post, only its own channels.
 */
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AnswerSources, AnswerText } from '@/components/content/answer-text';
import { Markdown } from '@/components/posts/markdown';
import { HashtagText as OldHashtagText } from '@/components/posts/hashtags';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import { channelHref } from '@/lib/domain/hashtags';

vi.mock('next/navigation', () => ({ usePathname: () => '/zh', useRouter: () => ({ prefetch: () => {} }), useSearchParams: () => new URLSearchParams() }));
const { HashtagText } = await import('@/components/content/post-parts');

const html = (children: ReactNode) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'zh', t: messages('zh'), children }));
const tags = (out: string) => new Set([...out.matchAll(/<([a-z0-9]+)/g)].map((match) => match[1]!));
const text = (out: string) => out.replace(/<[^>]*>/g, '');

const HOSTILE = [
  '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<a href="javascript:alert(1)">x</a>', '<svg/onload=alert(1)>', '<iframe srcdoc="<script>1</script>"></iframe>', '<style>*{display:none}</style>', '<!-- x --><b>y</b>',
  '[x](javascript:alert(1))', '[x](data:text/html,<script>1</script>)', '[x](//evil.example)', '[x](https://evil.example)', '![x](https://evil.example/p.png)', '<https://evil.example>', '<javascript:alert(1)>', 'https://evil.example/?q=1', '[x]: javascript:alert(1)',
  '**<img src=x onerror=1>**', '*<b>*', '`<script>1</script>`', '```html\n<script>1</script>\n```', '# <img src=x onerror=1>', '- <a href="javascript:1">x</a>', '&lt;script&gt;alert(1)&lt;/script&gt;', '"><script>1</script>', "' onmouseover='1", '‮\u0000x', '[1](javascript:alert(1))', '**[1](javascript:alert(1))**',
];
/** Only the new renderer has tables. */
const TABLES = ['| <img src=x onerror=1> |\n| --- |\n| [x](javascript:alert(1)) <script>1</script> |'];

describe('an answer’s text', () => {
  const now = (source: string) => html(createElement(AnswerText, { text: source, citations: [] }));
  const before = (source: string) => html(createElement(Markdown, { text: source, citation: (index, key) => createElement('sup', { key }, `[${index}]`) }));

  it.each(HOSTILE)('is text in both renderers, and the same text: %j', (source) => {
    for (const out of [now(source), before(source)]) {
      for (const tag of ['script', 'img', 'a', 'svg', 'iframe', 'style', 'b', 'object', 'form']) expect(tags(out), tag).not.toContain(tag);
      expect(out).not.toMatch(/<[^>]*\s(on\w+|href|src|srcdoc)=/i);
    }
    expect(text(now(source))).toBe(text(before(source)));
  });

  it.each(TABLES)('is text in a table too: %j', (source) => {
    const out = now(source);
    expect(tags(out)).toEqual(new Set(['div', 'table', 'thead', 'tr', 'th', 'tbody', 'td']));
    expect(out).not.toMatch(/<[^>]*\s(on\w+|href|src)=/i);
    expect(text(out)).toContain('[x](javascript:alert(1)) &lt;script&gt;');
  });

  it('only ever uses its own tags, whatever it says', () => {
    const allowed = new Set(['div', 'p', 'span', 'br', 'strong', 'em', 'code', 'pre', 'h3', 'h4', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td']);
    for (const source of [...HOSTILE, ...TABLES, [...HOSTILE, ...TABLES].join('\n\n')]) for (const tag of tags(now(source))) expect(allowed, `${tag} in ${source}`).toContain(tag);
  });

  it('keeps hostile source titles as text, and leaves the place to the source panel', () => {
    const out = html(createElement(AnswerSources, { onSource: () => {}, citations: [{ index: 1, knowledgeId: 'k', title: '<img src=x onerror=1>', kind: 'page', locator: { url: 'javascript:alert(1)', heading: '<b>x</b>' }, excerpt: '' }] }));
    expect(tags(out)).not.toContain('img');
    expect(tags(out)).not.toContain('a');
    expect(text(out)).toContain('&lt;img src=x onerror=1&gt;');
    expect(out).not.toContain('javascript:');
  });

  it('copes with very long and broken text', () => {
    const started = performance.now();
    for (const source of ['*'.repeat(20_000), '`'.repeat(20_000), '['.repeat(20_000), '|'.repeat(20_000), '| a '.repeat(5_000) + '|\n' + '| - '.repeat(5_000) + '|', '- '.repeat(10_000), '\n'.repeat(20_000), 'x'.repeat(100_000), '```\n'.repeat(5_000), '**a'.repeat(7_000)]) now(source);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe('a post’s text', () => {
  const channels = ['leave', '年假'];
  it.each([...HOSTILE, '#leave <img src=x onerror=1> #年假', '#leave"onmouseover="1', 'https://evil.example/#leave', '#unlisted'])('links only its own channels, as before: %j', (source) => {
    const out = html(createElement(HashtagText, { text: source, channels }));
    const old = html(createElement(OldHashtagText, { text: source, channels }));
    const hrefs = (value: string) => [...value.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);
    const allowed = channels.map((name) => `/zh${channelHref(name)}`);
    for (const href of hrefs(out)) expect(allowed).toContain(href);
    expect(hrefs(out)).toEqual(hrefs(old));
    expect(text(out)).toBe(text(old));
    for (const tag of tags(out)) expect(['a', 'span']).toContain(tag);
  });
});
