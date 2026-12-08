/**
 * What the checkout page works out and sends (components/checkout/order.ts).
 * No request is made and Paddle is never called: the server's answers are
 * given, as app/api/billing/checkout gives them.
 */
import { describe, expect, it } from 'vitest';
import { afterCheckout, checkoutBody, consentText, consentTick, orderTotals, type EarnedOffer } from '@/components/checkout/order';
import { messages } from '@/i18n';
import { defaultPrice, priceView } from '@/lib/domain/pricing';

const price = (cents: number) => priceView({ priceMinor: cents, credits: 1_000, promotion: null }, 'r1');
/* 100 credits a cent; up to all of an order; what is left is 0 or at least $1. */
const offer = (over: Partial<EarnedOffer> = {}): EarnedOffer => ({ deductible: 1_000_000, creditsPerCent: 100, maxPercent: 100, minChargeMinor: 100, ...over });

describe('the order’s figures', () => {
  it('is the price now, times how many, with nothing from Earned until it is chosen', () => {
    const promoted = priceView({ priceMinor: 1_000, credits: 1_000, promotion: { priceMinor: 800, startsAt: '2000-01-01T00:00:00Z', endsAt: '2100-01-01T00:00:00Z' } }, 'r1');
    const order = orderTotals({ price: promoted, quantity: 3, earned: offer(), useEarned: false, input: '5.00' });
    expect(order).toMatchObject({ subtotal: 2_400, earnedMinor: 0, earnedCredits: 0, payMinor: 2_400, paidByEarned: false, adjusted: false });
  });

  it('lets Earned pay what was typed, in whole cents at the rate shown, never more than there is or than the console allows', () => {
    const pay = (input: string, earned = offer()) => orderTotals({ price: price(1_000), quantity: 1, earned, useEarned: true, input });
    expect(pay('2.50')).toMatchObject({ earnedMinor: 250, earnedCredits: 25_000, payMinor: 750, paidByEarned: false });
    expect(pay('2.555').earnedMinor).toBe(256);
    expect(pay('99')).toMatchObject({ earnedMinor: 1_000, payMinor: 0, paidByEarned: true });
    expect(pay('99', offer({ deductible: 30_000 }))).toMatchObject({ maxEarnedMinor: 300, earnedMinor: 300, payMinor: 700 });
    expect(pay('99', offer({ maxPercent: 50 }))).toMatchObject({ maxEarnedMinor: 500, earnedMinor: 500, payMinor: 500 });
    for (const input of ['', '0', '1.2.3']) expect(pay(input), input).toMatchObject({ earnedMinor: 0, payMinor: 1_000, paidByEarned: false });
  });

  it('never leaves less than Paddle’s minimum to pay, and says the amount was changed', () => {
    const order = orderTotals({ price: price(1_000), quantity: 1, earned: offer(), useEarned: true, input: '9.50' });
    expect(order).toMatchObject({ earnedMinor: 900, payMinor: 100, adjusted: true, paidByEarned: false });
  });

  it('has nothing from Earned when none is offered, whatever was typed', () => {
    expect(orderTotals({ price: defaultPrice('plan'), quantity: 1, earned: null, useEarned: true, input: '5' })).toMatchObject({ maxEarnedMinor: 0, earnedMinor: 0, earnedCredits: 0, paidByEarned: false });
  });
});

describe('what is sent', () => {
  const order = { kind: 'pack' as const, quantity: 2, quoteKey: 'r1:regular:1000', requestId: 'id-1' };

  it('names the product, how many, the consent, the price shown and the request, and no price of its own', () => {
    expect(checkoutBody({ ...order, earnedMinor: 0, earned: offer() })).toEqual({ ...order, consent: true });
    expect(checkoutBody({ ...order, earnedMinor: 0, earned: null })).toEqual({ ...order, consent: true });
  });

  it('adds the Earned amount and its rate only when Earned pays something', () => {
    expect(checkoutBody({ ...order, earnedMinor: 250, earned: offer() })).toEqual({ ...order, consent: true, earnedMinor: 250, deductCreditsPerCent: 100 });
  });
});

