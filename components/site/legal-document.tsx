import { PublicPage } from '@/components/site/public-page';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { LinkTabs } from '@/components/ui/kit/choices';
import type { Messages } from '@/i18n';
import './legal-document.css';

const PAGES = { terms: '/legal/terms', privacy: '/legal/privacy' } as const;

/**
 * A legal page: its contents beside its numbered sections. Only the layout
 * is decided here. What it says is i18n/pages/legal.ts, word for word
 * (tests/unit/legal-layout.test.ts). Blank lines in a body start new
 * paragraphs; `id` is the anchor people link to.
 */
export function LegalDocument({ t, kind, eyebrow, sections }: { t: Messages; kind: keyof typeof PAGES; eyebrow: string; sections: { id: string; title: string; body: string }[] }) {
  const { title, lede } = t.legal[kind];
  const other = kind === 'terms' ? 'privacy' : 'terms';
  return (
    <PublicPage>
      <LinkTabs toTop label={t.publicPages.legalPages} items={(['terms', 'privacy'] as const).map((key) => ({ href: PAGES[key], label: t.legal[key].title, current: key === kind }))} />
      <article className="law">
        <header className="law-head">
          <p className="pub-eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          <p className="law-lede">{lede}</p>
          <p className="ui-small">{t.legal.updated}</p>
        </header>
        <nav aria-label={t.legal.contents} className="law-contents">
          <p className="ui-small">{t.legal.contents}</p>
          <ol>
            {sections.map((section, index) => (
              <li key={section.id}>
                <a href={`#${section.id}`}>
                  {index + 1}. {section.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>
        <div className="law-text">
          {sections.map((section, index) => (
            <section key={section.id} id={section.id}>
              <h2>
                <span>{String(index + 1).padStart(2, '0')}</span>
                {section.title}
              </h2>
              {section.body.split('\n\n').map((paragraph) => (
                <p key={paragraph.slice(0, 40)}>{paragraph}</p>
              ))}
            </section>
          ))}
          <p className="law-note">{t.legal.footnote}</p>
          <Link href={PAGES[other]} className="ui-link">
            {t.legal[other].title}
            <Icon name="arrow" className="" />
          </Link>
        </div>
      </article>
    </PublicPage>
  );
}
