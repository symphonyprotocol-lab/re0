import type { Metadata } from 'next';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { requireAdministrator } from '@/lib/http/admin';
import { TASK_KINDS } from '@/lib/domain/invites';
import { inviteOverview } from '@/lib/services/invites';
import { welcomeCredits } from '@/lib/services/signup-reward';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { fill, formatDay, formatNumber } from '@/i18n/format';
import { ConsolePage } from '@/components/admin/console-topbar';
import { Person, RecordsTable, SummaryCards, Subline } from '@/components/admin/list-kit';
import { StateCard } from '@/components/ui/kit/parts';
import { Panel } from '@/components/ui/kit/records';
import { InvitesForm } from '@/components/admin/invites-form';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.invites.admin.title };
}

/** Tasks still paid today; the retired ones show only once someone was paid for them. */
const LIVE_TASKS = new Set<string>(['first_ree', 'first_post', 'first_helpful']);

/**
 * `/admin/invites` (the mockup's 邀请与任务; docs/design/invitations.md): the
 * invitation, starter task and check-in settings, the withdrawable quota's
 * use, rewards paid of each kind, check-ins, the leading inviters and the
 * latest invitations.
 */
export default async function InvitesPage() {
  const administrator = await requireAdministrator();
  const [{ t, locale }, overview, welcome] = await Promise.all([serverMessages(), inviteOverview(administrator), welcomeCredits()]);
  const a = t.invites.admin;
  const n = (value: number) => formatNumber(value, locale);
  /** Large sums shortened as the mockup does ("12.3M"); the exact figure is on hover. */
  const short = (value: number) => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  const taskCredits = overview.tasks.reduce((sum, row) => sum + row.credits, 0);
  const table = t.console.list.tableRegion;
  const tasks = TASK_KINDS.map((task) => ({ task, row: overview.tasks.find((entry) => entry.task === task) })).filter(({ task, row }) => LIVE_TASKS.has(task) || (row?.accounts ?? 0) > 0);
  return (
    <I18nScope t={t} locale={locale} names={['invites.admin']}>
      <ConsolePage>
        <InvitesForm
          initial={overview.settings}
          welcomeCredits={welcome.credits}
          summary={
            <SummaryCards
              items={[
                { label: a.cards.state, value: a.states[overview.state] },
                { label: a.cards.quota, value: fill(a.cards.quotaOf, { n: n(overview.withdrawableUsed), quota: n(overview.settings.withdrawableInvites) }) },
                { label: a.cards.attributed, value: n(overview.attributed) },
                { label: a.cards.capped, value: n(overview.invitersCapped) },
                { label: a.cards.withdrawable, value: n(overview.creditsWithdrawable) },
                { label: a.cards.gift, value: n(overview.creditsGift) },
                { label: a.cards.tasks, value: n(taskCredits) },
                {
                  label: a.cards.checkIns,
                  value: fill(a.cards.checkInsOf, { n: n(overview.checkIns.count), credits: short(overview.checkIns.credits) }),
                  title: fill(a.cards.checkInsOf, { n: n(overview.checkIns.count), credits: n(overview.checkIns.credits) }),
                },
              ]}
            />
          }
        />
        <div className="cn-2">
          <Panel title={a.tasks.title}>
            <RecordsTable
              label={table}
              empty={a.inviters.empty}
              widths={[1.6, 0.8, 1]}
              head={[a.tasks.task, a.tasks.accounts, a.tasks.credits]}
              rows={tasks.map(({ task, row }) => [a.taskNames[task], n(row?.accounts ?? 0), n(row?.credits ?? 0)])}
            />
          </Panel>
          <Panel title={a.inviters.title}>
            {overview.inviters.length ? (
              <RecordsTable
                label={table}
                empty={a.inviters.empty}
                widths={[1.4, 0.6, 0.9, 0.9]}
                head={[a.inviters.user, a.inviters.invited, a.inviters.split, a.inviters.credits]}
                rows={overview.inviters.map((row) => [
                  <Person key="user" name={row.name} email={row.email} href={`/admin/users/${row.id}`} />,
                  n(row.invited),
                  `${n(row.withdrawable)} / ${n(row.gift)}`,
                  n(row.credits),
                ])}
              />
            ) : (
              <StateCard icon="users" title={a.inviters.empty} />
            )}
          </Panel>
        </div>
        <Panel title={a.recent.title}>
          {overview.recent.length ? (
            <RecordsTable
              label={table}
              empty={a.recent.empty}
              widths={[1.2, 1, 1, 1.4, 0.9]}
              head={[a.recent.invitee, a.recent.inviter, a.recent.code, a.recent.reward, a.recent.time]}
              rows={overview.recent.map((row) => [
                <Person key="invitee" name={row.inviteeName} href={`/admin/users/${row.inviteeId}`} />,
                <Link key="inviter" className="cn-name" href={`/admin/users/${row.inviterId}`}>
                  {row.inviterName}
                </Link>,
                row.code,
                <span key="reward">
                  {row.rewardCredits > 0 ? `${n(row.rewardCredits)} · ${a.kinds[row.withdrawable ? 'withdrawable' : 'gift']}` : n(row.rewardCredits)}
                  {row.giftReason && <Subline>{a.giftReasons[row.giftReason]}</Subline>}
                </span>,
                formatDay(row.createdAt),
              ])}
            />
          ) : (
            <StateCard icon="users" title={a.recent.empty} />
          )}
        </Panel>
      </ConsolePage>
    </I18nScope>
  );
}
