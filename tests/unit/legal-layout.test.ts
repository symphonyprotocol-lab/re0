/**
 * The legal pages' layout may change; what they say may not, unless someone
 * means it to. tests/fixtures/legal-text.json is a copy of the whole text,
 * apart from i18n/pages/legal.ts: both documents in both languages, with
 * the live numbers' placeholders, the dates, the footnote and the
 * invitation rule. The source must equal it, and each page must say it and
 * nothing else, character for character, every section under its anchor.
 *
 * Changing the legal text on purpose means changing that file too, in the
 * same commit, so the change shows there to be read.
 *
 * The text's tests know nothing about the layout: they pass on the one
 * before the redesign as well.
 */
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '@/i18n';
import { messages } from '@/i18n';
import { I18nProvider } from '@/i18n/client';
import { fill } from '@/i18n/format';
import saved from '../fixtures/legal-text.json';

const state = vi.hoisted(() => ({ locale: 'zh' as 'zh' | 'en' }));
/* A value for every placeholder: its own name, so a swapped or missing one shows. */
const VALUES = vi.hoisted(() => new Proxy({} as Record<string, string>, { get: (_target, name) => `<${String(name)}>`, has: () => true, getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true }) }));

vi.mock('next/navigation', () => ({ usePathname: () => '/legal/terms', useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/i18n/server', async () => {
  const { messages: all } = await import('@/i18n');
  return { serverMessages: async () => ({ t: all(state.locale), locale: state.locale }) };
});
vi.mock('@/lib/services/public-copy', () => ({ publicCopyValues: async () => VALUES }));

const terms = await import('@/app/(product)/(site)/legal/terms/page');
const privacy = await import('@/app/(product)/(site)/legal/privacy/page');

type Section = { title: string; body: string };
type Doc = { title: string; lede: string } & Record<string, Section | string>;

/** Each page's sections: the anchor people link to, and the words under it. The order is the page's. */
const DOCS = {
  terms: {
    page: terms,
    path: '/legal/terms',
    eyebrow: 'RE0 / TERMS',
    other: '/legal/privacy',
    sections: [
      ['account', 's1'], ['credits', 's2'], ['plan-pack', 's3'], ['payment', 's4'], ['refunds', 's5'], ['usage', 's6'],
      ['payouts', 's7'], ['content', 's8'], ['public-posts', 'posts'], ['post-answers', 'reeAnswers'], ['acceptable-use', 's9'], ['liability', 's10'],
    ],
  },
  privacy: {
    page: privacy,
    path: '/legal/privacy',
    eyebrow: 'RE0 / PRIVACY',
    other: '/legal/terms',
    sections: [
      ['collect', 's1'], ['public-content', 'public'], ['use', 's2'], ['providers', 's3'], ['identity', 's4'],
      ['tax', 's5'], ['retention', 's6'], ['cookies', 's7'], ['rights', 's8'], ['security', 's9'],
    ],
  },
} as const;

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" };
const decode = (html: string) => html.replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity]!);
/** Every piece of text in some HTML, exactly as written. */
const pieces = (html: string) => [...html.matchAll(/>([^<]+)</g)].map((match) => decode(match[1]!));

async function render(doc: keyof typeof DOCS, locale: Locale): Promise<string> {
  state.locale = locale;
  const page = (await DOCS[doc].page.default()) as ReactElement;
  return renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children: page }));
}

/** What a page says: its name, each section's pieces under its anchor, the links to them, and everything else in the document, in any order. */
function said(html: string) {
  const article = html.match(/<article\b[^>]*>[\s\S]*?<\/article>/)![0];
  const section = /<section\b[^>]*\bid="([^"]+)"[^>]*>[\s\S]*?<\/section>/g;
  return {
    name: [...html.matchAll(/<h1\b[^>]*>[\s\S]*?<\/h1>/g)].map((match) => pieces(match[0])),
    sections: [...article.matchAll(section)].map((match) => [match[1], ...pieces(match[0])]),
    contents: decode(/<nav\b[^>]*aria-label="([^"]+)"/.exec(article)![1]!),
    links: [...article.matchAll(/<a\b[^>]*href="#([^"]+)"[^>]*>[\s\S]*?<\/a>/g)].map((match) => [match[1], ...pieces(match[0])]),
    rest: pieces(article.replace(/<h1\b[\s\S]*?<\/h1>/, '').replace(section, '')).sort(),
  };
}

