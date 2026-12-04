/**
 * Audit rows as the console shows them in three places (the audit log, the
 * overview's recent actions, a Ree's management log): time in UTC+8, who,
 * the action, the target, and a link to the change. Read-only.
 */
import type { Messages, Locale } from '@/i18n';
import { Clip, OpenLink, RecordsTable } from '@/components/admin/list-kit';
import { stamp } from '@/components/admin/govern-kit';

export interface AuditLine {
  id: string;
  action: string;
  target: string | null;
  administrator: string | null;
  createdAt: Date | string;
}

export function actionLabel(t: Messages, action: string): string {
  return (t.console.actions as Record<string, string>)[action] ?? action;
}

/** Where an audit target lives in the console, by the action's family. */
export function auditTargetHref(action: string, target: string | null): string | null {
  if (!target || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target)) return null;
  if (action.startsWith('user.') || action.startsWith('verification.')) return `/admin/users/${target}`;
  if (action.startsWith('ree.')) return `/admin/rees/${target}`;
  if (action.startsWith('kyc.')) return `/admin/kyc/${target}`;
  if (action.startsWith('purchase.')) return `/admin/purchases/${target}`;
  if (action.startsWith('payout.')) return `/admin/payouts/${target}`;
  if (action.startsWith('firecrawl.key.')) return '/admin/firecrawl';
  if (action.startsWith('rate_limit.exempt.')) return `/admin/users/${target}`;
  if (action === 'admin.create' || action === 'admin.enrol' || action === 'admin.disable' || action === 'admin.invite.reissue' || action === 'admin.login.locked') return '/admin/administrators';
  if (action.startsWith('admin.recovery.')) return '/admin/administrators';
  return null;
}

/**
 * The audit rows as a table. `compact` (the default) is used by the
 * overview's recent actions and a Ree's management log: the action's label,
 * the target, and 查看变更. `records` is the audit log's own (the mockup's
 * audit): the action's code, the target, and 看改动; an empty list shows
 * the console's empty card.
 */
export function AuditTable({ t, rows, from, variant = 'compact' }: { t: Messages; /** Kept for callers; times are UTC+8 in either language. */ locale?: Locale; rows: AuditLine[]; from?: string; variant?: 'compact' | 'records' }) {
  const a = t.consoleRees.audit;
  const l = t.console.list;
  const back = from ? `?from=${encodeURIComponent(from)}` : '';
  const records = variant === 'records';
  return (
    <RecordsTable
      actions
      t={records ? t : undefined}
      label={l.tableRegion}
      empty={records ? l.emptyBody : l.empty}
      widths={records ? [0.8, 0.7, 1.4, 1.2, 0.7] : [0.8, 0.8, 1.2, 1.2, 0.7]}
      head={[a.columns.time, a.columns.administrator, a.columns.action, a.columns.target, a.columns.details]}
      rows={rows.map((row) => [
        stamp(row.createdAt),
        <Clip key="admin" value={row.administrator ?? a.system} />,
        records ? (
          <span key="action" className="cn-mono" title={actionLabel(t, row.action)}>
            {row.action}
          </span>
        ) : (
          <span key="action" title={row.action}>
            {actionLabel(t, row.action)}
          </span>
        ),
        records ? <Clip key="target" value={row.target} /> : <Clip key="target" value={row.target} className="cn-mono" />,
        <OpenLink key="view" href={`/admin/audit/${row.id}${back}`}>
          {records ? a.view : a.viewLog}
        </OpenLink>,
      ])}
    />
  );
}
