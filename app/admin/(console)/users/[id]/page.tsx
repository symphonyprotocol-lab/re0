import type { Metadata } from 'next';
import type { CSSProperties, ReactNode } from 'react';
import { requireAdministrator } from '@/lib/http/admin';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { notFound } from 'next/navigation';
import type { KycStatus } from '@/db/schema';
import { reeVisibility } from '@/lib/domain/admin-lists';
import { param } from '@/lib/domain/list';
import { OPEN_PAYOUT_STATUSES } from '@/lib/domain/payouts';
import { adminUser, userEntries, userPurchases, userRees, userRoles, type AdminUserDetail } from '@/lib/services/admin-users';
import type { Messages } from '@/i18n';
import type { Locale } from '@/i18n/locale';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatDay, formatNumber, formatUsd } from '@/i18n/format';
import { OpenLink, PageHead, RoleBadge, personColor, personInitials } from '@/components/admin/list-kit';
import { ConsolePage, ConsoleTabs } from '@/components/admin/console-topbar';
import { AdjustCreditsButton, ApiKeyRevokeButton, UserStatusButton } from '@/components/admin/user-detail-actions';
import { CreateReeButton } from '@/components/admin/admin-create';
import { adminCreateAccounts } from '@/lib/environment';
import { listApiKeys } from '@/lib/services/api-keys';
import { redemptionsOf } from '@/lib/services/redeem';
import { RoleHistoryEmpty, RoleHistoryPanel, RoleMetricsPanel, RolePanel, RoleSummaryPanel, roleHistoryItems } from '@/components/admin/user-detail-roles';
import { kycHistory } from '@/lib/services/kyc';
import { kycSubmissionsOpen } from '@/lib/services/kyc-availability';
import { listNotices } from '@/lib/services/notices';
import { consoleReeAnswers } from '@/lib/services/ree-counts';
import { payoutsOf } from '@/lib/services/payouts';
import { centsUsd, creditsUsd, KycStatusTag, PayoutStatusTag, shortDay, shortTime } from '@/components/admin/payout-kit';
import { payoutHref } from '@/components/admin/payouts-table';
import { ReeRowActions } from '@/components/admin/ree-detail';
import { UserNotices } from '@/components/admin/user-notices';
import { ReasonAction } from '@/components/admin/list-client';
import { ADMIN_REASON } from '@/lib/constants';
import { userInvites } from '@/lib/services/invites';
import { sitePayoutMinimum } from '@/lib/services/payout-minimum';
import { UserPayoutMinimumForm } from '@/components/admin/payout-minimum-forms';
import { Badge, Note, StateCard } from '@/components/ui/kit/parts';
import { BackLink, DataTable, EntityHead, Fine, KeyValues, ListFooter, Panel, RowTitle, StatGrid } from '@/components/ui/kit/records';
import '@/components/admin/cn-users.css';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABS = ['summary', 'roles', 'credits', 'kyc', 'purchases', 'payouts', 'rees', 'keys'] as const;
type Tab = (typeof TABS)[number];
const LEDGER_SIZE = 20;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await requireAdministrator();
  const { t } = await serverMessages();
  const { id } = await params;
  const user = UUID.test(id) ? await adminUser(id) : null;
  return { title: user ? `${user.name} · ${t.consoleUsers.detail.title}` : t.consoleUsers.detail.title };
}

/** Only a console page may be the way back: anything else falls back to the users list. */
function backTo(raw: string): string {
  return /^\/admin\/(users|verifications|kyc|payouts|payout-history|purchases|audit|rees)(?:[/?]|$)/.test(raw) && !raw.includes('//') && !raw.includes('\\') ? raw : '/admin/users';
}

/** The way back's label: the page that linked here, named as in the console's navigation. */
function listLabel(t: Messages, from: string): string {
  const key = (['verifications', 'kyc', 'payout-history', 'payouts', 'purchases', 'audit', 'rees'] as const).find((name) => from.startsWith(`/admin/${name}`));
  return t.console.nav[key ?? 'users'];
}

/** A day as the mockup's rows write it: 11-18 (the year too when it is not this one). */
const monthDay = (value: Date) => shortTime(value).slice(0, -6);

/**
 * `/admin/users/[id]` (the mockup's user and u-* states): the way back, the
 * head, eight tabs as links (`?tab=credits`, `from` kept) so reload and back
 * keep the place, and the tab. The account and API key tabs carry the big
 * head with the balances, the others the short one, as in the mockup.
 */
