/**
 * The console's list endpoints and their exports share one shape: parse the
 * view from the query, answer `{items, total, page, size}` -- or, with
 * `?format=csv`, every row the same filters match (8.2 "后台 CSV").
 */
import { NextResponse } from 'next/server';
import { CREDIT_USD } from '@/lib/constants';
import { toCsv } from '@/lib/domain/csv';
import type { ExportName, ExportView } from '@/lib/domain/export-filters';
import { codeState } from '@/lib/domain/redeem';
import type { ListResult } from '@/lib/domain/list';
import { reportingTime } from '@/lib/domain/statistics';
import { fail, json } from '@/lib/http/respond';
import { AdminInputError, recordExport } from '@/lib/services/admin';
import type { CostRunRow } from '@/lib/services/admin-knowledge-costs';
import type { ModelCallDetail } from '@/lib/services/admin-model-calls';
import type { AdminReeRow } from '@/lib/services/admin-rees';
import type { AdminUserRow } from '@/lib/services/admin-users';
import type { AuditRow } from '@/lib/services/admin-audit';
import type { PurchaseRow, SubscriptionRow } from '@/lib/services/admin-purchases';
import type { VerificationListItem } from '@/lib/services/roles';
import type { KycListItem } from '@/lib/services/kyc';
import type { PayoutListItem } from '@/lib/services/payouts';
import type { BatchSummary, CodeExportRow, RedemptionRow } from '@/lib/services/admin-redeem';

