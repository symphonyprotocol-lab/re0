import type { Metadata } from 'next';
import { Suspense } from 'react';
import { currentUser } from '@/lib/http/session';
import { reeCards } from '@/lib/services/explore';
import { firstSampleQuestions, listFavoriteRees } from '@/lib/services/ree-favorites';
import { listSavedPosts } from '@/lib/services/posts';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { AccountPage } from '@/components/account/parts';
import { SavedPosts, SavedRees } from '@/components/account/saved-lists';
import { RetryCard } from '@/components/account/states';
import { LinkTabs } from '@/components/ui/kit/choices';
import { SkeletonCard } from '@/components/ui/kit/parts';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.common.nav.saved };
}

type Params = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : undefined);
/** `?page=`: a positive whole number, else the first page. */
const pageOf = (value: string | undefined) => (value && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : 1);

/**
 * `/saved` -- v47 收藏, two tabs: the Rees I saved, newest first, in a grid
 * with what is new under each (the same list as 我的 Ree's 收藏 tab, which
 * stays), and the posts I saved (`?tab=posts`). The tabs come first; the list
 * loads under them, and if it fails, says so there.
 */
export default async function SavedPage({ searchParams }: { searchParams: Promise<Params> }) {
  const [user, { t, locale }, query] = await Promise.all([currentUser(), serverMessages(), searchParams]);
  const tab = one(query.tab) === 'posts' ? 'posts' : 'rees';
  const page = pageOf(one(query.page));
  const s = t.posts.saved;
  return (
    <I18nScope t={t} locale={locale} names={['rees', 'chat', 'discover', 'invites', 'account', 'content', 'explore', 'postPage']}>
      <AccountPage title={s.title} width="wide" tight>
        <div className="acct-tabs-line">
          <LinkTabs
            label={t.common.nav.saved}
            items={[
              { href: '/saved', label: s.rees, current: tab === 'rees' },
              { href: '/saved?tab=posts', label: s.posts, current: tab === 'posts' },
            ]}
          />
        </div>
        <Suspense
          key={`${tab}:${page}`}
          fallback={
            tab === 'rees' ? (
              <div className="rcard-grid" aria-busy="true">
                <SkeletonCard kind="person" />
                <SkeletonCard kind="person" />
                <SkeletonCard kind="person" />
              </div>
            ) : (
              <div className="acct-list is-centered" aria-busy="true">
                <SkeletonCard kind="post" />
                <SkeletonCard kind="post" />
              </div>
            )
          }
        >
          {tab === 'rees' ? <Rees userId={user!.id} page={page} /> : <Posts userId={user!.id} page={page} />}
        </Suspense>
      </AccountPage>
    </I18nScope>
  );
}

async function Rees({ userId, page }: { userId: string; page: number }) {
  try {
    const list = await listFavoriteRees(userId, page);
    const ids = list.items.map((item) => item.id);
    const [cards, questions] = await Promise.all([reeCards(ids, new Map()), firstSampleQuestions(ids)]);
    const pages = Math.max(1, Math.ceil(list.total / list.size));
    return (
      <SavedRees
        rees={cards.map((card) => ({ ...card, question: questions.get(card.id) }))}
        viewerId={userId}
        now={Date.now()}
        page={list.page}
        pages={pages}
        hrefs={{ previous: list.page > 1 ? `/saved?page=${list.page - 1}` : null, next: list.page < pages ? `/saved?page=${list.page + 1}` : null }}
      />
    );
  } catch (error) {
    console.error(error);
    return <RetryCard />;
  }
}

async function Posts({ userId, page }: { userId: string; page: number }) {
  try {
    const list = await listSavedPosts(userId, page);
    const pages = Math.max(1, Math.ceil(list.total / list.size));
    return (
      <SavedPosts
        posts={list.items}
        now={Date.now()}
        page={list.page}
        pages={pages}
        hrefs={{ previous: list.page > 1 ? `/saved?tab=posts&page=${list.page - 1}` : null, next: list.page < pages ? `/saved?tab=posts&page=${list.page + 1}` : null }}
      />
    );
  } catch (error) {
    console.error(error);
    return <RetryCard />;
  }
}
