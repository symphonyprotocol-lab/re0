import type { Metadata } from 'next';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { requireAdministrator } from '@/lib/http/admin';
import { ADMIN_POST_VIEWS as VIEWS, adminPostCounts, adminPosts, quoteReviewCount, type AdminPostView } from '@/lib/services/posts';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatNumber } from '@/i18n/format';
import { Note } from '@/components/ui/kit/parts';
import { Fine, ListFooter } from '@/components/ui/kit/records';
import { CI } from '@/components/admin/console-icon';
import { ConsolePage, ConsoleTabs } from '@/components/admin/console-topbar';
import { ListFilters } from '@/components/admin/list-client';
import { PageHead, RecordSection } from '@/components/admin/list-kit';
import { AdminPostsTable } from '@/components/admin/admin-posts';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.posts.admin.title };
}

const LIMIT = 50;

/**
 * `/admin/posts` (the mockup's posts, p-*): public posts to take down or
 * restore, by view (tabs) and `?q=`. Without a view it opens on Reported
 * while anything is reported, else on All, so an empty Reported tab never
 * reads as "no posts". Up to 50 rows, the most reported first.
 */
export default async function AdminPostsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdministrator();
  const [{ t, locale }, params] = await Promise.all([serverMessages(), searchParams]);
  const a = t.posts.admin;
  const l = t.console.list;
  const q = params.q?.slice(0, 200) ?? '';
  const [counts, waiting] = await Promise.all([adminPostCounts(q), quoteReviewCount()]);
  const view: AdminPostView = VIEWS.includes(params.view as AdminPostView) ? (params.view as AdminPostView) : counts.reported > 0 ? 'reported' : 'all';
  const rows = await adminPosts({ view, q, limit: LIMIT });
  const viewHref = (key: AdminPostView, query = q) => `/admin/posts?view=${key}${query ? `&q=${encodeURIComponent(query)}` : ''}`;
  const n = (value: number) => formatNumber(value, locale);
  return (
    <I18nScope t={t} locale={locale} names={['posts.admin']}>
      <ConsolePage>
        <PageHead title={a.title} lede={view === 'reported' ? a.lede : a.ledeOther} />
        <ConsoleTabs
          label={a.title}
          tabs={VIEWS.map((key) => ({
            href: viewHref(key),
            active: view === key,
            label:
              key === 'reported' || key === 'quotes' ? (
                <>
                  {a.views[key]}
                  <small>{n(counts[key])}</small>
                </>
              ) : (
                a.views[key]
              ),
          }))}
        />
        {/* Posts quoting a taken-down post: their answers stay public until reviewed, so the count stands out. */}
        {view === 'reported' && waiting > 0 && (
          <Note tone="warn" avatar={<CI name="alert" />}>
            {fill(a.quoteReviewBanner, { n: n(waiting) })} <Link href={viewHref('quotes', '')} className="cn-rees-notelink">
              {a.quoteReviewLink}
            </Link>
          </Note>
        )}
        <RecordSection>
          <ListFilters q={q} placeholder={a.search} selects={[]} defaults={{}} resetHref={viewHref(view, '')} formId="admin-post-filter" />
          <AdminPostsTable rows={rows} view={view} />
          <ListFooter
            range={rows.length ? fill(l.range, { from: '1', to: n(rows.length), total: n(rows.length) }) : l.none}
            page={1}
            pages={1}
            href={() => viewHref(view)}
            labels={{ pages: l.pagination, previous: l.previous, next: l.next, page: l.pageLabel }}
          />
          {view !== 'reported' && <Fine>{a.limit}</Fine>}
        </RecordSection>
      </ConsolePage>
    </I18nScope>
  );
}
