/**
 * The console's role pieces in the mockup's 管理后台 look (states user,
 * u-role, u-mk, u-rv, u-unoff, u-mkno, verif): the role card and its direct
 * changes, the current checks, the history of applications and role
 * changes, and the criteria then and now. Server components; the role
 * changes go through `ReasonAction`.
 */
import type { ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import type { Messages } from '@/i18n';
import type { Locale } from '@/i18n/locale';
import { fill, formatNumber } from '@/i18n/format';
import { shortTime } from '@/components/admin/payout-kit';
import { verificationChecks, REQUIREMENT_KEYS, type RequirementKey, type RoleMetrics, type UserRole } from '@/lib/domain/roles';
import { ROLE_REASON_MAX, ROLE_REQUIREMENTS } from '@/lib/constants';
import type { RoleEvent, VerificationRow } from '@/lib/services/roles';
import { Badge, Note, StateCard } from '@/components/ui/kit/parts';
import { DataTable, Fine, KeyValues, Panel, Row, TextAction, textActionClass } from '@/components/ui/kit/records';
import { RoleBadge } from '@/components/admin/list-kit';
import { ReasonAction } from '@/components/admin/list-client';
import '@/components/admin/cn-users.css';

/** A day as the mockup's rows write it: 11-18 (the year too when it is not this one). */
const monthDay = (value: Date) => shortTime(value).slice(0, -6);

export type VerificationStatus = VerificationRow['status'];

const STATUS_TONE = { pending: 'warn', approved: 'ok', rejected: 'err', closed: undefined } as const;

/** A request's state: 待审 amber, 已通过 green, 已拒绝 red, 已关闭 grey. */
export function VerificationStatusTag({ t, status }: { t: Messages; status: VerificationStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{t.consoleUsers.verifications.status[status]}</Badge>;
}

type RoleUser = { id: string; name: string; email: string; role: UserRole };

/**
 * 设为官方 / 取消官方 / 撤销认证 (撤销 only for a verified user), each asking
 * for a 1–500 character reason the user reads. With an open payout 设为官方
 * cannot be pressed (the endpoint refuses it too). `first` is how the first
 * of them looks: a small button on the account tab, a text action on the
 * role tab.
 */
export function RoleChangeActions({ t, user, payoutOpen, first = 'text' }: { t: Messages; user: RoleUser; payoutOpen: boolean; first?: 'secondary' | 'text' }) {
  const r = t.consoleUsers.detail.roles;
  const endpoint = `/api/admin/users/${user.id}/role`;
  const reason = { min: 1, max: ROLE_REASON_MAX, required: true, label: r.reason };
  const change = (action: 'official' | 'cancel_official' | 'revoke', look: 'secondary' | 'text') => {
    const official = action === 'official';
    const label = official ? r.makeOfficial : action === 'revoke' ? r.revoke : r.cancelOfficial;
    return (
      <ReasonAction
        key={action}
        endpoint={endpoint}
        method="PUT"
        look={look}
        label={label}
        title={official ? r.makeTitle : action === 'revoke' ? r.revokeTitle : r.cancelTitle}
        body={official ? r.officialImpact : r.normalImpact}
        danger={!official}
        triggerDanger={false}
        dialogIcon={official ? 'check' : undefined}
        confirmLabel={label}
        reason={reason}
        payload={{ action }}
        errors={r.errors}
      />
    );
  };
  const blocked = (look: 'secondary' | 'text') =>
    look === 'text' ? (
      <TextAction key="official" disabled>
        {r.makeOfficial}
      </TextAction>
    ) : (
      <button key="official" type="button" className="ui-btn is-secondary is-sm" disabled>
        {r.makeOfficial}
      </button>
    );
  const actions: ReactNode[] = [];
  if (user.role === 'official') actions.push(change('cancel_official', first));
  else actions.push(payoutOpen ? blocked(first) : change('official', first));
  if (user.role === 'verified') actions.push(change('revoke', 'text'));
  return <>{actions}</>;
}

/** 账号角色 on the account tab: who the user is, what a change does, and the changes. */
export function RoleSummaryPanel({ t, user, payoutOpen }: { t: Messages; user: RoleUser; payoutOpen: boolean }) {
  const r = t.consoleUsers.detail.roles;
  return (
    <Panel title={r.title}>
      <Fine>
        {r.who[user.role]}
        {user.role === 'official' ? r.cancelNote : r.officialNote}
        {r.changeNote}
      </Fine>
      <div className="cn-acts">
        <RoleChangeActions t={t} user={user} payoutOpen={payoutOpen} first="secondary" />
      </div>
    </Panel>
  );
}

/** 角色 on the role tab: the badge and the changes in a row, why one is closed, and the reason rule. */
export function RolePanel({ t, user, payoutOpen }: { t: Messages; user: RoleUser; payoutOpen: boolean }) {
  const r = t.consoleUsers.detail.roles;
  return (
    <Panel title={r.card}>
      <Row className="cn-users-role">
        <RoleBadge t={t} role={user.role} showNormal />
        <RoleChangeActions t={t} user={user} payoutOpen={payoutOpen} />
      </Row>
      {payoutOpen && user.role !== 'official' && (
        <Note tone="warn" role="status">
          {r.payoutOpen}
        </Note>
      )}
      {user.role === 'official' && <Fine>{r.official}</Fine>}
      <Fine>{r.reasonNote}</Fine>
    </Panel>
  );
}

const pct = (value: number) => `${Math.round(value * 1000) / 10}%`;

/** One check's figure, as the mockup writes it: 120, 2, 91%; — with no feedback yet. */
function figure(key: RequirementKey, value: number | null, locale: Locale): string {
  if (value === null) return '—';
  return key === 'helpfulRate' ? pct(value) : formatNumber(value, locale);
}

/** A check's target: 14, 1, 80%. */
function target(key: RequirementKey, locale: Locale): string {
  const value = ROLE_REQUIREMENTS[key];
  return key === 'helpfulRate' ? pct(value) : formatNumber(value, locale);
}

/** 当前指标: each check's figure against its target. */
export function RoleMetricsPanel({ t, locale, metrics }: { t: Messages; locale: Locale; metrics: RoleMetrics }) {
  const r = t.consoleUsers.detail.roles;
  return (
    <Panel title={r.checks}>
      <KeyValues items={verificationChecks(metrics).map((check) => [r.metrics[check.key], `${figure(check.key, check.value, locale)} / ${target(check.key, locale)}`] as const)} />
    </Panel>
  );
}

type HistoryItem = { at: Date; kind: 'request'; request: VerificationRow } | { at: Date; kind: 'event'; event: RoleEvent };

/** The applications and role changes, newest first. */
export function roleHistoryItems(requests: VerificationRow[], events: RoleEvent[]): HistoryItem[] {
  return [
    ...requests.map((request) => ({ at: request.createdAt, kind: 'request' as const, request })),
    ...events.map((event) => ({ at: event.at, kind: 'event' as const, event })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
}

/**
 * 申请与角色记录: each application (to its review page, with the review note)
 * and each direct role change (with its reason and who made it); with any
 * application, the way to them all in the queue.
 */
export function RoleHistoryPanel({ t, email, items, back }: { t: Messages; email: string; items: HistoryItem[]; /** The encoded URL of the page, for the application links' `from`. */ back: string }) {
  const r = t.consoleUsers.detail.roles;
  const v = t.consoleUsers.verifications;
  return (
    <Panel
      title={r.history}
      actions={
        items.some((item) => item.kind === 'request') && (
          <Link className={textActionClass()} href={`/admin/verifications?status=all&q=${encodeURIComponent(email)}`}>
            {r.viewRequests}
          </Link>
        )
      }
    >
      <KeyValues
        items={items.map((item) =>
          item.kind === 'request'
            ? ([
                <span key="k" className="cn-users-hk">
                  <Link className="cn-users-hl" href={`/admin/verifications/${item.request.id}?from=${back}`}>
                    {monthDay(item.request.createdAt)} · {fill(r.request, { status: v.status[item.request.status] })}
                  </Link>
                  {item.request.rejectedReason && <small>{item.request.rejectedReason}</small>}
                </span>,
                item.request.closedByRoleChange ? r.system : item.request.decidedAt ? monthDay(item.request.decidedAt) : '—',
              ] as const)
            : ([
                <span key="k" className="cn-users-hk">
                  {monthDay(item.event.at)} · {fill(r.change, { from: t.console.roles[item.event.from], to: t.console.roles[item.event.to] })}
                  {item.event.reason && <small>{item.event.reason}</small>}
                </span>,
                item.event.administrator ?? '—',
              ] as const),
        )}
      />
    </Panel>
  );
}

/** Nothing applied for and no role changed yet (the mockup's u-role0). */
export function RoleHistoryEmpty({ t }: { t: Messages }) {
  return <StateCard icon="shield" title={t.consoleUsers.detail.roles.noHistory} />;
}

/** 条件 on a request: each criterion, then and now, ✓ when met. */
export function CriteriaTable({ t, locale, submitted, current }: { t: Messages; locale: Locale; submitted: RoleMetrics; current: RoleMetrics }) {
  const d = t.consoleUsers.verifications.detail;
  const then = verificationChecks(submitted);
  const now = verificationChecks(current);
  const cell = (check: (typeof then)[number]) => `${check.passed ? '✓' : '✗'} ${figure(check.key, check.value, locale)}`;
  return (
    <DataTable
      label={d.criteria}
      columns={[{ label: d.columns.criterion, width: 2 }, { label: d.columns.submitted, width: 0.7 }, { label: d.columns.current, width: 0.7 }]}
      rows={REQUIREMENT_KEYS.map((key, index) => [criterion(t, key), cell(then[index]!), cell(now[index]!)])}
    />
  );
}

/** A criterion in words, with its target: 注册满 14 天. `short` for the queue's line. */
export function criterion(t: Messages, key: RequirementKey, short = false): string {
  const value = ROLE_REQUIREMENTS[key];
  const words = short ? t.consoleUsers.verifications.short : t.consoleUsers.verifications.criteria;
  return fill(words[key], { n: key === 'helpfulRate' ? Math.round(value * 100) : value });
}
