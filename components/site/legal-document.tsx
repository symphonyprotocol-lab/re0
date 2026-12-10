import { PublicPage } from '@/components/site/public-page';
import { LinkTabs } from '@/components/ui/kit/choices';
import type { Messages } from '@/i18n';
import './legal-document.css';

const PAGES = { terms: '/legal/terms', privacy: '/legal/privacy', source: '/legal/source', bounty: '/legal/bounties' } as const;
type LegalPage = keyof typeof PAGES;

/** 服务条款 / 隐私政策 / 来源策略 / 悬赏条款, as addresses. */
export function LegalTabs({ t, current }: { t: Messages; current: LegalPage }) {
  return (
    <div className="law-tabs">
      <LinkTabs toTop label={t.publicPages.legalPages} items={(Object.keys(PAGES) as LegalPage[]).map((key) => ({ href: PAGES[key], label: t.publicPages.legalTabs[key], current: key === current }))} />
    </div>
  );
}

/**
 * A legal page: its contents beside its numbered sections. Only the layout
 * is decided here, the mock-up's: contents beside one card. What it says is i18n/pages/legal.ts, word for word
 * (tests/unit/legal-layout.test.ts). Blank lines in a body start new
 * paragraphs; `id` is the anchor people link to.
 */
export function LegalDocument({ t, kind, sections }: { t: Messages; kind: 'terms' | 'privacy'; sections: { id: string; title: string; body: string }[] }) {
  const { title, lede } = t.legal[kind];
  return (
    <PublicPage>
      <LegalTabs t={t} current={kind} />
      <article className="law">
        <nav aria-label={t.legal.contents} className="law-contents">
          <p>{t.legal.contents}</p>
          <ol>
            {sections.map((section) => (
              <li key={section.id}>
                <a href={`#${section.id}`}>{section.title}</a>
              </li>
            ))}
          </ol>
        </nav>
        <div className="law-card">
          <p className="pub-eyebrow">{t.publicPages.legalEyebrow[kind]}</p>
          <h1>{title}</h1>
          <p className="law-lede">{lede}</p>
          <p className="pub-fine">{t.legal[kind].updated}</p>
          {sections.map((section, index) => (
            <section key={section.id} id={section.id} tabIndex={-1}>
              <h2>{`${index + 1}. ${section.title}`}</h2>
              {section.body.split('\n\n').map((paragraph) => (
                <p key={paragraph.slice(0, 40)}>{paragraph}</p>
              ))}
            </section>
          ))}
          <p className="pub-fine">{t.legal.footnote}</p>
        </div>
      </article>
    </PublicPage>
  );
}