export function csvResponse(name: ExportName, headers: readonly string[], rows: readonly (readonly unknown[])[]): NextResponse {
  return new NextResponse(toCsv(headers, rows), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="re0-${name}-${new Date().toISOString().slice(0, 10)}.csv"`,
      'cache-control': 'no-store',
    },
  });
}

export function wantsCsv(request: Request): boolean {
  return new URL(request.url).searchParams.get('format') === 'csv';
}

/** The most rows one export may carry; past it the console asks for narrower filters. */
export const CSV_MAX_ROWS = 50_000;

/**
 * A list endpoint: a JSON page, or the full filtered export. An export is
 * counted first, capped, and audited (`admin.export`) before the file is
 * sent, since exports carry KYC names and PayPal addresses. `view` is the
 * parsed view `load` reads; the record keeps only what `exportFilters`
 * allows of it, and nothing of the request.
 */
export async function listOrCsv<T>(
  request: Request,
  administrator: { id: string },
  load: (all: boolean) => Promise<ListResult<T>>,
  csv: { name: ExportName; headers: readonly string[]; row: (item: T) => readonly unknown[] },
  view: ExportView,
): Promise<NextResponse> {
  if (wantsCsv(request)) {
    const { total } = await load(false);
    if (total > CSV_MAX_ROWS) return fail('export_too_large', 413, { total, max: CSV_MAX_ROWS });
    const { items } = await load(true);
    await recordExport(administrator.id, csv.name, items.length, view);
    return csvResponse(csv.name, csv.headers, items.map(csv.row));
  }
  return json(await load(false));
}

const STATUS: Record<string, number> = {
  not_found: 404,
  stale: 409,
  job_running: 409,
  payout_pending: 409,
  email_taken: 409,
  self: 409,
  owner: 409,
  owner_only: 403,
  /* Step 6: the user's state forbids it now. */
  official: 409,
  disabled: 409,
  kyc_required: 409,
  kyc_pending: 409,
  transfer_used: 409,
  debt_open: 409,
  bounty_banned: 409,
  reward_clawed_back: 409,
  /* Redeem codes. */
  custom_code_taken: 409,
  sealed: 409,
  /* Bounties: the bounty's state forbids it now (docs/design/bounties.md §9, Q24). */
  unauthorized: 401,
  wrong_status: 409,
  bounty_closed: 409,
  questions_locked: 409,
  questions_incomplete: 409,
  over_budget: 409,
  places_below_taken: 409,
  reward_lowered: 409,
  fee_lowered: 409,
  deadline_earlier: 409,
  runs_tightened: 409,
  pass_rule_changed: 409,
  keep_public_changed: 409,
  language_changed: 409,
  deadline_past: 409,
  variants_unavailable: 502,
  /* A trial run (bounty-runs.ts `startTrialRun`). */
  ree_not_found: 404,
  ree_not_ready: 409,
  ree_private: 409,
  no_questions: 409,
  trial_running: 409,
  /* Review, appeals, payouts and takedowns (docs/design/bounties.md §4, §5, §9). */
  ree_not_public: 409,
  banned: 409,
  staff: 409,
  places_full: 409,
  entry_left: 409,
  person_has_other_entry: 409,
  ree_in_other_bounty: 409,
  ree_gone: 409,
  category_required: 422,
  confirm_required: 422,
  /* The console's 新建用户 and 新建 Ree (lib/services/admin-create.ts). */
  account_exists: 409,
  account_disabled: 409,
  github_changed: 409,
  github_not_found: 404,
  github_not_user: 422,
  github_unavailable: 502,
  github_token_rejected: 502,
};

/** An `AdminInputError` as the response the console expects; anything else is rethrown. */
export function adminFailure(error: unknown): NextResponse {
  if (error instanceof AdminInputError) return fail(error.code, STATUS[error.code] ?? 422);
  throw error;
}

const time = (value: Date | null | undefined) => reportingTime(value);

export const USERS_CSV = {
  name: 'users' as const,
  headers: ['ID', 'Name', 'Email', 'Role', 'Status', 'Membership', 'Plan', 'Pack', 'Earned', 'Welcome', 'KYC', 'Created (UTC+8)', 'Last sign-in (UTC+8)', 'Sign-in'],
  /* Sign-in: github, google, or console-only for an account the console made that nobody can sign in to. */
  row: (u: AdminUserRow) => [u.id, u.name, u.email, u.role, u.status, u.membership, u.plan, u.pack, u.earned, u.welcome, u.kyc, time(u.createdAt), time(u.lastLoginAt), u.signIn === 'console' ? 'console-only' : u.signIn],
};

export const PURCHASES_CSV = {
  name: 'purchases' as const,
  headers: ['ID', 'Name', 'Email', 'Type', 'Quantity', 'Amount', 'Currency', 'Credits', 'Reversed credits', 'Status', 'Paddle transaction', 'Created (UTC+8)'],
  row: (p: PurchaseRow) => [p.id, p.name, p.email, p.kind, p.quantity, (p.amountMinor / 100).toFixed(2), p.currency, p.credits, p.reversedCredits, p.status, p.paddleTransactionId, time(p.createdAt)],
};

export const SUBSCRIPTIONS_CSV = {
  name: 'subscriptions' as const,
  headers: ['ID', 'Name', 'Email', 'Status', 'Renewal', 'Period start (UTC+8)', 'Period end (UTC+8)', 'Plan remaining', 'Paddle subscription', 'Created (UTC+8)'],
  row: (s: SubscriptionRow) => [
    s.id,
    s.name,
    s.email,
    s.status,
    s.status === 'active' && !s.cancelAtPeriodEnd ? 'on' : 'off',
    time(s.currentPeriodStart),
    time(s.currentPeriodEnd),
    s.planRemaining,
    s.paddleSubscriptionId,
    time(s.createdAt),
  ],
};

export const AUDIT_CSV = {
  name: 'audit' as const,
  headers: ['ID', 'Time (UTC+8)', 'Administrator', 'Action', 'Target', 'Before', 'After'],
  row: (a: AuditRow) => [a.id, time(a.createdAt), a.administrator ?? '', a.action, a.target ?? '', a.before ?? null, a.after ?? null],
};

export const VERIFICATIONS_CSV = {
  name: 'verifications' as const,
  headers: ['ID', 'Name', 'Email', 'Status', 'Requirements met', 'Statement', 'Links', 'Reviewer', 'Reason', 'Submitted (UTC+8)', 'Decided (UTC+8)'],
  row: (v: VerificationListItem) => [v.id, v.name, v.email, v.status, `${v.passed}/5`, v.statement, v.links.join(' '), v.reviewer ?? '', v.rejectedReason ?? '', time(v.createdAt), time(v.decidedAt)],
};

export const REES_CSV = {
  name: 'rees' as const,
  headers: ['ID', 'Name', 'Slug', 'Visibility', 'Owner', 'Owner email', 'Owner role', 'Query fee', 'Sources', 'Ready sources', 'Moderation reason', 'Pin', 'Created (UTC+8)'],
  row: (r: AdminReeRow) => [r.id, r.name, r.slug, r.visibility, r.ownerName, r.ownerEmail, r.ownerRole, r.queryFee, r.sources, r.readySources, r.moderatedReason ?? '', r.pinOrder ?? '', time(r.createdAt)],
};

export const KYC_CSV = {
  name: 'kyc' as const,
  headers: ['ID', 'User ID', 'Name', 'Email', 'Status', 'Document', 'Tax form', 'Declared', 'Reviewer', 'Reason', 'Originals deleted', 'Submitted (UTC+8)', 'Decided (UTC+8)', 'Reset (UTC+8)'],
  row: (k: KycListItem) => [
    k.id,
    k.userId,
    k.name,
    k.email,
    k.status,
    k.documentKind ?? '',
    k.taxForm ?? '',
    k.declared ? 'yes' : 'no',
    k.reviewer ?? (k.expired ? 'system' : ''),
    k.reason ?? (k.expired ? 'not reviewed within 30 days' : ''),
    k.filesDeleted ? 'yes' : 'no',
    time(k.createdAt),
    time(k.decidedAt),
    time(k.resetAt),
  ],
};

const dollars = (credits: number | null) => (credits === null ? '' : (credits * CREDIT_USD).toFixed(4));

export const PAYOUTS_CSV = {
  name: 'payouts' as const,
  headers: ['ID', 'User ID', 'Name', 'Email', 'Status', 'Credits', 'Requested USD', 'Net paid USD', 'Fee USD', 'Method', 'PayPal email', 'USDT network', 'USDT address', 'Transfer ID', 'Tx hash', 'Tax form', 'Reviewer', 'Review note', 'Paid / failed by', 'Failure reason', 'Requested (UTC+8)', 'Reviewed (UTC+8)', 'Resolved (UTC+8)'],
  row: (p: PayoutListItem) => [
    p.id,
    p.userId,
    p.name,
    p.email,
    p.status,
    p.credits,
    dollars(p.credits),
    p.paidCents === null ? '' : (p.paidCents / 100).toFixed(2),
    dollars(p.feeCredits),
    p.method,
    p.paypalEmail ?? '',
    p.network ?? '',
    p.walletAddress ?? '',
    p.transferId ?? '',
    p.txHash ?? '',
    p.taxForm ?? '',
    p.reviewer ?? '',
    p.reviewNote ?? '',
    p.resolver ?? '',
    p.failureReason ?? '',
    time(p.createdAt),
    time(p.reviewedAt),
    time(p.resolvedAt),
  ],
};

export const MODEL_CALLS_CSV = {
  name: 'model-calls' as const,
  headers: ['ID', 'Time (UTC+8)', 'Model', 'Configuration', 'User ID', 'User', 'Email', 'Audience', 'Purpose', 'Status', 'Duration ms', 'Input tokens', 'Output tokens', 'Usage known', 'Cost USD', 'Cost basis', 'Input USD/token', 'Output USD/token', 'Price source', 'Price revision', 'Endpoint', 'Provider request ID', 'Error code'],
  row: (r: ModelCallDetail) => [r.id, time(r.createdAt), r.model, r.configName, r.userId, r.userName, r.userEmail, r.audience, r.purpose, r.status, r.durationMs, r.inputTokens, r.outputTokens, r.usageKnown, r.costUsd, r.costBasis, r.rate?.usdPerUnit, r.rate?.outputUsdPerUnit, r.rate?.source, r.priceRevision, r.endpoint, r.requestId, r.errorCode],
};

export const KNOWLEDGE_COSTS_CSV = {
  name: 'knowledge-costs' as const,
  headers: ['Record ID', 'Run ID', 'Source ID', 'Source', 'Ree', 'User', 'Email', 'Kind', 'Status', 'Known supplier USD', 'Complete supplier USD', 'Net credits', 'Returned credits', 'Held credits', 'Calls', 'Unresolved calls', 'Metered', 'Reserved (UTC+8)', 'Closed (UTC+8)', 'Supplier receipts'],
  row: (r: CostRunRow) => [r.id, r.runId, r.knowledgeId, r.title, r.reeName, r.name, r.email, r.kind, r.status, r.knownCostUsd, r.costUsd, r.chargedCredits, r.refundedCredits, r.heldCredits, r.calls, r.unresolved, r.metered, time(r.createdAt), time(r.closedAt), r.charges],
};

/* Redeem codes (docs/design/redeem-codes.md 3.5): target and limits spelled out, times in UTC+8. */
const redeemTarget = (kind: 'plan' | 'pack', planMonths: number | null, packQuantity: number | null) =>
  kind === 'plan' ? `Plan ${planMonths} month(s)` : `Pack x${packQuantity}`;

export const REDEEM_BATCHES_CSV = {
  name: 'redeem-batches' as const,
  headers: ['ID', 'Name', 'Kind', 'Target', 'Credits', 'Codes', 'Uses per code', 'Uses per user', 'Redemptions', 'Status', 'Starts (UTC+8)', 'Expires (UTC+8)', 'Created by', 'Created (UTC+8)', 'Note'],
  row: (b: BatchSummary) => [
    b.id,
    b.name,
    b.kind,
    redeemTarget(b.kind, b.planMonths, b.packQuantity),
    b.credits,
    b.codeCount,
    b.maxRedemptions ?? 'unlimited',
    b.perUserLimit,
    b.redemptionCount,
    b.phase,
    time(b.startsAt),
    time(b.expiresAt),
    b.createdByName ?? '',
    time(b.createdAt),
    b.note ?? '',
  ],
};

export function redeemCodesCsv(batch: BatchSummary) {
  return {
    name: 'redeem-codes' as const,
    headers: ['Code', 'Batch', 'Kind', 'Target', 'Credits', 'Uses per code', 'Redemptions', 'Code status', 'Batch status', 'Starts (UTC+8)', 'Expires (UTC+8)'],
    row: (c: CodeExportRow) => [
      c.code,
      batch.name,
      batch.kind,
      redeemTarget(batch.kind, batch.planMonths, batch.packQuantity),
      batch.credits,
      c.maxRedemptions ?? 'unlimited',
      c.redemptionCount,
      codeState(c),
      batch.phase,
      time(batch.startsAt),
      time(batch.expiresAt),
    ],
  };
}

export function redeemRedemptionsCsv(batch: BatchSummary) {
  return {
    name: 'redeem-redemptions' as const,
    headers: ['Redeemed (UTC+8)', 'User email', 'User ID', 'Code (last 4)', 'Batch', 'Kind', 'Credits', 'Plan starts (UTC+8)', 'Plan ends (UTC+8)'],
    row: (r: RedemptionRow) => [time(r.createdAt), r.email, r.userId, r.last4, batch.name, r.kind, r.credits, time(r.planStartsAt), time(r.planEndsAt)],
  };
}