export default async function UserDetailPage({ params, searchParams }: Props) {
  const administrator = await requireAdministrator();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const query = await searchParams;
  const { t, locale } = await serverMessages();
  const user = await adminUser(id);
  if (!user) notFound();
  const d = t.consoleUsers.detail;
  const tabParam = param(query, 'tab');
  const tab: Tab = (TABS as readonly string[]).includes(tabParam) ? (tabParam as Tab) : 'summary';
  const from = backTo(param(query, 'from'));
  const pageParam = Number(param(query, 'page'));
  const page = Number.isInteger(pageParam) && pageParam >= 1 ? pageParam : 1;

  const href = (target: Tab, extra: Record<string, string | number> = {}) => {
    const search = new URLSearchParams();
    if (target !== 'summary') search.set('tab', target);
    for (const [key, value] of Object.entries(extra)) search.set(key, String(value));
    if (from !== '/admin/users') search.set('from', from);
    const text = search.toString();
    return text ? `/admin/users/${id}?${text}` : `/admin/users/${id}`;
  };
  const self = href(tab, tab === 'credits' && page > 1 ? { page } : {});
  const back = encodeURIComponent(self);
  const n = (value: number) => formatNumber(value, locale);
  const official = user.role === 'official';
  const officialNote = <Note icon="shield">{d.kyc.official}</Note>;
  const openPayout = async () => !official && (await payoutsOf(id)).some((row) => (OPEN_PAYOUT_STATUSES as readonly string[]).includes(row.status));

  let body: ReactNode;
  if (tab === 'summary') {
    const [kyc, notices, invites, site, payoutOpen] = await Promise.all([kycHistory(id), listNotices(id, 1), userInvites(administrator, id), sitePayoutMinimum(), openPayout()]);
    const s = d.summary;
    body = (
      <>
        <div className="cn-2">
          <Summary t={t} locale={locale} user={user} kyc={kyc[0] ?? null} invites={invites} />
          <div className="cn-stack">
            <Panel title={s.actions}>
              <div className="cn-acts">
                <AdjustCreditsButton id={user.id} name={user.name} planActive={user.planActive} />
                <UserStatusButton id={user.id} disabled={Boolean(user.disabledAt)} />
              </div>
              <Fine>{s.actionsHint}</Fine>
            </Panel>
            {!official && (
              <Panel title={s.minimum}>
                <UserPayoutMinimumForm userId={id} override={user.payoutMinCredits} site={site.credits} />
              </Panel>
            )}
            <RoleSummaryPanel t={t} user={user} payoutOpen={payoutOpen} />
          </div>
        </div>
        <UserNotices t={t} locale={locale} items={notices.items} total={notices.total} />
      </>
    );
  } else if (tab === 'roles') {
    const [roles, payoutOpen] = await Promise.all([userRoles(id), openPayout()]);
    const items = roleHistoryItems(roles.requests, roles.events);
    body = (
      <>
        <RolePanel t={t} user={user} payoutOpen={payoutOpen} />
        {items.length ? (
          <div className="cn-2">
            <RoleMetricsPanel t={t} locale={locale} metrics={roles.metrics} />
            <RoleHistoryPanel t={t} email={user.email} items={items} back={back} />
          </div>
        ) : (
          <>
            <RoleHistoryEmpty t={t} />
            <RoleMetricsPanel t={t} locale={locale} metrics={roles.metrics} />
          </>
        )}
      </>
    );
  } else if (tab === 'credits') {
    const entries = await userEntries(id, page, LEDGER_SIZE);
    const c = d.credits;
    const l = t.console.list;
    const pages = Math.max(1, Math.ceil(entries.total / entries.size));
    const first = entries.total ? (entries.page - 1) * entries.size + 1 : 0;
    body = (
      <>
        <DataTable
          label={t.console.list.tableRegion}
          empty={<StateCard icon="coins" title={c.empty} />}
          columns={[{ label: c.columns.item, width: 1.2 }, { label: c.columns.at, width: 0.9 }, { label: c.columns.note, width: 1.3 }, { label: c.columns.delta, width: 0.7 }]}
          rows={entries.items.map((entry) => [
            t.billing.reasons[entry.reason] ?? entry.reason,
            shortTime(entry.createdAt),
            entry.note || '—',
            `${entry.delta > 0 ? '+' : entry.delta < 0 ? '−' : ''}${n(Math.abs(entry.delta))}`,
          ])}
        />
        {entries.total > 0 && (
          <ListFooter
            range={fill(c.range, { total: n(entries.total), from: n(first), to: n(Math.min(entries.page * entries.size, entries.total)) })}
            page={entries.page}
            pages={pages}
            href={(target) => href('credits', target > 1 ? { page: target } : {})}
            labels={{ pages: l.pagination, previous: l.previous, next: l.next, page: l.pageLabel }}
            size={<span className="ui-fine">{fill(c.perPage, { n: LEDGER_SIZE })}</span>}
          />
        )}
      </>
    );
  } else if (tab === 'kyc') {
    if (official) body = officialNote;
    else {
      const [records, submissionsOpen] = await Promise.all([kycHistory(id), kycSubmissionsOpen()]);
      const k = d.kyc;
      const kp = t.consolePayouts.kyc;
      body = (
        <DataTable
          label={t.console.list.tableRegion}
          empty={<StateCard icon="shield" title={k.empty} />}
          columns={[
            { label: k.columns.identity, width: 1.2 },
            { label: k.columns.document, width: 0.8 },
            { label: k.columns.status, width: 0.7 },
            { label: k.columns.tax, width: 0.7 },
            { label: k.columns.time, width: 1.1 },
            { label: '', width: 1.3, actions: true },
          ]}
          rows={records.map((row, index) => [
            <RowTitle key="identity" sub={row.country ?? undefined}>
              {row.legalName ?? '—'}
            </RowTitle>,
            <span key="document" className="cn-users-cell">
              {row.documentKind ? t.payouts.kyc.kinds[row.documentKind] : '—'} {row.documentLast4 ? `•••• ${row.documentLast4}` : ''}
              {row.filesDeleted && <small>{kp.filesDeleted}</small>}
            </span>,
            <KycStatusTag key="status" t={t} status={row.status} />,
            <span key="tax" className="cn-users-cell">
              {row.taxForm ?? '—'}
              <small>{row.declared ? kp.declared : kp.notDeclared}</small>
            </span>,
            `${monthDay(row.createdAt)} / ${row.decidedAt ? monthDay(row.decidedAt) : '—'}${row.reviewer ? ` · ${row.reviewer}` : ''}`,
            <span key="action" className="cn-acts">
              <OpenLink href={`/admin/kyc/${row.id}?from=${back}`}>{row.status === 'pending' ? k.review : k.view}</OpenLink>
              {index === 0 && (row.status === 'verified' || row.status === 'rejected') && (
                <ReasonAction
                  endpoint={`/api/admin/kyc/${row.id}/reset`}
                  label={k.reset}
                  look="text"
                  title={k.resetTitle}
                  body={submissionsOpen ? k.resetBody : `${k.resetBody} ${k.resetClosed}`}
                  confirmLabel={k.reset}
                  danger
                  reason={{ min: ADMIN_REASON.min, max: ADMIN_REASON.max, required: true, label: d.roles.reason }}
                  errors={t.consolePayouts.errors}
                />
              )}
            </span>,
          ])}
        />
      );
    }
  } else if (tab === 'payouts') {
    if (official) body = officialNote;
    else {
      const rows = await payoutsOf(id);
      const p = d.payouts;
      body = (
        <DataTable
          label={t.console.list.tableRegion}
          empty={<StateCard icon="wallet" title={p.empty} />}
          columns={[
            { label: p.columns.amount, width: 1 },
            { label: p.columns.identity, width: 1 },
            { label: p.columns.paypal, width: 1.1 },
            { label: p.columns.status, width: 0.9 },
            { label: p.columns.review, width: 1 },
            { label: '', width: 0.5, actions: true },
          ]}
          rows={rows.map((row) => [
            `${creditsUsd(row.credits)} / ${row.paidCents !== null ? centsUsd(row.paidCents) : '—'}`,
            <span key="identity" className="cn-users-cell">
              <KycStatusTag t={t} status={row.kyc} />
              <small>{row.taxForm ?? '—'}</small>
            </span>,
            <span key="paypal" className="cn-users-clip" title={row.paypalEmail}>
              {row.paypalEmail}
            </span>,
            <span key="status" className="cn-users-cell">
              <PayoutStatusTag t={t} status={row.status} />
              <small>{monthDay(row.createdAt)}</small>
            </span>,
            [row.resolver ?? row.reviewer ?? '—', row.transferId ?? row.failureReason ?? row.reviewNote].filter(Boolean).join(' · '),
            <OpenLink key="action" href={payoutHref(row, back)}>
              {p.view}
            </OpenLink>,
          ])}
        />
      );
    }
  } else if (tab === 'purchases') {
    const [{ purchases, subscriptions }, redemptions] = await Promise.all([userPurchases(id), redemptionsOf(id)]);
    const p = d.purchases;
    const pp = t.consoleUsers.purchases;
    body =
      purchases.length + subscriptions.length + redemptions.length === 0 ? (
        <StateCard icon="wallet" title={p.empty} />
      ) : (
        <>
          {purchases.length > 0 && (
            <Panel title={p.transactions}>
              <DataTable
                label={p.transactions}
                columns={[
                  { label: p.columns.kind, width: 0.8 },
                  { label: p.columns.amount, width: 0.6 },
                  { label: p.columns.credits, width: 1.2 },
                  { label: p.columns.status, width: 0.7 },
                  { label: p.columns.time, width: 0.6 },
                  { label: '', width: 0.6, actions: true },
                ]}
                rows={purchases.map((row) => [
                  `${pp.kinds[row.kind]} × ${row.quantity}`,
                  money(row.amountMinor, row.currency),
                  `${n(row.credits)}${row.reversedCredits > 0 ? ` · ${fill(pp.reversed, { n: n(row.reversedCredits) })}` : ''}`,
                  <Badge key="status" tone={row.status === 'paid' ? 'ok' : row.status === 'refunded' ? undefined : 'err'}>
                    {pp.status[row.status]}
                  </Badge>,
                  monthDay(row.createdAt),
                  <OpenLink key="action" href={`/admin/purchases/${row.id}?from=${back}`} prefetch={false}>
                    {p.details}
                  </OpenLink>,
                ])}
              />
            </Panel>
          )}
          {subscriptions.length > 0 && (
            <Panel title={p.subscriptions}>
              <KeyValues
                items={subscriptions.map(
                  (row) =>
                    [
                      <span key="id" className="cn-users-sub">
                        <span className="cn-mono">{row.paddleSubscriptionId}</span>
                        <Badge tone={row.status === 'active' ? 'ok' : row.status === 'cancelled' ? 'warn' : undefined}>{pp.subscriptionStatus[row.status]}</Badge>
                      </span>,
                      row.currentPeriodEnd ? fill(row.status === 'active' && !row.cancelAtPeriodEnd ? p.renews : p.ends, { date: shortDay(row.currentPeriodEnd, locale) }) : '—',
                    ] as const,
                )}
              />
            </Panel>
          )}
          {redemptions.length > 0 && (
            <Panel title={p.redemptions}>
              <KeyValues
                items={redemptions.map(
                  (row) =>
                    [
                      <span key="code">
                        {monthDay(row.createdAt)} · <Link className="cn-users-link" href={`/admin/redeem-codes/${row.batchId}?tab=redemptions`}>{row.batchName}</Link> · {`····${row.last4}`}
                      </span>,
                      row.kind === 'plan' ? fill(t.redeemAdmin.detail.creditsPlan, { credits: n(row.credits), months: row.planMonths ?? 0 }) : n(row.credits),
                    ] as const,
                )}
              />
            </Panel>
          )}
        </>
      );
  } else if (tab === 'keys') {
    const keys = await listApiKeys(id);
    const a = t.apiKeys;
    const k = d.keys;
    const now = Date.now();
    body = (
      <>
        {keys.length > 0 && <Note icon="link">{k.note}</Note>}
        <DataTable
          label={t.console.list.tableRegion}
          empty={<StateCard icon="key" title={k.empty} />}
          columns={[
            { label: k.columns.name, width: 1.4 },
            { label: k.columns.key, width: 1 },
            { label: k.columns.access, width: 0.8 },
            { label: k.columns.lastUsed, width: 0.8 },
            { label: k.columns.usage, width: 1.6 },
            { label: k.columns.status, width: 0.6 },
            { label: '', width: 1, actions: true },
          ]}
          rows={keys.map((key) => {
            const status = key.revokedAt ? 'revoked' : key.expiresAt && key.expiresAt.getTime() <= now ? 'expired' : 'active';
            const expiry = key.expiresAt ? fill(status === 'expired' ? k.expired : k.expires, { date: shortDay(key.expiresAt, locale) }) : k.noExpiry;
            return [
              <RowTitle key="name" sub={expiry}>
                {key.name}
              </RowTitle>,
              <span key="key" className="cn-mono">{`re0_sk_…${key.tail}`}</span>,
              key.canWrite ? a.access.write : a.access.read,
              <span key="used" className="cn-users-cell">
                {key.lastUsedAt ? shortTime(key.lastUsedAt) : a.never}
                <small>{fill(k.created, { date: shortDay(key.createdAt, locale) })}</small>
              </span>,
              fill(k.usage, { questions: n(key.questions), spent: n(key.spent) }),
              <Badge key="status" tone={status === 'active' ? 'ok' : undefined}>
                {a.status[status]}
              </Badge>,
              status === 'revoked' ? null : <ApiKeyRevokeButton key="action" userId={user.id} userName={user.name} keyId={key.id} keyName={key.name} />,
            ];
          })}
        />
      </>
    );
  } else {
    const rees = await userRees(id);
    const answers = await consoleReeAnswers(rees.map((ree) => ree.id));
    const r = d.rees;
    const tone = { public: 'ok', unpublished: undefined, private: undefined, moderated: 'err', deleted: undefined } as const;
    /* 新建 Ree for this user, while ADMIN_CREATE_ACCOUNTS is on; a disabled account gets none. */
    const create = adminCreateAccounts() && !user.disabledAt ? <CreateReeButton userId={user.id} userName={user.name} /> : null;
    body = (
      <>
        {create && <div className="cn-acts">{create}</div>}
        <DataTable
          label={t.console.list.tableRegion}
          empty={<StateCard icon="book" title={r.empty} />}
          columns={[
            { label: r.columns.name, width: 1.5 },
            { label: r.columns.visibility, width: 0.7 },
            { label: r.columns.sources, width: 0.5 },
            { label: r.columns.fee, width: 0.6 },
            { label: r.columns.answers, width: 0.9 },
            { label: '', width: 1.1, actions: true },
          ]}
          rows={rees.map((ree) => {
            const live = reeVisibility(ree);
            const visibility = ree.deletedAt ? 'deleted' : live;
            const counts = answers.get(ree.id) ?? { others: 0, own: 0 };
            return [
              <RowTitle key="name">{ree.name}</RowTitle>,
              <Badge key="visibility" tone={tone[visibility]}>
                {r.visibility[visibility]}
              </Badge>,
              n(ree.sources),
              n(ree.queryFee),
              counts.own > 0 ? fill(r.own, { n: n(counts.others), own: n(counts.own) }) : n(counts.others),
              <ReeRowActions
                key="action"
                t={t}
                ree={{ id: ree.id, name: ree.name, slug: ree.slug, visibility: live, deleted: Boolean(ree.deletedAt) }}
                detailHref={`/admin/rees/${ree.id}?from=${back}`}
              />,
            ];
          })}
        />
      </>
    );
  }

  const big = tab === 'summary' || tab === 'keys';
  const status = <Badge tone={user.disabledAt ? 'err' : 'ok'}>{t.consoleUsers.users.status[user.disabledAt ? 'disabled' : 'active']}</Badge>;
  const role = <RoleBadge t={t} role={user.role} showNormal />;
  const sub = `${user.email} · ${user.id}`;
  return (
    <I18nScope t={t} locale={locale} names={['consoleUsers', 'consoleCreate', 'consoleRees', 'consoleBountyReview', 'consolePayouts', 'apiKeys']}>
      <ConsolePage>
        <BackLink href={from}>{listLabel(t, from)}</BackLink>
        {big ? (
          <>
            <EntityHead
              avatar={
                <span className="ui-avatar" style={{ '--c': personColor(user.email || user.name) } as CSSProperties} aria-hidden="true">
                  {personInitials(user.name || user.email)}
                </span>
              }
              title={
                <>
                  {user.name} {status} {role}
                </>
              }
              sub={sub}
            />
            <StatGrid
              columns={3}
              items={[
                {
                  label: d.stats.plan,
                  value: n(user.balances.plan),
                  note:
                    user.planActive && user.planSource === 'redeemed' && user.redeemedUntil
                      ? fill(t.redeemAdmin.user.redeemedUntil, { date: shortDay(user.redeemedUntil, locale) })
                      : user.planActive && user.subscription?.currentPeriodEnd
                        ? fill(d.stats.planUntil, { date: shortDay(user.subscription.currentPeriodEnd, locale) })
                        : d.stats.planNone,
                },
                { label: d.stats.pack, value: n(user.balances.pack), note: d.stats.packHint },
                { label: d.stats.earned, value: n(user.balances.earned), note: official ? d.stats.earnedOfficial : d.stats.earnedHint },
              ]}
            />
          </>
        ) : (
          <PageHead
            title={
              <span className="cn-users-h1">
                {user.name} {user.disabledAt && status} {role}
              </span>
            }
            lede={official ? user.email : sub}
          />
        )}
        <ConsoleTabs tabs={TABS.map((value) => ({ label: d.tabs[value], href: href(value), active: value === tab }))} label={d.tabs.label} />
        {body}
      </ConsolePage>
    </I18nScope>
  );
}