describe('what the server’s answer does', () => {
  it('opens Paddle for a transaction, and nothing but the balance page when Earned paid it all', () => {
    expect(afterCheckout(200, { transactionId: 'txn_1' })).toEqual({ do: 'open', transactionId: 'txn_1' });
    expect(afterCheckout(200, { purchaseId: 'p1' })).toEqual({ do: 'paid' });
    /* A refusal never opens Paddle, whatever it carries. */
    expect(afterCheckout(409, { transactionId: 'txn_1', error: 'price_changed' }).do).toBe('refused');
    expect(afterCheckout(200, {})).toMatchObject({ do: 'refused', error: undefined });
  });

  it('signs in again when the session is gone', () => {
    expect(afterCheckout(401, {})).toEqual({ do: 'login' });
  });

  it('asks for consent again after a price change, and keeps the request otherwise', () => {
    expect(afterCheckout(409, { error: 'price_changed' })).toEqual({ do: 'refused', error: 'price_changed', clearConsent: true, resetEarned: false, refresh: true });
  });

  it('starts over without Earned when its balance or rules moved, and changes nothing for other errors', () => {
    const resets = ['rate_changed', 'insufficient_earned', 'request_mismatch', 'deduction_disabled', 'deduction_too_large', 'deduction_leaves_too_little'];
    for (const error of Object.keys(messages('en').site.checkout.errors) as (keyof ReturnType<typeof messages>['site']['checkout']['errors'])[]) {
      const step = afterCheckout(409, { error });
      expect(step, error).toEqual({ do: 'refused', error, clearConsent: error === 'price_changed', resetEarned: resets.includes(error), refresh: error === 'price_changed' || resets.includes(error) });
    }
  });
});

describe('the consent’s words', () => {
  const pay = (input: string, useEarned = true) => orderTotals({ price: price(1_000), quantity: 1, earned: offer(), useEarned, input });

  it('says a Plan renews only when Earned pays none of it, and never for a Pack', () => {
    for (const locale of ['zh', 'en'] as const) {
      const c = messages(locale).site.checkout;
      expect(consentText('plan', pay('', false), c, locale)).toBe(c.consentPlan);
      expect(consentText('pack', pay('99'), c, locale)).toBe(c.consentPack);
      expect(consentText('pack', pay('2.50'), c, locale)).toBe(c.consentPack);
    }
  });

  it('names what Earned pays now for a Plan it pays in full: one month, no renewal', () => {
    expect(consentText('plan', pay('99'), messages('zh').site.checkout, 'zh')).toBe('我已阅读并同意服务条款与隐私政策，了解现在从收入中扣除 100,000 credits（$10.00）支付 1 个月 Plan：自付款起有效一个月，不自动续费，这个月的 credits 在到期时失效。');
    const en = consentText('plan', pay('99'), messages('en').site.checkout, 'en');
    expect(en).toBe('I accept the Terms and Privacy Policy, and understand that 100,000 Earned credits ($10.00) are deducted now for one month of Plan from payment, that it does not renew, and that its credits expire when the month ends.');
    expect(en).not.toMatch(/renews monthly/);
  });

  it('names what Earned pays off the first charge of a Plan, what Paddle charges, and the renewal at the full price', () => {
    expect(consentText('plan', pay('2.50'), messages('zh').site.checkout, 'zh')).toBe('我已阅读并同意服务条款与隐私政策，了解现在从收入中扣除 25,000 credits（$2.50），只抵扣首月，其余 $7.50 通过 Paddle 支付（税费另计）；之后 Plan 按原价每月自动续费、可随时关闭续费，当期 credits 在周期结束时失效。');
    expect(consentText('plan', pay('2.50'), messages('en').site.checkout, 'en')).toBe('I accept the Terms and Privacy Policy, and understand that 25,000 Earned credits ($2.50) are deducted now and count toward the first month only, that Paddle charges the other $7.50 (before tax), and that the Plan then renews monthly at the full price until I turn renewal off, with each cycle’s credits expiring at its end.');
  });

  it('changes with the amount, so a tick given for other words does not carry over', () => {
    const c = messages('en').site.checkout;
    const words = ['', '2.50', '3', '9.50', '99'].map((input) => consentText('plan', pay(input), c, 'en'));
    expect(new Set(words).size).toBe(words.length);
    /* 9.50 leaves Paddle’s minimum: the words name the adjusted amount. */
    expect(words[3]).toContain('90,000 Earned credits ($9.00)');
    expect(words[3]).toContain('the other $1.00');
  });

  it('stays clear after the words change, even when they change back', () => {
    const c = messages('en').site.checkout;
    const renewal = consentText('plan', pay('', false), c, 'en');
    const earned = consentText('plan', pay('99'), c, 'en');
    /* Ticked for the renewal text, then Earned turned on and off again. */
    let tick = { ticked: true, words: renewal };
    expect(consentTick(tick, renewal)).toBe(tick);
    tick = consentTick(tick, earned);
    expect(tick).toEqual({ ticked: false, words: earned });
    tick = consentTick(tick, renewal);
    expect(tick).toEqual({ ticked: false, words: renewal });
  });
});
