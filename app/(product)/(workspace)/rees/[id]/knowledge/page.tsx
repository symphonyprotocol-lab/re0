import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { KnowledgeManager } from '@/components/knowledge/knowledge-manager';
import { ReeHeader } from '@/components/my-rees/ree-header';
import { UI_ROOT } from '@/components/ui/kit/root';
import { serverMessages } from '@/i18n/server';
import { currentUser } from '@/lib/http/session';
import { db } from '@/lib/infra/db';
import { ownedRee } from '@/lib/services/rees';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.knowledge.title };
}

export default async function KnowledgePage({ params }: { params: Promise<{ id: string }> }) {
  const user = (await currentUser())!;
  const ree = await ownedRee(db(), user.id, (await params).id);
  if (!ree) notFound();
  return (
    <main className={`${UI_ROOT} ui-page`}>
      <div className="ui-page-in">
        <ReeHeader ree={ree} active="knowledge" />
        <KnowledgeManager reeId={ree.id} />
      </div>
    </main>
  );
}