/** An amount as the mockup writes it: $10.00, whatever the reader's language. */
function money(minor: number, currency: string): string {
  return currency === 'USD' ? formatUsd(minor, 'en') : `${(minor / 100).toFixed(2)} ${currency}`;
}

/** 账号与订阅 (the mockup's user state): one line a fact. */
function Summary({
  t,
  locale,
  user,
  kyc,
  invites,
}: {
  t: Messages;
  locale: Locale;
  user: AdminUserDetail;
  /** Who invited the user and how many they invited (lib/services/invites.ts). */
  invites: Awaited<ReturnType<typeof userInvites>>;
  /** The newest `kyc_record`, whose state and tax form the summary shows. */
  kyc: { status: KycStatus; taxForm: string | null } | null;
}) {
  const d = t.consoleUsers.detail;
  const s = d.summary;
  const n = (value: number) => formatNumber(value, locale);
  const subscription = user.subscription;
  const plan = s.plan[user.membership];
  const lines: [ReactNode, ReactNode][] = [
    [s.email, user.email],
    [s.status, t.consoleUsers.users.status[user.disabledAt ? 'disabled' : 'active']],
    [s.membership, user.membership === 'active' && subscription ? `${plan} · ${subscription.status === 'active' && !subscription.cancelAtPeriodEnd ? s.renewalOn : s.renewalOff}` : plan],
    [s.period, subscription?.currentPeriodStart && subscription.currentPeriodEnd ? `${shortDay(subscription.currentPeriodStart, locale)} – ${shortDay(subscription.currentPeriodEnd, locale)}` : '—'],
    [s.kyc, user.role === 'official' ? t.consoleUsers.users.kycExempt : t.consoleUsers.users.kyc[kyc?.status ?? 'none']],
    [s.taxForm, kyc?.taxForm ?? '—'],
    [<span key="gift" title={s.welcome}>{s.gift}</span>, n(user.balances.welcome)],
    [s.code, invites.code ?? s.noCode],
    [s.provider, user.consoleOnly ? t.consoleCreate.consoleOnly : user.providerHandle ? `${d.providers[user.provider]} · ${user.providerHandle}` : d.providers[user.provider]],
    [s.joined, `${shortDay(user.createdAt, locale)} · ${user.lastLoginAt ? `${shortDay(user.lastLoginAt, locale)} ${shortTime(user.lastLoginAt).slice(-5)}` : s.never}`],
  ];
  if (user.disabledAt) lines.push([s.disabledSince, `${shortDay(user.disabledAt, locale)} ${shortTime(user.disabledAt).slice(-5)}`]);
  lines.push(
    [
      s.invites,
      <span key="invites">
        {invites.invitedBy ? (
          <Link className="cn-users-link" href={`/admin/users/${invites.invitedBy.id}`} title={`${invites.invitedBy.code} · ${formatDay(invites.invitedBy.createdAt)}`}>
            {invites.invitedBy.name}
          </Link>
        ) : (
          '—'
        )}
        {' · '}
        {fill(s.invited, { n: n(invites.invited), credits: n(invites.credits) })}
      </span>,
    ],
    [s.checkIns, n(invites.checkIns)],
    [s.debts, `${n(user.refundDebt)} · ${n(user.usageDebt)}`],
  );
  return (
    <Panel title={s.account}>
      <KeyValues items={lines} />
    </Panel>
  );
}

