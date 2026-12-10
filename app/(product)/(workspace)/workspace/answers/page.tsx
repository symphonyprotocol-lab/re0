import type { Metadata } from 'next';
import { Page } from '@/components/ui/kit/page';
import { WorkspaceAnswersView } from '@/components/workspace/answers-view';
import { serverMessages } from '@/i18n/server';
import { currentUser } from '@/lib/http/session';
import { ownedReeRows, workspaceAnswers, workspaceQuery } from '@/lib/services/statistics';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.statistics.workspace.answers.title };
}

/**
 * `/workspace/answers`: successful answers across my Rees in a period, by
 * Ree or record by record (components/workspace/answers-view.tsx).
 */
export default async function WorkspaceAnswersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = (await currentUser())!;
  const { t, locale } = await serverMessages();
  const rees = await ownedReeRows(user.id);
  const query = workspaceQuery(await searchParams, rees.map((ree) => ree.id), true);
  const { totals, summary, records } = await workspaceAnswers(user.id, query);
  return (
    <Page glow>
      <WorkspaceAnswersView
        t={t}
        locale={locale}
        data={{ query, rees: rees.map((ree) => ({ id: ree.id, name: ree.name, moderated: Boolean(ree.moderatedAt) })), totals, summary, records }}
      />
    </Page>
  );
}
