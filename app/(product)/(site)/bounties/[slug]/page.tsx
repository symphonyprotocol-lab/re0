import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { publicPage } from '@/lib/seo';
import { serverMessages } from '@/i18n/server';
import { currentUser } from '@/lib/http/session';
import { publicBounty, viewerState } from '@/lib/services/bounties';
import { BountyDetail } from '@/components/bounties/bounty-detail';
import { textIn } from '@/components/bounties/words';

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const { t, locale } = await serverMessages();
  const item = await publicBounty(slug);
  if (!item) return { title: t.bounties.seoTitle };
  return publicPage({ path: `/bounties/${item.slug}`, title: textIn(item.title, locale), description: textIn(item.scope, locale), locale });
}

/**
 * `/bounties/[slug]` (docs/design/bounties.md §7.1): one bounty, and for a
 * signed-in person their own entry, runs and appeals. A draft has no page.
 * Nothing here reads a question (§3.6).
 */
export default async function BountyPage({ params }: { params: Params }) {
  const { slug } = await params;
  const item = await publicBounty(slug);
  if (!item) notFound();
  const user = await currentUser();
  const now = new Date();
  const viewer = user ? await viewerState(user.id, item, now) : null;
  return <BountyDetail item={item} viewer={viewer} now={now.getTime()} />;
}
