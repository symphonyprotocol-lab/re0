import type { Metadata } from 'next';
import { Suspense } from 'react';
import { currentUser } from '@/lib/http/session';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { listMyPosts, myPostCounts, type MinePostsFilter } from '@/lib/services/posts';
import { myPrivateReeOptions } from '@/lib/services/private-posts';
import { parseMineFilter, type MyPostsTab } from '@/components/posts/my-posts-tabs';
import { AccountPage } from '@/components/account/parts';
import { MyPostsBar } from '@/components/account/my-posts-filter';
import { MyPostsList } from '@/components/account/my-posts-list';
import { RetryCard } from '@/components/account/states';
import { LinkTabs } from '@/components/ui/kit/choices';
import { Note, SkeletonCard, StateCard } from '@/components/ui/kit/parts';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.common.nav.myPosts };
}

type Params = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : undefined);
/** `?page=`: a positive whole number, else the first page. */
const pageOf = (value: string | undefined) => (value && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : 1);

/**
 * `/me/posts` -- v47 我的帖子: four tabs of the author's own post cards, paged.
 * - 全部 (the bare path, or `?tab=all`): public posts and private questions together, newest first;
 * - 公开 (`?tab=public`): public posts, any state;
 * - 私密 (`?tab=private`): private questions, pinned first, archived ones left
 *   out unless the 筛选 asks for them (`q`, `ree`, `days`, `pinned`, `archived`);
 * - 回收站 (`?tab=trash`, or the old `?view=trash`): trashed posts of both kinds.
 * Old private-list addresses (`/chats?…`, the sidebar's search) land on 私密.
 * The tabs come first; the list loads under them, and if it fails, says so there.
 */
export default async function MyPostsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const [user, { t, locale }] = await Promise.all([currentUser(), serverMessages()]);
  const requested = one(params.tab);
  const tab: MyPostsTab =
    requested === 'all' || requested === 'public' || requested === 'trash' || requested === 'private'
      ? requested
      : one(params.view) === 'trash'
        ? 'trash'
        : ['q', 'ree', 'days', 'pinned', 'archived', 'view', 'select', 'focus'].some((key) => params[key] !== undefined)
          ? 'private'
          : 'all';
  const m = t.posts.mine;
  const now = Date.now();
  const { filter, query } = tab === 'private' ? parseMineFilter(params, now) : { filter: {}, query: {} as Record<string, string> };
  const page = pageOf(one(params.page));
  const [counts, rees] = await Promise.all([myPostCounts(user!.id), tab === 'private' ? myPrivateReeOptions(user!.id) : Promise.resolve([])]);
  const tabs = (
    <LinkTabs
      label={t.common.nav.myPosts}
      items={[
        { href: '/me/posts?tab=all', label: m.all, current: tab === 'all', count: counts.all },
        { href: '/me/posts?tab=public', label: m.public, current: tab === 'public', count: counts.public },
        { href: '/me/posts?tab=private', label: m.private, current: tab === 'private', count: counts.private },
        { href: '/me/posts?tab=trash', label: m.trash, current: tab === 'trash', count: counts.trash || undefined },
      ]}
    />
  );
  return (
    <I18nScope t={t} locale={locale} names={['chat', 'discover', 'invites', 'account', 'content', 'explore', 'postPage']}>
      <AccountPage title={m.title} width="narrow" tight>
        <MyPostsBar tabs={tabs} filter={tab === 'private' ? { query, rees } : undefined} />
        {tab === 'private' && <Note icon="lock">{m.privateListNote}</Note>}
        {tab === 'trash' && counts.trash > 0 && (
          <Note tone="warn" icon="trash">
            {m.trashNote}
          </Note>
        )}
        <Suspense
          key={`${tab}:${page}:${JSON.stringify(query)}`}
          fallback={
            <div className="acct-list" aria-busy="true">
              <SkeletonCard kind="post" />
              <SkeletonCard kind="post" />
            </div>
          }
        >
          <MyPosts userId={user!.id} tab={tab} page={page} filter={filter} query={query} now={now} />
        </Suspense>
      </AccountPage>
    </I18nScope>
  );
}

async function MyPosts({ userId, tab, page, filter, query, now }: { userId: string; tab: MyPostsTab; page: number; filter: MinePostsFilter; query: Record<string, string>; now: number }) {
  const { t } = await serverMessages();
  const m = t.posts.mine;
  let list: Awaited<ReturnType<typeof listMyPosts>>;
  try {
    list = await listMyPosts(userId, tab, page, undefined, filter);
  } catch (error) {
    console.error(error);
    return <RetryCard />;
  }
  if (list.items.length === 0) {
    const filtered = Object.keys(query).length > 0;
    const empty = tab === 'trash' ? m.emptyTrash : tab === 'public' ? m.emptyPublic : tab === 'private' ? (filtered ? m.emptyFiltered : m.emptyPrivate) : m.emptyAll;
    return <StateCard icon={tab === 'trash' ? 'trash' : 'msg'} title={empty} />;
  }
  const pages = Math.max(1, Math.ceil(list.total / list.size));
  const href = (target: number) => `/me/posts?${new URLSearchParams({ tab, ...query, page: String(target) })}`;
  return (
    <MyPostsList
      posts={list.items}
      now={now}
      trash={tab === 'trash'}
      page={list.page}
      pages={pages}
      hrefs={{ previous: list.page > 1 ? href(list.page - 1) : null, next: list.page < pages ? href(list.page + 1) : null }}
    />
  );
}
