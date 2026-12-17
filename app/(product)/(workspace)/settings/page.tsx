import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { submissionClosed } from '@/lib/domain/kyc';
import { currentUser } from '@/lib/http/session';
import { githubRepositoryAccess } from '@/lib/infra/identity/github';
import { githubConnectionFor, listDomains } from '@/lib/services/connections';
import { verificationOverview } from '@/lib/services/roles';
import { serverMessages } from '@/i18n/server';
import { AccountNav, AccountPage } from '@/components/account/parts';
import { AccountForm } from '@/components/settings/account-form';
import { BillingTab } from '@/components/billing/billing-tab';
import { BalanceTab } from '@/components/billing/balance-tab';
import { RedeemCard } from '@/components/billing/redeem-card';
import { RedeemHistory } from '@/components/billing/redeem-history';
import { PayoutCard } from '@/components/payouts/payout-card';
import { Connections } from '@/components/settings/connections';
import { RoleTab } from '@/components/settings/role-tab';
import { ApiKeysTab } from '@/components/settings/api-keys-tab';
import { McpCalls } from '@/components/settings/mcp-calls';
import { appBaseUrl } from '@/lib/http/cookies';
import { listApiKeys } from '@/lib/services/api-keys';
import { kycOverview } from '@/lib/services/kyc';
import { listCalls } from '@/lib/services/mcp-calls';
import { invitePanel } from '@/lib/services/invites';
import { redemptionHistory } from '@/lib/services/redeem';
import { LIST_PAGE_SIZES } from '@/lib/constants';
import { InviteTab } from '@/components/settings/invite-tab';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.settings.title };
}

const TABS = ['account', 'role', 'connections', 'balance', 'billing', 'redeem', 'invite', 'payouts', 'api'] as const;
const OUTCOMES = ['connected', 'canceled', 'failed'] as const;

/**
 * `/settings?tab=account|role|connections|balance|billing|redeem|invite|payouts|api` (`tab=notices` now goes to `/notifications`). Connections holds GitHub and
 * the domain claims (step 2); balance holds credits and Plan / Pack; redeem a code field (`code` fills it,
 * from `/redeem`) and its history (`page`); payouts the withdrawals and their history; billing holds the
 * ledger (`activity`, reporting period, search, and pagination). `checkout` belongs to balance.
 * Role holds the verification threshold and application, notices the
 * in-app notices (step 5; `page` is the notices' parameter). API holds the
 * keys for the MCP server, how to connect a client and the keys' call
 * records. Invite holds the
 * account's invite code and the people it invited.
 */
export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = (await currentUser())!;
  const { t } = await serverMessages();
  const query = await searchParams;
  if (query.tab === 'billing' && query.checkout) {
    const legacy = new URLSearchParams({ tab: 'balance', checkout: query.checkout });
    redirect(`/settings?${legacy}`);
  }
  /* 通知 has its own page in the navigation (v5); old links and bookmarks go there. */
  if (query.tab === 'notices') redirect(query.page ? `/notifications?page=${encodeURIComponent(query.page)}` : '/notifications');
  const tab = (TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as (typeof TABS)[number]) : 'account';
  const s = t.settings;
  const nav = t.account.nav;
  return (
    <AccountPage title={t.account.title} lede={t.account.lede}>
      <div className="acct-layout">
        <AccountNav
          label={s.tabs.label}
          items={[
            { label: s.tabs.account, href: '/settings?tab=account', current: tab === 'account', icon: 'users' },
            { label: t.roles.tab, href: '/settings?tab=role', current: tab === 'role', icon: 'shield' },
            { label: s.tabs.connections, href: '/settings?tab=connections', current: tab === 'connections', icon: 'link' },
            { label: s.tabs.balance, href: '/settings?tab=balance', current: tab === 'balance', icon: 'coins' },
            { label: nav.ledger, href: '/settings?tab=billing', current: tab === 'billing', icon: 'list' },
            { label: nav.redeem, href: '/settings?tab=redeem', current: tab === 'redeem', icon: 'gift' },
            { label: t.invites.panel.tab, href: '/settings?tab=invite', current: tab === 'invite', icon: 'users' },
            { label: nav.payouts, href: '/settings?tab=payouts', current: tab === 'payouts', icon: 'wallet' },
            { label: nav.api, href: '/settings?tab=api', current: tab === 'api', icon: 'key' },
          ]}
        />
        <div className="acct-main">
          {tab === 'account' ? (
            <AccountForm
              account={{
                name: user.name,
                title: user.title,
                description: user.description,
                website: user.website,
                socialContacts: user.socialContacts,
                avatarBlob: user.avatarBlob,
                email: user.email,
                provider: user.provider,
                providerHandle: user.providerHandle,
                lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
              }}
              now={Date.now()}
            />
          ) : tab === 'connections' ? (
            <Connections
              github={await githubConnectionFor(user.id)}
              githubAccess={githubRepositoryAccess()}
              domains={(await listDomains(user.id)).map((domain) => ({ ...domain, checkedAt: domain.checkedAt?.toISOString() ?? null }))}
              outcome={(OUTCOMES as readonly string[]).includes(query.github ?? '') ? (query.github as (typeof OUTCOMES)[number]) : null}
            />
          ) : tab === 'role' ? (
            <RoleTab overview={await verificationOverview(user.id)} />
          ) : tab === 'api' ? (
            <>
              <ApiKeysTab keys={(await listApiKeys(user.id)).map(serializeKey)} mcpUrl={`${appBaseUrl()}/api/mcp`} />
              <McpCalls initial={serializeCalls(await listCalls(user.id))} />
            </>
          ) : tab === 'invite' ? (
            <InviteTab panel={await invitePanel(user.id)} identityClosed={submissionClosed(await kycOverview(user.id))} />
          ) : tab === 'balance' ? (
            <BalanceTab userId={user.id} query={query} />
          ) : tab === 'redeem' ? (
            <>
              <RedeemCard initialCode={typeof query.code === 'string' ? query.code.slice(0, 60) : ''} />
              <RedeemHistory history={await redemptionHistory(user.id, { page: pageOf(query.page), size: LIST_PAGE_SIZES[0] })} now={Date.now()} />
            </>
          ) : tab === 'payouts' ? (
            <PayoutCard userId={user.id} />
          ) : (
            <BillingTab userId={user.id} query={query} />
          )}
        </div>
      </div>
    </AccountPage>
  );
}


/** `page` as a page number, 1 when it is not one. */
function pageOf(value: string | undefined): number {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

function serializeKey(key: Awaited<ReturnType<typeof listApiKeys>>[number]) {
  return {
    ...key,
    createdAt: key.createdAt.toISOString(),
    lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
    expiresAt: key.expiresAt?.toISOString() ?? null,
    revokedAt: key.revokedAt?.toISOString() ?? null,
  };
}

function serializeCalls(page: Awaited<ReturnType<typeof listCalls>>) {
  return { ...page, items: page.items.map((call) => ({ ...call, createdAt: call.createdAt.toISOString() })) };
}
