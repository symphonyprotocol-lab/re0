import type { Metadata } from 'next';
import { publicPage } from '@/lib/seo';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { currentUser } from '@/lib/http/session';
import { BOUNTY_SUBJECTS, type BountySubject } from '@/lib/domain/bounty';
import { listPublicBounties, parseBountySort } from '@/lib/services/bounties';
import { BountyList } from '@/components/bounties/bounty-list';

/** What this page's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'bounties.all', 'bounties.empty', 'bounties.emptyAll', 'bounties.emptyReset', 'bounties.ends',
  'bounties.fee', 'bounties.feeValue', 'bounties.gap', 'bounties.gapAdj', 'bounties.how',
  'bounties.lede', 'bounties.login', 'bounties.mine', 'bounties.perWin', 'bounties.places',
  'bounties.placesLeft', 'bounties.questionsHidden', 'bounties.sort', 'bounties.sorts',
  'bounties.status', 'bounties.subjects', 'bounties.subjectsLabel', 'bounties.tabs',
  'bounties.title', 'bounties.view', 'explore.bounties', 'posts.explore',
];

type Search = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await serverMessages();
  return publicPage({ path: '/bounties', title: t.bounties.seoTitle, description: t.bounties.lede, locale });
}

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * `/bounties` (悬赏, docs/design/bounties.md §7.1): live, full and ended
 * bounties, one subject's when `?subject=` names one, in `?sort=` order.
 */
export default async function BountiesPage({ searchParams }: { searchParams: Search }) {
  const search = await searchParams;
  const asked = one(search.subject);
  const subject = (BOUNTY_SUBJECTS as readonly string[]).includes(asked ?? '') ? (asked as BountySubject) : null;
  const sort = parseBountySort(one(search.sort));
  const [user, list] = await Promise.all([currentUser(), listPublicBounties({ subject, sort })]);
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <BountyList items={list.items} live={list.live} subjects={list.subjects} subject={subject} sort={sort} signedIn={Boolean(user)} now={Date.now()} />
    </I18nScope>
  );
}
