import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ReePreview } from '@/components/ree-page/ree-preview';
import { reeTabOf } from '@/components/ree-page/rules';
import { serverMessages } from '@/i18n/server';
import { currentUser } from '@/lib/http/session';
import { reeForPreview } from '@/lib/services/public-rees';
import { reePageFigures } from '@/lib/services/ree-page';
import { reeSourceMix } from '@/lib/services/share-landing';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.reeSetup.settings.preview, robots: { index: false, follow: false } };
}

/** `/rees/[id]/preview`: the owner's own Ree as visitors will see its page (components/ree-page/ree-preview.tsx). */
export default async function ReePreviewPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [user, { id }, query] = await Promise.all([currentUser(), params, searchParams]);
  if (!user) notFound();
  const ree = await reeForPreview(id, user.id);
  if (!ree) notFound();
  const [mix, figures] = await Promise.all([reeSourceMix(ree.id), reePageFigures(ree, { knowledge: true })]);
  const draft = typeof query.draft === 'string' ? query.draft : undefined;
  return <ReePreview saved={ree} draftId={draft} tab={reeTabOf(query)} now={Date.now()} mix={mix} figures={figures} />;
}
