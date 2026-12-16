/**
 * Manual payouts (rebuild-proposal.md 2.3, 8.4 step 6, prototype
 * manual-kyc.js `recordPayoutResult`, workspace.js `creatorPayoutStatus`):
 * the PayPal address and the USDT (TRC20) address, who may request what by
 * which method, the status machine and the payment an administrator
 * records. No PayPal API is called and no crypto is sent anywhere: the money
 * moves outside the system and is written down here. PayPal needs verified
 * identity; USDT does not. Every other rule applies to both.
 *
 * pending ── approve ──▶ approved ── paid ──▶ paid
 *    │                      │
 *    └─ reject ─▶ rejected  └─ failed ─▶ failed
 *
 * `pending` and `approved` hold the credits; rejection and failure release
 * them once, payment settles them. Every other status is final.
 */
import { CREDIT_USD, PAYOUT_METHODS, PAYOUT_MIN_BOUNDS, PAYOUT_TRANSFER_ID_MAX, PAYPAL_CHANGE_HOLD_DAYS, PAYPAL_EMAIL_MAX, TAX_FORMS, TRONSCAN_TX_URL, USDT_CHANGE_HOLD_DAYS } from '@/lib/constants';
import type { PayoutStatus } from '@/db/schema';
import type { KycState } from '@/lib/domain/kyc';

export type { PayoutStatus };
export type PayoutMethod = (typeof PAYOUT_METHODS)[number];
export const OPEN_PAYOUT_STATUSES = ['pending', 'approved'] as const satisfies readonly PayoutStatus[];

const DAY = 24 * 60 * 60 * 1000;
/** Ported from the old `EMAIL_SHAPE`: something, an @, a dotted domain, no blanks. */
export const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The PayPal address as stored (trimmed, lower case), or null when it cannot be one. */
export function normalizePaypalEmail(raw: unknown): string | null {
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!email || email.length > PAYPAL_EMAIL_MAX || !EMAIL_SHAPE.test(email)) return null;
  return email;
}

/**
 * Payouts wait seven days after the address changes; setting the first one
 * starts no wait (prototype `paypalModal`). `changedAt` is null until a
 * change.
 */
export function paypalHoldUntil(changedAt: Date | null | undefined): Date | null {
  return changedAt ? new Date(changedAt.getTime() + PAYPAL_CHANGE_HOLD_DAYS * DAY) : null;
}

export function paypalOnHold(changedAt: Date | null | undefined, now: Date): boolean {
  const until = paypalHoldUntil(changedAt);
  return until !== null && until.getTime() > now.getTime();
}

/** USDT payouts wait seven days after the address is set or changed, the first time too: no identity check stands behind it. */
export function usdtHoldUntil(changedAt: Date | null | undefined): Date | null {
  return changedAt ? new Date(changedAt.getTime() + USDT_CHANGE_HOLD_DAYS * DAY) : null;
}

export function usdtOnHold(changedAt: Date | null | undefined, now: Date): boolean {
  const until = usdtHoldUntil(changedAt);
  return until !== null && until.getTime() > now.getTime();
}

/** The payout method a request names; left out, PayPal (requests made before USDT existed). Null for anything else. */
export function parsePayoutMethod(raw: unknown): PayoutMethod | null {
  if (raw === undefined || raw === null || raw === '') return 'paypal';
  return (PAYOUT_METHODS as readonly unknown[]).includes(raw) ? (raw as PayoutMethod) : null;
}

/** The tax declaration a USDT request carries in place of the identity record's: a form and the tick. */
export function parseTaxDeclaration(input: { taxForm?: unknown; declared?: unknown }): { taxForm: (typeof TAX_FORMS)[number] } | { error: 'tax_form' | 'declared' } {
  if (!(TAX_FORMS as readonly unknown[]).includes(input.taxForm)) return { error: 'tax_form' };
  if (input.declared !== true) return { error: 'declared' };
  return { taxForm: input.taxForm as (typeof TAX_FORMS)[number] };
}

