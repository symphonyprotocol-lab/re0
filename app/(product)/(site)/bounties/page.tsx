import type { Metadata } from 'next';
import { publicPage } from '@/lib/seo';
import { serverMessages } from '@/i18n/server';
import { currentUser } from '@/lib/http/session';
import { BountiesSoon } from '@/components/bounties/bounties-soon';

export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await serverMessages();
  return publicPage({ path: '/bounties', title: t.bounties.seoTitle, description: t.bounties.lede, locale });
}

/**
 * `/bounties` (悬赏) before bounties are built (docs/design/bounties.md): the
 * header's 悬赏 and 首页's bounty card open it. It says they are coming and
 * how they will work, in the mock-up's 悬赏 look; it lists none and offers
 * nothing to enter.
 */
export default async function BountiesPage() {
  const user = await currentUser();
  return <BountiesSoon signedIn={Boolean(user)} />;
}
