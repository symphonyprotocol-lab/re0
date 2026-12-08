/**
 * What the checkout page shows in each state (checkout-summary.tsx), with
 * sample orders. The component only shows what it is given, so nothing here
 * loads Paddle or makes a request.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CheckoutSummary, type CheckoutSummaryProps } from '@/components/checkout/checkout-summary';
import { orderTotals, type EarnedOffer } from '@/components/checkout/order';
import { messages } from '@/i18n';
import { I18nProvider } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { defaultPrice } from '@/lib/domain/pricing';

vi.mock('next/navigation', () => ({ usePathname: () => '/checkout', useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));

const t = messages('en');
const c = t.site.checkout;
const offer: EarnedOffer = { deductible: 1_000_000, creditsPerCent: 100, maxPercent: 100, minChargeMinor: 100, maturing: 0 };
const nothing = () => undefined;

function show(over: Partial<CheckoutSummaryProps> = {}): string {
  const base = { kind: 'plan' as const, price: defaultPrice('plan'), quantity: 1, earned: null, useEarned: false, earnedInput: '', ...over };
  const props: CheckoutSummaryProps = {
    signedIn: true, planActive: false, paymentsOn: true, ready: true, phase: 'idle', error: null, consent: true, canReopen: false,
    onQuantity: nothing, onConsent: nothing, onUseEarned: nothing, onEarnedInput: nothing, onEarnedBlur: nothing, onConfirm: nothing, onReopen: nothing,
    ...base,
    totals: over.totals ?? orderTotals({ price: base.price, quantity: base.quantity, earned: base.earned, useEarned: base.useEarned, input: base.earnedInput }),
  };
  const html = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', t, children: createElement(CheckoutSummary, props) }));
  return html.replaceAll('&#x27;', "'").replaceAll('&amp;', '&');
}

/** The order's button: its words, and whether it can be pressed. */
function button(html: string): { label: string; off: boolean } | null {
  const match = /<button\b([^>]*)>([\s\S]*?)<\/button>/.exec(html);
  return match && { label: match[2]!.replace(/<[^>]*>/g, ''), off: /\bdisabled=""/.test(match[1]!) };
}

describe('the checkout summary', () => {
  it('keeps the consent text of each product whole, with links to both documents in it', () => {
    for (const kind of ['plan', 'pack'] as const) {
      const html = show({ kind, price: defaultPrice(kind), planActive: kind === 'pack' });
      const label = /<label class="ui-check buy-consent">[\s\S]*?<\/label>/.exec(html)![0];
      expect(label.replace(/<[^>]*>/g, '')).toBe(kind === 'plan' ? c.consentPlan : c.consentPack);
      expect(label).toMatch(new RegExp(`href="(/en)?/legal/terms"[^>]*>${c.terms}<`));
      expect(label).toMatch(new RegExp(`href="(/en)?/legal/privacy"[^>]*>${c.privacy}<`));
    }
  });

  it('shows the Plan’s consent for what Earned pays, with the links still in it', () => {
    const label = (input: string) => /<label class="ui-check buy-consent">[\s\S]*?<\/label>/.exec(show({ earned: offer, useEarned: true, earnedInput: input }))![0];
    const full = label('99');
    expect(full.replace(/<[^>]*>/g, '')).toBe(fill(c.consentPlanEarned, { credits: '100,000', usd: '$10.00' }));
    expect(full).toMatch(new RegExp(`href="(/en)?/legal/terms"[^>]*>${c.terms}<`));
    expect(full).toMatch(new RegExp(`href="(/en)?/legal/privacy"[^>]*>${c.privacy}<`));
    expect(label('2.50').replace(/<[^>]*>/g, '')).toBe(fill(c.consentPlanPart, { credits: '25,000', usd: '$2.50', pay: '$7.50' }));
  });

  it('can be paid only when signed in, with payments set up and Paddle loaded', () => {
    expect(button(show())).toEqual({ label: c.confirm, off: false });
    expect(button(show({ signedIn: false, ready: false }))).toEqual({ label: c.confirm, off: true });
    expect(button(show({ ready: false }))).toEqual({ label: c.loading, off: true });
    const off = show({ paymentsOn: false, ready: false });
    expect(button(off)).toEqual({ label: c.confirm, off: true });
    expect(off).toContain(c.errors.payments_unavailable);
  });

  it('follows the payment: opening, closed and reopened, paid', () => {
    for (const phase of ['creating', 'open'] as const) expect(button(show({ phase }))).toEqual({ label: c.opening, off: true });
    const closed = show({ phase: 'closed', canReopen: true });
    expect(closed).toContain(c.closed);
    expect(button(closed)).toEqual({ label: c.reopen, off: false });
    /* Changed since: that order is gone, and paying makes a new one. */
    expect(button(show({ phase: 'closed', canReopen: false }))).toEqual({ label: c.confirm, off: false });
    const paid = show({ phase: 'completed' });
    expect(paid).toContain(c.completed);
    expect(button(paid)).toBeNull();
  });

  it('takes Earned for part or all of it, and then needs no Paddle', () => {
    const part = show({ earned: offer, useEarned: true, earnedInput: '2.50' });
    expect(part).toContain('−$2.50');
    expect(part).toContain(c.earned.planOnce);
    expect(part).toContain(c.taxes);
    const all = show({ earned: offer, useEarned: true, earnedInput: '10.00', ready: false });
    expect(all).toContain(c.earned.planFull);
    expect(all).not.toContain(c.taxes);
    expect(all).not.toContain(c.secure);
    expect(button(all)).toEqual({ label: c.earned.payWithEarned, off: false });
    expect(button(show({ earned: offer, useEarned: true, earnedInput: '10.00', ready: false, phase: 'creating' }))).toEqual({ label: c.earned.paying, off: true });
    expect(show({ earned: offer, useEarned: true, earnedInput: '10.00', phase: 'completed' })).toContain(c.earned.done);
    expect(show({ earned: offer, useEarned: true, earnedInput: '9.50' })).toContain(c.earned.leaveMin.replace('{min}', '$1.00'));
  });

  it('says when no Earned can pay, and where what is maturing can go', () => {
    const html = show({ earned: { ...offer, deductible: 0, maturing: 1_230 } });
    expect(html).toContain(c.earned.none);
    expect(html).toContain('1,230');
    expect(html).toContain(c.earned.convertLink);
    /* The box is there, and cannot be ticked. */
    expect(html).not.toContain('checkout-use-earned');
    expect(html).toMatch(/<input type="checkbox" disabled=""/);
  });

  it('has no Earned, consent or pay button for what cannot be bought, only the way on', () => {
    const locked = show({ kind: 'pack', price: defaultPrice('pack'), earned: offer });
    expect(locked).toContain(c.locked);
    expect(locked).toContain('/checkout?kind=plan');
    const active = show({ planActive: true, earned: offer });
    expect(active).toContain(c.hasPlan);
    for (const html of [locked, active]) {
      expect(button(html)).toBeNull();
      expect(html).not.toContain('type="checkbox"');
    }
  });

  it('says what went wrong, with the balance page for a renewal that did not go through', () => {
    const refused = show({ error: c.errors.payment_provider });
    expect(refused).toMatch(/role="alert"/);
    expect(refused).toContain(c.errors.payment_provider);
    expect(refused).not.toContain(t.publicPages.checkout.balance);
    expect(show({ error: c.errors.renewal_pending })).toContain(t.publicPages.checkout.balance);
  });
});