/** `TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t` → `TR7NHq•••gjLj6t`: enough to recognise the address, not to copy it off the screen. */
export function maskWalletAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}•••${address.slice(-6)}` : '•••';
}

/** A recorded USDT payment on Tronscan. */
export function tronscanTxUrl(hash: string): string {
  return `${TRONSCAN_TX_URL}${encodeURIComponent(hash)}`;
}

/**
 * Where a user stands (the dashboard guide and the billing card), in the
 * prototype's order: a payout in progress first, then a bounty ban that
 * stops payouts (docs/design/bounties.md §5.4), then what the method itself
 * needs: for PayPal identity, the address and its seven-day hold; for USDT
 * the address and its hold. Then the threshold, which is the same for both.
 */
export type PayoutStage =
  | 'official'
  | 'review'
  | 'payment'
  | 'bounty_banned'
  | 'identity_required'
  | 'identity_pending'
  | 'paypal'
  | 'hold'
  | 'wallet'
  | 'wallet_hold'
  | 'threshold'
  | 'eligible';

export interface PayoutStageInput {
  official: boolean;
  kyc: KycState;
  open: PayoutStatus | null;
  /** The account has a `violation` or `multi_account` bounty ban: no payout until it is lifted. */
  bountyBanned: boolean;
  paypalEmail: string | null;
  paypalChangedAt: Date | null;
  usdtAddress: string | null;
  usdtChangedAt: Date | null;
  withdrawable: number;
  /** The account's effective payout minimum: its own, or the site-wide one. */
  minimum: number;
  now: Date;
}

/** Where a user stands for one method. */
export function methodStage(input: PayoutStageInput, method: PayoutMethod): PayoutStage {
  if (input.official) return 'official';
  if (input.open === 'approved') return 'payment';
  if (input.open === 'pending') return 'review';
  if (input.bountyBanned) return 'bounty_banned';
  if (method === 'paypal') {
    if (input.kyc === 'pending') return 'identity_pending';
    if (input.kyc !== 'verified') return 'identity_required';
    if (!input.paypalEmail) return 'paypal';
    if (paypalOnHold(input.paypalChangedAt, input.now)) return 'hold';
  } else {
    if (!input.usdtAddress) return 'wallet';
    if (usdtOnHold(input.usdtChangedAt, input.now)) return 'wallet_hold';
  }
  return input.withdrawable >= input.minimum ? 'eligible' : 'threshold';
}

/** Closest to a payout first: the overall stage is the better of the two methods'. */
const STAGE_RANK: readonly PayoutStage[] = ['official', 'payment', 'review', 'bounty_banned', 'eligible', 'threshold', 'hold', 'wallet_hold', 'identity_pending', 'paypal', 'wallet', 'identity_required'];

/** Where a user stands overall: the stage of whichever method is closer to a payout. */
export function payoutStage(input: PayoutStageInput): PayoutStage {
  const stages = PAYOUT_METHODS.map((method) => methodStage(input, method));
  /* Both addresses on hold: the one that ends first is closer. */
  if (stages.includes('hold') && stages.includes('wallet_hold')) {
    const paypal = paypalHoldUntil(input.paypalChangedAt)!;
    const usdt = usdtHoldUntil(input.usdtChangedAt)!;
    return usdt.getTime() < paypal.getTime() ? 'wallet_hold' : 'hold';
  }
  return stages.reduce((best, stage) => (STAGE_RANK.indexOf(stage) < STAGE_RANK.indexOf(best) ? stage : best));
}

/** What refuses a request at a given stage; `eligible` refuses nothing. */
export const STAGE_REFUSALS: Record<Exclude<PayoutStage, 'eligible'>, string> = {
  official: 'official',
  review: 'payout_open',
  payment: 'payout_open',
  bounty_banned: 'bounty_banned',
  identity_required: 'kyc_required',
  identity_pending: 'kyc_pending',
  paypal: 'paypal_required',
  hold: 'paypal_hold',
  wallet: 'wallet_required',
  wallet_hold: 'wallet_hold',
  threshold: 'below_minimum',
};

/** Whole credits, at least the account's effective minimum, at most what the earned grants hold (default: all of it). */
export function parsePayoutCredits(raw: unknown, withdrawable: number, minimum: number): number | { error: 'amount' | 'below_minimum' | 'over_balance' } {
  const value = raw === undefined || raw === null || raw === '' ? withdrawable : typeof raw === 'string' ? Number(raw.replaceAll(',', '')) : raw;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return { error: 'amount' };
  if (value < minimum) return { error: 'below_minimum' };
  if (value > withdrawable) return { error: 'over_balance' };
  return value;
}

/** A payout minimum as an administrator enters it: a whole number within `PAYOUT_MIN_BOUNDS`, or null when it is not one. */
export function validPayoutMinimum(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= PAYOUT_MIN_BOUNDS.min && value <= PAYOUT_MIN_BOUNDS.max;
}

/** Credits as US dollars for display, two decimals with grouping: the one formatter every page uses. */
export function formatCreditsUsd(credits: number): string {
  return formatCentsUsd(credits * CREDIT_USD * 100);
}

/** The same in running text ("满 $50 可申请"): whole dollars lose their ".00" (v48), anything else keeps two decimals. */
export function formatCreditsUsdInText(credits: number): string {
  const usd = formatCreditsUsd(credits);
  return usd.endsWith('.00') ? usd.slice(0, -3) : usd;
}

export function formatCentsUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** US cents for a number of credits (1 credit = USD 0.0001); may carry a fraction of a cent. */
export function creditsToCents(credits: number): number {
  return Math.round(credits * CREDIT_USD * 100 * 1e6) / 1e6;
}

/**
 * The amount that reached the user, typed in dollars with at most two
 * decimals: more than zero and not more than requested. The fee is the
 * rest, kept in credits so it is exact for any request.
 */
export function parsePaidAmount(raw: unknown, credits: number): { paidCents: number; feeCredits: number } | { error: 'paid_amount' } {
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim().replaceAll(',', '') : '';
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return { error: 'paid_amount' };
  const paidCents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (paidCents <= 0 || paidCents * 100 > credits) return { error: 'paid_amount' };
  return { paidCents, feeCredits: credits - paidCents * 100 };
}

/** The fee shown live while the amount is typed: requested − paid, or null while the amount is invalid. */
export function liveFeeCents(raw: unknown, credits: number): number | null {
  const parsed = parsePaidAmount(raw, credits);
  return 'error' in parsed ? null : creditsToCents(parsed.feeCredits);
}

/** PayPal's transaction id, as the administrator copied it: printable, no blanks, ≤ 100. */
export function parseTransferId(raw: unknown): string | null {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value || value.length > PAYOUT_TRANSFER_ID_MAX || !/^[\x21-\x7e]+$/.test(value)) return null;
  return value;
}

export type PayoutDecision = 'approved' | 'rejected' | 'paid' | 'failed';

const NEXT: Record<PayoutStatus, readonly PayoutDecision[]> = {
  pending: ['approved', 'rejected'],
  approved: ['paid', 'failed'],
  rejected: [],
  paid: [],
  failed: [],
};

export function canMove(from: PayoutStatus, to: PayoutDecision): boolean {
  return NEXT[from].includes(to);
}

/** Rejection and failure give the credits back; approval keeps them held; payment spends them. */
export function releasesHold(to: PayoutDecision): boolean {
  return to === 'rejected' || to === 'failed';
}
