/**
 * What a console export's audit record keeps of the list's filters: for each
 * export, the filters listed here, when their value is one of the choices (or
 * a real date), and whether a free-text filter was used. Nothing else from
 * the view is kept, and the request is never read. A new export needs an
 * entry here before it can be recorded (`recordExport`, lib/services/admin.ts).
 */
import {
  ACCOUNT_STATUSES,
  AMOUNT_SORTS,
  KYC_FILTERS,
  MEMBERSHIP_STATES,
  PAYOUT_HISTORY_FILTERS,
  PURCHASE_KINDS,
  PURCHASE_STATUSES,
  RECENT_PERIODS,
  REDEEM_BATCH_PHASES,
  REDEEM_CODE_FILTERS,
  REE_PIN_FILTERS,
  REE_VISIBILITY,
  SUBSCRIPTION_STATUSES,
  TIME_SORTS,
  USER_KYC_STATES,
  VERIFICATION_FILTERS,
} from '@/lib/domain/admin-lists';
import { AUDIT_ACTIONS } from '@/lib/domain/audit';
import { KNOWLEDGE_KIND_LIST } from '@/lib/domain/knowledge';
import { COST_SORTS, COST_STATUSES } from '@/lib/domain/knowledge-costs';
import { CALL_AUDIENCES, CALL_PURPOSES, CALL_SORTS, CALL_STATUSES } from '@/lib/domain/model-calls';
import { USER_ROLES } from '@/lib/domain/roles';
import { PERIODS, validReportDate } from '@/lib/domain/statistics';

type Choices = readonly string[] | 'date';

/** The finance calendar (`financeTime`), as parsed. */
const FINANCE_TIME = { period: PERIODS, date: 'date', start: 'date', end: 'date' } as const;

export const EXPORT_FILTERS = {
  users: {
    status: ['all', ...ACCOUNT_STATUSES],
    role: ['all', ...USER_ROLES],
    membership: ['all', ...MEMBERSHIP_STATES],
    kyc: ['all', ...USER_KYC_STATES],
    period: RECENT_PERIODS,
    sort: TIME_SORTS,
  },
  purchases: { status: ['all', ...PURCHASE_STATUSES], kind: ['all', ...PURCHASE_KINDS], ...FINANCE_TIME, sort: AMOUNT_SORTS },
  subscriptions: { status: ['all', ...SUBSCRIPTION_STATUSES], period: RECENT_PERIODS, sort: TIME_SORTS },
  audit: { action: ['all', ...AUDIT_ACTIONS], period: RECENT_PERIODS, sort: TIME_SORTS },
  verifications: { status: VERIFICATION_FILTERS },
  rees: { status: ['all', ...REE_VISIBILITY], pin: REE_PIN_FILTERS, sort: TIME_SORTS },
  kyc: { status: KYC_FILTERS, period: RECENT_PERIODS, sort: TIME_SORTS },
  /* The queue and the history; the queue's statuses are among the history's. */
  payouts: { status: PAYOUT_HISTORY_FILTERS, ...FINANCE_TIME, sort: AMOUNT_SORTS },
  'model-calls': { status: CALL_STATUSES, audience: ['all', ...CALL_AUDIENCES], purpose: ['all', ...CALL_PURPOSES], ...FINANCE_TIME, sort: CALL_SORTS },
  'knowledge-costs': { status: COST_STATUSES, kind: ['all', ...KNOWLEDGE_KIND_LIST], ...FINANCE_TIME, sort: COST_SORTS },
  'redeem-batches': { status: ['all', ...REDEEM_BATCH_PHASES], kind: ['all', ...PURCHASE_KINDS], period: RECENT_PERIODS, sort: TIME_SORTS },
  'redeem-codes': { status: REDEEM_CODE_FILTERS },
  'redeem-redemptions': { status: REDEEM_CODE_FILTERS },
} as const satisfies Record<string, Record<string, Choices>>;

export type ExportName = keyof typeof EXPORT_FILTERS;

/** A list's parsed view. `model` is the model calls' other free-text filter. */
export type ExportView = { readonly q: string; readonly model?: string };

export function exportFilters(name: ExportName, view: ExportView): Record<string, string | boolean> {
  const kept: Record<string, string | boolean> = {};
  const values = view as unknown as Record<string, unknown>;
  for (const [key, choices] of Object.entries(EXPORT_FILTERS[name]) as [string, Choices][]) {
    const value = values[key];
    if (typeof value !== 'string') continue;
    if (choices === 'date' ? validReportDate(value) : choices.includes(value)) kept[key] = value;
  }
  return { ...kept, searched: Boolean(view.q || view.model) };
}
