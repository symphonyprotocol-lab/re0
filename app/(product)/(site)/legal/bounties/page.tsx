import type { Metadata } from 'next';
import { serverMessages } from '@/i18n/server';
import { fill } from '@/i18n/format';
import { publicPage } from '@/lib/seo';
import { bountyTerms } from '@/lib/services/bounties';
import { LegalTabs } from '@/components/site/legal-document';
import { PublicPage } from '@/components/site/public-page';
import { Badge, Note } from '@/components/ui/kit/parts';

export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await serverMessages();
  return publicPage({ path: '/legal/bounties', title: t.bounties.legal.title, description: t.bounties.legal.lede, locale });
}

/**
 * `/legal/bounties` (悬赏条款, docs/design/bounties.md §7.1, O1): the legal
 * pages' fourth tab, the mock-up's text. Until the terms are confirmed in
 * the console it says it is a placeholder.
 */
export default async function BountyTermsPage() {
  const [{ t }, terms] = await Promise.all([serverMessages(), bountyTerms()]);
  const l = t.bounties.legal;
  return (
    <PublicPage>
      <LegalTabs t={t} current="bounty" />
      <article className="law is-one">
        <div className="law-card">
          <p className="pub-eyebrow">{t.publicPages.legalEyebrow.bounty}</p>
          <h1 className="law-title">
            {l.title}
            {!terms.confirmed && (
              <Badge tone="warn" icon="alert">
                {l.placeholder}
              </Badge>
            )}
          </h1>
          {!terms.confirmed && (
            <Note tone="warn" icon="alert">
              {l.note}
            </Note>
          )}
          <ol className="law-list">
            {l.items.map((item) => (
              <li key={item.slice(0, 24)}>{fill(item, { days: terms.keepPublicDays })}</li>
            ))}
          </ol>
        </div>
      </article>
    </PublicPage>
  );
}
