import type { Metadata } from 'next';
import { serverMessages } from '@/i18n/server';
import { fill } from '@/i18n/format';
import { publicPage } from '@/lib/seo';
import { SITE_MAX_PAGES } from '@/lib/constants';
import { publicSourcePolicy, type PublicSourcePolicyRow } from '@/lib/services/source-policy';
import { LegalTabs } from '@/components/site/legal-document';
import { PublicPage } from '@/components/site/public-page';
import { PolicyPill, SourceGroup, SourceList, SourceRow, type PolicyTone } from '@/components/ui/kit/source-list';
import type { SourceRule } from '@/lib/domain/source-policy';
import type { Messages } from '@/i18n';

const TONES: Record<SourceRule, PolicyTone> = { deny: 'deny', attribution: 'attr', allow: 'ok' };

export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await serverMessages();
  return publicPage({ path: '/legal/source', title: t.legalSource.title, description: t.legalSource.lede, locale });
}

/**
 * `/legal/source` (来源策略, docs/design/agent-first.md §7.1, U19): the
 * legal pages' third tab, one card as in mock-up v48's `source` state. The
 * table is read live from `source_policy`, so what it lists is what the
 * publish check applies. The rules are a definition list and the table a
 * table, in the kit's look.
 */
export default async function SourcePolicyPage() {
  const [{ t, locale }, rows] = await Promise.all([serverMessages(), publicSourcePolicy()]);
  const s = t.legalSource;
  const rules = s.rules;
  return (
    <PublicPage>
      <LegalTabs t={t} current="source" />
      <article className="law is-one">
        <div className="law-card">
          <p className="pub-eyebrow">{t.publicPages.legalEyebrow.source}</p>
          <h1 className="law-title">{s.title}</h1>
          <p className="pub-fine">{s.updated}</p>
          <section id="rules" tabIndex={-1}>
            <h2>{rules.title}</h2>
            <SourceList as="dl">
              <SourceGroup as="dl" tone="deny" icon="ban" title={rules.deny.name} note={rules.deny.body} />
              <SourceGroup as="dl" icon="file" title={rules.attribution.name} note={rules.attribution.body} />
              <SourceGroup as="dl" icon="globe" title={rules.unverified.name} note={rules.unverified.body} />
            </SourceList>
          </section>
          <section id="table" tabIndex={-1}>
            <h2>{s.table.title}</h2>
            <p>{s.table.intro}</p>
            <p>{s.table.allow}</p>
            {rows.length === 0 ? (
              <SourceList>
                <SourceGroup icon="globe" title={s.table.emptyTitle} note={s.table.emptyNote} />
              </SourceList>
            ) : (
              <SourceList as="table" columns={[s.table.columns.domain, s.table.columns.rule, s.table.columns.reason]}>
                {rows.map((row) => (
                  <SourceRow
                    key={row.domain}
                    as="tr"
                    mono
                    title={row.domain}
                    pol={<PolicyPill tone={TONES[row.rule]}>{s.table.rule[row.rule]}</PolicyPill>}
                    sub={<RowNote row={row} t={t} labelled={locale !== 'en'} />}
                    meta="note"
                  />
                ))}
              </SourceList>
            )}
          </section>
          <section id="fetching" tabIndex={-1}>
            <h2>{s.fetch.title}</h2>
            <ul className="law-list is-dots">
              {s.fetch.items.map((item) => (
                <li key={item.slice(0, 24)}>{fill(item, { pages: SITE_MAX_PAGES })}</li>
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

/**
 * A row's reason, in this language when i18n has the seeded row's
 * sentence, else as written (in English), labelled so on a page that is
 * not; then, for 需要署名, the names the intro may credit.
 */
function RowNote({ row, t, labelled }: { row: PublicSourcePolicyRow; t: Messages; labelled: boolean }) {
  const table = t.legalSource.table;
  const localized = (table.reasons as Record<string, string | undefined>)[row.domain];
  const credit = row.rule === 'attribution' && row.creditNames.length > 0 ? fill(table.credit, { names: row.creditNames.join(table.nameJoin) }) : null;
  if (!localized && !row.reason && !credit) return null;
  return (
    <>
      {(localized || row.reason) && (
        <span className="law-reason">
          {localized ?? (labelled ? `${table.englishReason}${row.reason}` : row.reason)}
        </span>
      )}
      {credit && <span className="law-reason">{credit}</span>}
    </>
  );
}
