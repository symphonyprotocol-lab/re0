import type { Metadata } from 'next';
import { Page } from '@/components/ui/kit/page';
import { WorkspaceSourcesView } from '@/components/workspace/sources-view';
import { serverMessages } from '@/i18n/server';
import { currentUser } from '@/lib/http/session';
import { ownedReeRows, workspaceQuery, workspaceSources } from '@/lib/services/statistics';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.statistics.workspace.sources.title };
}

/**
 * `/workspace/sources`: every current source across my Rees, the trash
 * excluded, filtered by Ree, type and state (components/workspace/sources-view.tsx).
 */
export default async function WorkspaceSourcesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = (await currentUser())!;
  const { t, locale } = await serverMessages();
  const rees = await ownedReeRows(user.id);
  const query = workspaceQuery(await searchParams, rees.map((ree) => ree.id), false);
  const list = await workspaceSources(user.id, query);
  return (
    <Page glow>
      <WorkspaceSourcesView t={t} locale={locale} data={{ query, rees: rees.map((ree) => ({ id: ree.id, name: ree.name, moderated: Boolean(ree.moderatedAt) })), list }} />
    </Page>
  );
}
