import type { Metadata } from 'next';
import { serverMessages } from '@/i18n/server';
import { publicPage } from '@/lib/seo';
import { publicSourcePolicy } from '@/lib/services/source-policy';
import { LegalTabs } from '@/components/site/legal-document';
import { PublicPage } from '@/components/site/public-page';
import { PolicyPill, SourceGroup, SourceList, SourceRow, type PolicyTone } from '@/components/ui/kit/source-list';
import type { SourceRule } from '@/lib/domain/source-policy';

const TONES: Record<SourceRule, PolicyTone> = { deny: 'deny', attribution: 'attr', allow: 'ok' };

export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await serverMessages();
  return publicPage({ path: '/legal/source', title: t.legalSource.title, description: t.legalSource.lede, locale });
}

/**
 * `/legal/source` (来源策略, docs/design/agent-first.md §7.1, U19): the
 * legal pages' third tab, one card as in mock-up v48's `source` state. The
 * table is read live from `source_policy`, so what it lists is what the
 * publish check applies.
 */
export default async function SourcePolicyPage() {
  const [{ t }, rows] = await Promise.all([serverMessages(), publicSourcePolicy()]);
  const s = t.legalSource;
  return (
    <PublicPage>
      <LegalTabs t={t} current="source" />
      <article className="law is-one">
        <div className="law-card">
          <p className="pub-eyebrow">{t.publicPages.legalEyebrow.source}</p>
          <h1 className="law-title">{s.title}</h1>
          <p className="pub-fine">{s.updated}</p>
          <section id="rules" tabIndex={-1}>
            <h2>{s.rules.title}</h2>
            <SourceList>
              <SourceGroup tone="deny" icon="ban" title={s.rules.deny.name} note={s.rules.deny.body} />
              <SourceGroup icon="file" title={s.rules.attribution.name} note={s.rules.attribution.body} />
              <SourceGroup icon="globe" title={s.rules.unverified.name} note={s.rules.unverified.body} />
            </SourceList>
          </section>
          <section id="table" tabIndex={-1}>
            <h2>{s.table.title}</h2>
            <p>{s.table.intro}</p>
            <SourceList>
              {rows.length === 0 ? (
                <SourceGroup icon="globe" title={s.table.emptyTitle} note={s.table.emptyNote} />
              ) : (
                rows.map((row) => <SourceRow key={row.domain} title={row.domain} pol={<PolicyPill tone={TONES[row.rule]}>{s.table.rule[row.rule]}</PolicyPill>} sub={row.reason || null} meta="note" />)
              )}
            </SourceList>
          </section>
          <section id="fetching" tabIndex={-1}>
            <h2>{s.fetch.title}</h2>
            <ul className="law-list is-dots">
              {s.fetch.items.map((item) => (
                <li key={item.slice(0, 24)}>{item}</li>
              ))}
            </ul>
          </section>
          {(['uploads', 'owners', 'changes'] as const).map((key) => (
            <section key={key} id={key === 'owners' ? 'site-owners' : key} tabIndex={-1}>
              <h2>{s[key].title}</h2>
              {s[key].body.split('\n\n').map((paragraph) => (
                <p key={paragraph.slice(0, 40)}>{paragraph}</p>
              ))}
            </section>
          ))}
          <p className="pub-fine">{s.footnote}</p>
        </div>
      </article>
    </PublicPage>
  );
}
