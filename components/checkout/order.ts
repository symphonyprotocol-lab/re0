import type { Messages } from '@/i18n';
import { fill, formatNumber, formatUsd } from '@/i18n/format';
import type { PriceView } from '@/lib/domain/pricing';
import { DEFAULT_EARNED_SETTINGS, maxDeductionMinor } from '@/lib/domain/earned';

/*
 * What the checkout page works out and sends, as plain functions: the
 * panel (checkout-panel.tsx) keeps the state and calls these, and
 * tests/unit/checkout-order.test.ts runs them. The server prices the order
 * and checks everything again.
 */

/** Earned credits that may pay part or all of an order, and the console's rules for it. */
export interface EarnedOffer {
  deductible: number;
  creditsPerCent: number;
  maxPercent: number;
  minChargeMinor: number;
  maturing?: number;
}

export interface Totals {
  subtotal: number;
  /** The most Earned may pay, in cents. */
  maxEarnedMinor: number;
  /** What Earned pays, in cents, and in credits. */
  earnedMinor: number;
  earnedCredits: number;
  /** The amount was lowered to leave at least Paddle's minimum. */
  adjusted: boolean;
  payMinor: number;
  paidByEarned: boolean;
}

/** Earned credits toward an order (docs/design/earned-credits.md): whole cents, at most the console's share, leaving 0 or Paddle's minimum. */
export function orderTotals({ price, quantity, earned, useEarned, input }: { price: Pick<PriceView, 'effectivePriceMinor'>; quantity: number; earned: EarnedOffer | null; useEarned: boolean; input: string }): Totals {
  const subtotal = price.effectivePriceMinor * quantity;
  const rules = earned
    ? { ...DEFAULT_EARNED_SETTINGS, deductEnabled: true, deductCreditsPerCent: earned.creditsPerCent, deductMaxPercent: earned.maxPercent, deductMinChargeMinor: earned.minChargeMinor }
    : null;
  const maxEarnedMinor = rules && earned ? maxDeductionMinor(subtotal, earned.deductible, rules) : 0;
  const typedMinor = Math.round(Number(input || '0') * 100);
  let earnedMinor = useEarned && Number.isFinite(typedMinor) ? Math.min(Math.max(typedMinor, 0), maxEarnedMinor) : 0;
  const adjusted = rules !== null && earnedMinor > 0 && subtotal - earnedMinor > 0 && subtotal - earnedMinor < rules.deductMinChargeMinor;
  if (adjusted && rules) earnedMinor = Math.max(0, subtotal - rules.deductMinChargeMinor);
  const payMinor = subtotal - earnedMinor;
  return { subtotal, maxEarnedMinor, earnedMinor, earnedCredits: earned ? earnedMinor * earned.creditsPerCent : 0, adjusted, payMinor, paidByEarned: earnedMinor > 0 && payMinor === 0 };
}

/**
 * The consent's words for the order as it stands. A Plan that Earned pays in
 * full is one month that does not renew; one Earned pays part of has that
 * taken off its first charge only, and Paddle renews it at the full price.
 * Both name the Earned credits taken now.
 */
export function consentText(kind: 'plan' | 'pack', totals: Totals, c: Messages['site']['checkout'], locale: 'zh' | 'en'): string {
  if (kind === 'pack') return c.consentPack;
  if (totals.earnedMinor === 0) return c.consentPlan;
  const values = { credits: formatNumber(totals.earnedCredits, locale), usd: formatUsd(totals.earnedMinor, locale), pay: formatUsd(totals.payMinor, locale) };
  return fill(totals.paidByEarned ? c.consentPlanEarned : c.consentPlanPart, values);
}

/** The consent box and the words on screen when it was last ticked or cleared. */
export interface ConsentTick {
  ticked: boolean;
  words: string;
}

/** The box with the words now on screen: unchanged while they stay the same, cleared when they change, and still clear if they change back. */
export function consentTick(tick: ConsentTick, words: string): ConsentTick {
  return tick.words === words ? tick : { ticked: false, words };
}

/** The body of `POST /api/billing/checkout`. Earned credits are named only when they pay something, with the rate the page showed. */
export function checkoutBody({ kind, quantity, quoteKey, requestId, earnedMinor, earned }: { kind: 'plan' | 'pack'; quantity: number; quoteKey: string; requestId: string; earnedMinor: number; earned: EarnedOffer | null }) {
  return {
    kind,
    quantity,
    consent: true as const,
    quoteKey,
    requestId,
    ...(earnedMinor > 0 && earned ? { earnedMinor, deductCreditsPerCent: earned.creditsPerCent } : {}),
  };
}

type CheckoutErrors = Messages['site']['checkout']['errors'];

export interface CheckoutReply {
  transactionId?: string;
  purchaseId?: string;
  error?: keyof CheckoutErrors;
}

/**
 * What the server's answer means:
 * - `paid`: Earned paid for all of it, and there is nothing for Paddle to do;
 * - `open`: Paddle opens this transaction;
 * - `login`: the session is gone;
 * - `refused`: say why. After a price change the buyer agrees again
 *   (`clearConsent`); after the earned balance or its rules moved, the
 *   order starts over without Earned and with a new request id
 *   (`resetEarned`). Both load the current figures (`refresh`).
 */
export type CheckoutStep =
  | { do: 'paid' }
  | { do: 'open'; transactionId: string }
  | { do: 'login' }
  | { do: 'refused'; error: keyof CheckoutErrors | undefined; clearConsent: boolean; resetEarned: boolean; refresh: boolean };

export function afterCheckout(status: number, reply: CheckoutReply): CheckoutStep {
  const ok = status >= 200 && status < 300;
  if (ok && reply.purchaseId) return { do: 'paid' };
  if (ok && reply.transactionId) return { do: 'open', transactionId: reply.transactionId };
  if (status === 401) return { do: 'login' };
  const { error } = reply;
  const clearConsent = error === 'price_changed';
  const resetEarned = error === 'rate_changed' || error === 'insufficient_earned' || error === 'request_mismatch' || Boolean(error?.startsWith('deduction_'));
  return { do: 'refused', error, clearConsent, resetEarned, refresh: clearConsent || resetEarned };
}