/** What it should say, from the saved copy alone. */
function shouldSay(doc: keyof typeof DOCS, locale: Locale): ReturnType<typeof said> {
  const { sections, eyebrow } = DOCS[doc];
  const all = saved[locale];
  const legal = all[doc] as unknown as Doc;
  const words = sections.map(([id, key]) => {
    const { title, body } = legal[key] as Section;
    return { id, title, body: doc === 'terms' ? fill(body, VALUES) : body };
  });
  const contents = words.map(({ id, title }, index) => [id, `${index + 1}. ${title}`]);
  return {
    name: [[legal.title]],
    sections: words.map(({ id, title, body }, index) => [id, String(index + 1).padStart(2, '0'), title, ...body.split('\n\n')]),
    contents: all.contents,
    links: contents,
    rest: [eyebrow, legal.lede, all.updated, all.contents, ...contents.map(([, text]) => text!), all.footnote, all[doc === 'terms' ? 'privacy' : 'terms'].title].sort(),
  };
}

afterEach(() => {
  state.locale = 'zh';
});

for (const locale of ['zh', 'en'] as const) {
  it(`has the saved legal text in ${locale}, nothing changed, added or missing`, () => {
    expect(messages(locale).legal).toEqual(saved[locale]);
  });
}

for (const doc of ['terms', 'privacy'] as const) {
  for (const locale of ['zh', 'en'] as const) {
    describe(`/legal/${doc} in ${locale}`, () => {
      const legal = saved[locale][doc] as unknown as Doc;
      const { sections, other, path } = DOCS[doc];

      it('lists every section of the text, once', () => {
        const all = Object.entries(legal).filter(([, value]) => typeof value === 'object').map(([key]) => key);
        expect(sections.map(([, key]) => key).sort()).toEqual(all.sort());
      });

      it('says the saved text and nothing else, every section in order under its anchor', async () => {
        const html = await render(doc, locale);
        expect(said(html)).toEqual(shouldSay(doc, locale));
        expect(html).toMatch(new RegExp(`href="(/${locale})?${other}"`));
      });

      it('would show a change to any one piece of the page, down to its last character', async () => {
        const html = await render(doc, locale);
        const expected = JSON.stringify(shouldSay(doc, locale));
        const start = html.indexOf('<article');
        const end = html.indexOf('</article>');
        const found = [...html.slice(start, end).matchAll(/>([^<]+)</g)];
        expect(found.length).toBeGreaterThan(sections.length * 4);
        for (const match of found) {
          const last = start + match.index + match[0].length - 2;
          /* An added space, and another character in place of the last one. */
          for (const changed of [`${html.slice(0, last + 1)} ${html.slice(last + 1)}`, `${html.slice(0, last)}#${html.slice(last + 1)}`]) expect(JSON.stringify(said(changed)) === expected, match[1]).toBe(false);
        }
      });

      it('gives each of its navigations a name of its own', async () => {
        const names = [...(await render(doc, locale)).matchAll(/<nav\b[^>]*>/g)].map((match) => /aria-label="([^"]+)"/.exec(match[0])?.[1]);
        expect(names.length).toBeGreaterThan(1);
        expect(names).not.toContain(undefined);
        expect(new Set(names).size, names.join()).toBe(names.length);
      });

      it('keeps its title, description, canonical address and languages', async () => {
        state.locale = locale;
        const metadata = await DOCS[doc].page.generateMetadata();
        expect(metadata.title).toBe(legal.title);
        expect(metadata.description).toBe(legal.lede);
        expect(String(metadata.alternates?.canonical)).toContain(path);
        expect(Object.keys(metadata.alternates?.languages ?? {}).length).toBeGreaterThanOrEqual(2);
      });
    });
  }
}
