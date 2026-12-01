/**
 * The legal pages' layout may change; what they say may not. Each page is
 * rendered whole, in both languages, and its text is compared with the
 * words in i18n/pages/legal.ts (with the live numbers filled in): every
 * heading and paragraph, in order, under its own anchor, and nothing else.
 * The test knows nothing about the layout: it passed, unchanged, on the
 * layout before the redesign as well.
 */
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Locale, Messages } from '@/i18n';
import { messages } from '@/i18n';
import { I18nProvider } from '@/i18n/client';
import { fill } from '@/i18n/format';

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
const squash = (value: string) => value.replace(/\s+/g, '');
const text = (html: string) => squash(decode(html.replace(/<[^>]*>/g, '')));

async function render(doc: keyof typeof DOCS, locale: Locale): Promise<string> {
  state.locale = locale;
  const page = (await DOCS[doc].page.default()) as ReactElement;
  return renderToStaticMarkup(createElement(I18nProvider, { locale, t: messages(locale), children: page }));
}

const legalOf = (t: Messages, doc: keyof typeof DOCS) => t.legal[doc] as unknown as Doc;

afterEach(() => {
  state.locale = 'zh';
});

for (const doc of ['terms', 'privacy'] as const) {
  for (const locale of ['zh', 'en'] as const) {
    describe(`/legal/${doc} in ${locale}`, () => {
      const t = messages(locale);
      const legal = legalOf(t, doc);
      const { sections, eyebrow, other, path } = DOCS[doc];
      const words = (key: string): Section => {
        const section = legal[key] as Section;
        return doc === 'terms' ? { title: section.title, body: fill(section.body, VALUES) } : section;
      };

      it('lists every section of the text, once', () => {
        const all = Object.entries(legal).filter(([, value]) => typeof value === 'object').map(([key]) => key);
        expect(sections.map(([, key]) => key).sort()).toEqual(all.sort());
      });

      it('says each section word for word, in order, under its anchor', async () => {
        const html = await render(doc, locale);
        const found = [...html.matchAll(/<section\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/section>/g)];
        expect(found.map((match) => match[1])).toEqual(sections.map(([id]) => id));
        for (const [index, [id, key]] of sections.entries()) {
          const inner = found[index]![2]!;
          const { title, body } = words(key);
          const heading = inner.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/)![1]!;
          expect(text(heading), id).toBe(squash(`${String(index + 1).padStart(2, '0')}${title}`));
          /* Paragraph by paragraph, every character: spaces and line breaks inside one count too. */
          const paragraphs = [...inner.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)].map((match) => decode(match[1]!));
          expect(paragraphs, id).toEqual(body.split('\n\n'));
          expect(text(inner), id).toBe(text(heading) + squash(body));
        }
      });

      it('says nothing else but its name, its date, its contents, the footnote and the other page’s link', async () => {
        const html = await render(doc, locale);
        const article = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/)![1]!;
        const contents = article.match(/<nav\b[^>]*aria-label="([^"]+)"[^>]*>([\s\S]*?)<\/nav>/)!;
        expect(decode(contents[1]!)).toBe(t.legal.contents);
        const links = [...html.matchAll(/<a\b[^>]*href="#([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((match) => [match[1], text(match[2]!)]);
        expect(links).toEqual(sections.map(([id, key], index) => [id, squash(`${index + 1}.${words(key).title}`)]));
        expect(article).toMatch(new RegExp(`href="(/${locale})?${other}"`));

        /* What is left of the page's document once everything it should say is taken out. */
        const heading = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)!;
        expect(heading.map(text)).toEqual([squash(legal.title)]);
        let rest = text(article.replace(/<h1\b[\s\S]*?<\/h1>/, '').replace(/<section\b[\s\S]*?<\/section>/g, ''));
        const otherDoc = doc === 'terms' ? 'privacy' : 'terms';
        for (const part of [eyebrow, legal.lede, t.legal.updated, ...sections.map(([, key], index) => `${index + 1}.${words(key).title}`), t.legal.contents, legalOf(t, otherDoc).title, t.legal.footnote]) {
          expect(rest, part).toContain(squash(part));
          rest = rest.replace(squash(part), '');
        }
        expect(rest).toBe('');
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
