import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { KnowledgeManager } from '@/components/knowledge/knowledge-manager';
import { ReeHeader } from '@/components/my-rees/ree-header';
import { UI_ROOT } from '@/components/ui/kit/root';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { currentUser } from '@/lib/http/session';
import { db } from '@/lib/infra/db';
import { knowledgeFolders } from '@/lib/services/knowledge';
import { reeBounty, RUNS_AHEAD } from '@/lib/services/my-bounties';
import { ownedRee } from '@/lib/services/rees';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.knowledge.title };
}

/** The folder counts come with the page, so the heading and the folders stay while the list loads or fails. */
export default async function KnowledgePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = (await currentUser())!;
  const ree = await ownedRee(db(), user.id, (await params).id);
  if (!ree) notFound();
  const [folders, bounty] = await Promise.all([knowledgeFolders(ree.id, (await searchParams).view === 'trash'), reeBounty(ree.id)]);
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={['knowledge', 'myBounties', 'settings', 'reeSetup', 'chat', 'share', 'content', 'myRees']}>
      <main className={`${UI_ROOT} ui-page is-glow`}>
        <div className="ui-page-in">
          <ReeHeader ree={ree} active="knowledge" bounty={bounty} />
          {/* Only while runs can still come: after a pass, or with no runs left, what it adds counts for nothing. */}
          <KnowledgeManager reeId={ree.id} initialFolders={folders} bounty={bounty?.kind === 'entered' && RUNS_AHEAD.has(bounty.state) ? { slug: bounty.slug, title: bounty.title } : null} />
        </div>
      </main>
    </I18nScope>
  );
}
