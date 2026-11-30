/**
 * Every console export, by its route file. tests/unit/export-filters.test.ts
 * fails when a route can export and is not here;
 * tests/integration/export-records.test.ts runs each one. `filters` are
 * choices the export records, other than the defaults.
 */
import type { ExportName } from '@/lib/domain/export-filters';

export interface ConsoleExport {
  route: string;
  name: ExportName;
  /** Its own action and target; the others are `admin.export` on the list's name. */
  action?: 'redeem.batch.export';
  /** Needed to reach this export. */
  reach?: Record<string, string>;
  filters: Record<string, string>;
}

const CUSTOM = { period: 'custom', start: '2026-01-02', end: '2026-01-20' };

export const CONSOLE_EXPORTS: ConsoleExport[] = [
  { route: 'audit', name: 'audit', filters: { action: 'admin.login', period: '30', sort: 'oldest' } },
  { route: 'knowledge-costs', name: 'knowledge-costs', filters: { status: 'failed', kind: 'audio', sort: 'cost-high', ...CUSTOM } },
  { route: 'kyc', name: 'kyc', filters: { status: 'pending', period: '7', sort: 'newest' } },
  { route: 'model-calls', name: 'model-calls', filters: { status: 'failed', audience: 'plan', purpose: 'answer', sort: 'cost-low', ...CUSTOM } },
  { route: 'payouts', name: 'payouts', filters: { status: 'approved', sort: 'amount-high', ...CUSTOM } },
  { route: 'payouts/history', name: 'payouts', filters: { status: 'paid', sort: 'amount-low', period: 'month', date: '2026-01-15' } },
  { route: 'purchases', name: 'purchases', filters: { status: 'refunded', kind: 'pack', sort: 'amount-low', ...CUSTOM } },
  { route: 'purchases', name: 'subscriptions', reach: { tab: 'subscriptions' }, filters: { status: 'cancelled', period: '90', sort: 'oldest' } },
  { route: 'subscriptions', name: 'subscriptions', filters: { status: 'expired', period: '7', sort: 'oldest' } },
  { route: 'redeem-batches', name: 'redeem-batches', filters: { status: 'scheduled', kind: 'plan', period: '30', sort: 'oldest' } },
  { route: 'redeem-batches/[id]/codes', name: 'redeem-codes', action: 'redeem.batch.export', filters: { status: 'used_up' } },
  { route: 'redeem-batches/[id]/redemptions', name: 'redeem-redemptions', filters: { status: 'available' } },
  { route: 'rees', name: 'rees', filters: { status: 'private', pin: 'pinned', sort: 'oldest' } },
  { route: 'users', name: 'users', filters: { status: 'disabled', role: 'official', membership: 'expired', kyc: 'verified', period: '30', sort: 'oldest' } },
  { route: 'verifications', name: 'verifications', filters: { status: 'rejected' } },
];
