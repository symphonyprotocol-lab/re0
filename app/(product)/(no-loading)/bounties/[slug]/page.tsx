import type { Metadata } from 'next';
import { cache } from 'react';
import { notFound, redirect } from 'next/navigation';
import { publicPage } from '@/lib/seo';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { currentUser } from '@/lib/http/session';
import { bountySlugOf, publicBounty, viewerState } from '@/lib/services/bounties';
import { BountyDetail } from '@/components/bounties/bounty-detail';
import { textIn } from '@/components/bounties/words';

/** What this page's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'bounties', 'common.categories', 'common.errors', 'content.ree', 'discover.card',
  'discover.public', 'discover.roles', 'explore.bounties', 'posts.explore', 'rees.favorite',
];

type Params = Promise<{ slug: string }>;

/** Once per request: the metadata and the page read the same bounty. */
const bountyBySlug = cache((slug: string) => publicBounty(slug));

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const { t, locale } = await serverMessages();
  const item = await bountyBySlug(slug);
  if (!item) return { title: t.bounties.seoTitle };
  return publicPage({ path: `/bounties/${item.slug}`, title: textIn(item.title, locale), description: textIn(item.scope, locale), locale });
}

/**
 * `/bounties/[slug]` (docs/design/bounties.md §7.1): one bounty, and for a
 * signed-in person their own entry, runs and appeals. A draft has no page.
 * Nothing here reads a question (§3.6). A bounty's id (as notices link to
 * it) redirects to its slug.
 *
 * Not under `(site)`: its loading.tsx would send the page's first bytes
 * before this knows whether the bounty exists, and then an unknown slug is
 * a 200 with a noindex tag (a soft 404) and the id's redirect a client-side
 * one. Out here, as with a Ree's and a post's pages, they are a real 404
 * and a real 307.
 */
export default async function BountyPage({ params }: { params: Params }) {
  const { slug } = await params;
  const item = await bountyBySlug(slug);
  if (!item) {
    const real = await bountySlugOf(slug);
    if (real && real !== slug) redirect(`/bounties/${real}`);
    notFound();
  }
  const user = await currentUser();
  const now = new Date();
  const viewer = user ? await viewerState(user.id, item, now) : null;
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <BountyDetail item={item} viewer={viewer} now={now.getTime()} />
    </I18nScope>
  );
}
