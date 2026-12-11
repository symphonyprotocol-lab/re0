import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { redirect } from 'next/navigation';
import { csvHref, listHref, usersView, ACCOUNT_STATUSES, MEMBERSHIP_STATES, RECENT_PERIODS, USER_KYC_STATES } from '@/lib/domain/admin-lists';
import { USER_ROLES } from '@/lib/domain/roles';
import { listUsers, userCounts } from '@/lib/services/admin-users';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatDay, formatNumber } from '@/i18n/format';
import { ListFilters } from '@/components/admin/list-client';
import { LinkPager, OpenLink, PageHead, PeriodChips, Person, RecordSection, RecordsTable, RoleBadge, SummaryCards, Tag } from '@/components/admin/list-kit';
import { ConsolePage } from '@/components/admin/console-topbar';
import { CreateUserButton } from '@/components/admin/admin-create';
import { adminCreateAccounts } from '@/lib/environment';
import { welcomeCredits } from '@/lib/services/signup-reward';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleUsers.users.title };
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const KYC_TONE = { verified: 'green', rejected: 'red', pending: 'orange', reset: 'orange', none: 'grey' } as const;

/** `/admin/users` (the mockup's 用户): figures, the period, filters, the table and its pages; a CSV of every match. */
export default async function UsersPage({ searchParams }: Props) {
  await requireAdministrator();
  const { t, locale } = await serverMessages();
  const u = t.consoleUsers.users;
  const l = t.console.list;
  const view = usersView(await searchParams);
  const creating = adminCreateAccounts();
  const [data, counts, welcome] = await Promise.all([listUsers(view), userCounts(), creating ? welcomeCredits() : null]);
  const current = { ...view, page: data.page };
  const href = (changes: Record<string, string | number | null>) => listHref('/admin/users', current, changes);
  // A page past the end (rows went away, a stale link) lands on the last page's canonical URL.
  if (data.page !== view.page) redirect(href({}));
  const n = (value: number) => formatNumber(value, locale);
  const filtered = Boolean(view.q) || ['status', 'role', 'membership', 'kyc', 'period'].some((key) => view[key as keyof typeof view] !== 'all') || view.sort !== 'newest';
  const back = encodeURIComponent(href({}));
  const periods: Record<(typeof RECENT_PERIODS)[number], string> = { all: l.allTime, '7': l.last7, '30': l.last30, '90': l.last90 };
  return (
    <I18nScope t={t} locale={locale} names={['apiKeys.admin', 'common.categories', 'consoleCreate', 'consoleUsers.detail']}>
      <ConsolePage>
        <PageHead title={u.title} actions={welcome ? <CreateUserButton welcomeCredits={welcome.credits} /> : undefined} />
        <SummaryCards
          label={u.summaryLabel}
          items={[
            { label: u.cards.total, value: n(counts.total), href: listHref('/admin/users', { size: view.size }), title: u.clearTitle },
            { label: u.cards.activePlans, value: n(counts.activePlans), href: href({ membership: 'active' }), active: view.membership === 'active', title: fill(l.filterBy, { label: u.cards.activePlans }) },
            { label: u.cards.kycVerified, value: n(counts.kycVerified), href: href({ kyc: 'verified' }), active: view.kyc === 'verified', title: fill(l.filterBy, { label: u.cards.kycVerified }) },
            { label: u.cards.disabled, value: n(counts.disabled), href: href({ status: 'disabled' }), active: view.status === 'disabled', title: fill(l.filterBy, { label: u.cards.disabled }) },
          ]}
        />
        <PeriodChips label={l.periodLabel} note={l.utc8} items={RECENT_PERIODS.map((period) => ({ key: period, label: periods[period], href: href({ period }), current: view.period === period }))} />
        <RecordSection>
          <ListFilters
            q={view.q}
            placeholder={u.search}
            defaults={{ status: 'all', role: 'all', membership: 'all', kyc: 'all', period: 'all', sort: 'newest', size: '20' }}
            resetHref={listHref('/admin/users', { size: view.size })}
            filtered={filtered}
            exportHref={csvHref('/api/admin/users', view)}
            selects={[
              { name: 'role', label: u.filters.role, aria: u.filterLabels.role, value: view.role, options: [['all', u.allRoles], ...USER_ROLES.map((r) => [r, t.console.roles[r]] as [string, string])] },
              { name: 'status', label: u.filters.status, aria: u.filterLabels.status, value: view.status, options: [['all', u.allStatuses], ...ACCOUNT_STATUSES.map((s) => [s, u.status[s]] as [string, string])] },
              { name: 'membership', label: u.filters.membership, aria: u.filterLabels.membership, value: view.membership, options: [['all', u.allMemberships], ...MEMBERSHIP_STATES.map((m) => [m, u.membership[m]] as [string, string])] },
              { name: 'kyc', label: u.filters.kyc, aria: u.filterLabels.kyc, value: view.kyc, options: [['all', u.allKyc], ...USER_KYC_STATES.map((k) => [k, u.kyc[k]] as [string, string])] },
              { name: 'sort', label: u.filters.sort, aria: u.filterLabels.sort, value: view.sort, options: [['newest', l.newest], ['oldest', l.oldest]] },
            ]}
          />
          <RecordsTable
            t={t}
            label={l.tableRegion}
            empty={l.emptyBody}
            actions
            widths={[1.8, 0.7, 0.7, 1, 0.8, 0.8, 0.8, 1]}
            head={[u.columns.user, u.columns.role, u.columns.status, u.columns.membership, u.columns.credits, u.columns.kyc, u.columns.joined, '']}
            rows={data.items.map((row) => [
              row.signIn === 'console' ? (
                <span key="user" className="cn-acts">
                  <Person name={row.name} email={row.email} />
                  <Tag>{t.consoleCreate.consoleOnlyTag}</Tag>
                </span>
              ) : (
                <Person key="user" name={row.name} email={row.email} />
              ),
              <RoleBadge key="role" t={t} role={row.role} showNormal />,
              <Tag key="status" tone={row.status === 'active' ? 'green' : 'red'}>
                {u.status[row.status]}
              </Tag>,
              u.membershipCell[row.membership],
              n(row.plan + row.pack + row.earned + row.welcome),
              row.role === 'official' ? <Tag key="kyc">{u.kycExempt}</Tag> : <Tag key="kyc" tone={KYC_TONE[row.kyc]}>{u.kyc[row.kyc]}</Tag>,
              formatDay(row.createdAt),
              <span key="action">
                <OpenLink href={`/admin/users/${row.id}?tab=roles&from=${back}`}>{u.manageRole}</OpenLink>
                <OpenLink href={`/admin/users/${row.id}?from=${back}`}>{u.details}</OpenLink>
              </span>,
            ])}
          />
          <LinkPager t={t} page={data.page} total={data.total} size={data.size} href={(page) => href({ page })} />
        </RecordSection>
      </ConsolePage>
    </I18nScope>
  );
}
