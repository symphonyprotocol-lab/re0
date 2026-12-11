import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { NewRee } from '@/components/ree-create/new-ree';
import { NewReeSteps } from '@/components/ree-create/new-ree-steps';
import { newReeDraft } from '@/lib/domain/ree';
import { currentUser } from '@/lib/http/session';
import { db } from '@/lib/infra/db';
import { getDraft, ownedRee } from '@/lib/services/rees';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.reeCreate.title };
}

type Props = { searchParams: Promise<{ ree?: string | string[] }> };

/**
 * `/rees/new` is the saved draft before its Ree is made (an old `?step=` is
 * ignored); `/rees/new?ree=…&step=1..3` is the rest, once it exists. Its
 * owner is checked on every load. Loading either one makes nothing.
 */
export default async function NewReePage({ searchParams }: Props) {
  const user = (await currentUser())!;
  const params = await searchParams;
  if (params.ree === undefined) return <NewRee key={user.id} owner={user.id} initialDraft={(await getDraft(user.id)) ?? newReeDraft()} />;
  const ree = typeof params.ree === 'string' ? await ownedRee(db(), user.id, params.ree) : null;
  if (!ree) notFound();
  if (ree.isPublished || ree.moderatedAt) redirect(`/rees/${ree.id}/settings`);
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={['reeCreate', 'knowledge', 'settings', 'myBounties', 'rees', 'reeSetup', 'chat', 'myRees']}>
      <NewReeSteps key={`${user.id}:${ree.id}`} ree={JSON.parse(JSON.stringify(ree))} />
    </I18nScope>
  );
}
