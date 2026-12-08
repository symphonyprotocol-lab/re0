'use client';

import type { PriceView } from '@/lib/domain/pricing';
import Script from 'next/script';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/i18n/client';
import { afterCheckout, checkoutBody, consentText, consentTick, orderTotals, type ConsentTick, type CheckoutReply, type EarnedOffer } from '@/components/checkout/order';
import { CheckoutSummary, type Phase } from '@/components/checkout/checkout-summary';

interface PaddleEvent {
  name?: string;
  data?: { transaction_id?: string };
}

interface PaddleGlobal {
  Environment: { set(environment: string): void };
  Initialize(options: { token: string; checkout?: { settings?: Record<string, unknown> }; eventCallback?: (event: PaddleEvent) => void }): void;
  Checkout: { open(options: { transactionId: string; customer?: { email: string }; settings?: Record<string, unknown> }): void; close(): void };
}

declare global {
  interface Window {
    Paddle?: PaddleGlobal;
    re0PaddleListener?: (event: PaddleEvent) => void;
  }
}

/**
 * The checkout page's order: Pack quantity
 * 1–10 (kept in the URL, so signing in comes back to it), the consent box,
 * then the server creates the Paddle transaction and Paddle.js opens its
 * overlay. A finished payment goes to the billing tab, which waits for the
 * webhook to credit it. The page never sees a price Paddle charges: the
 * transaction is priced server side from the catalogue. What it shows is
 * checkout-summary.tsx; what it works out and sends is order.ts.
 */
export function CheckoutPanel({
  kind,
  price,
  quantity: initialQuantity,
  signedIn,
  email,
  planActive,
  paddle,
  pendingTransaction,
  earned = null,
}: {
  kind: 'plan' | 'pack';
  price: PriceView;
  quantity: number;
  signedIn: boolean;
  email: string | null;
  planActive: boolean;
  paddle: { clientToken: string; environment: 'sandbox' | 'production' } | null;
  pendingTransaction: string | null;
  /** Earned credits that may pay part or all of the order, and the console's rules; null when there are none to offer. */
  earned?: EarnedOffer | null;
}) {
  const { t, locale } = useI18n();
  const c = t.site.checkout;
  const router = useRouter();
  const [quantity, setQuantity] = useState(initialQuantity);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const transaction = useRef<string | null>(pendingTransaction);
  /* One id per order as shown: a retry or a second click of a purchase paid with earned credits returns the first (review S4). */
  const request = useRef<string>(crypto.randomUUID());
  const phaseRef = useRef<Phase>('idle');
  phaseRef.current = phase;

  const [useEarned, setUseEarned] = useState(false);
  const [earnedInput, setEarnedInput] = useState('');
  const totals = orderTotals({ price, quantity, earned, useEarned, input: earnedInput });
  /* Any change to the consent's words (the Earned toggle or amount) clears the box for good, so the buyer agrees to what is on screen. */
  const words = consentText(kind, totals, c, locale);
  const [tick, setTick] = useState<ConsentTick>({ ticked: false, words });
  const current = consentTick(tick, words);
  if (current !== tick) setTick(current);
  const consent = current.ticked;
  const setConsent = (on: boolean) => setTick({ ticked: on, words });
  const startEarned = (on: boolean) => {
    setUseEarned(on);
    if (on) setEarnedInput((totals.maxEarnedMinor / 100).toFixed(2));
    transaction.current = null;
    request.current = crypto.randomUUID();
  };

  /* Paddle.Initialize may only run once per page, so its callback forwards to whatever this listener is now. */
  useEffect(() => {
    window.re0PaddleListener = (event: PaddleEvent) => {
      if (event.name === 'checkout.completed') {
        const id = event.data?.transaction_id ?? transaction.current;
        setPhase('completed');
        /* The overlay outlives a client-side navigation; close it so the balance tab shows. */
        window.setTimeout(() => window.Paddle?.Checkout.close(), 1_500);
        router.push(id ? `/settings?tab=balance&checkout=${encodeURIComponent(id)}` : '/settings?tab=balance');
      } else if (event.name === 'checkout.closed' && phaseRef.current !== 'completed') {
        setPhase('closed');
      }
    };
  }, [router]);

  const initialize = () => {
    const instance = window.Paddle;
    if (!instance || !paddle) return;
    if (!document.documentElement.dataset.paddleReady) {
      if (paddle.environment === 'sandbox') instance.Environment.set('sandbox');
      instance.Initialize({
        token: paddle.clientToken,
        checkout: { settings: { displayMode: 'overlay', theme: 'light', locale: locale === 'zh' ? 'zh-Hans' : 'en' } },
        eventCallback: (event) => window.re0PaddleListener?.(event),
      });
      document.documentElement.dataset.paddleReady = '1';
    }
    setReady(true);
  };

  /* A payment link from Paddle (`?_ptxn=`) opens on its own once Paddle.js initializes. */
  useEffect(() => {
    if (pendingTransaction && ready) setPhase('open');
  }, [pendingTransaction, ready]);

  const open = (id: string) => {
    if (!window.Paddle) {
      setError(c.errors.paddle_script);
      setPhase('idle');
      return;
    }
    setPhase('open');
    window.Paddle.Checkout.open({ transactionId: id, ...(email ? { customer: { email } } : {}) });
  };

  const confirm = async () => {
    setError(null);
    if (!consent) {
      setError(c.errors.consent_required);
      return;
    }
    setPhase('creating');
    try {
      const response = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(checkoutBody({ kind, quantity, quoteKey: price.quoteKey, requestId: request.current, earnedMinor: totals.earnedMinor, earned })),
      });
      const step = afterCheckout(response.status, (await response.json().catch(() => ({}))) as CheckoutReply);
      if (step.do === 'paid') {
        /* Paid in full with earned credits: nothing for Paddle to do. */
        setPhase('completed');
        window.setTimeout(() => {
          router.push('/settings?tab=balance');
          router.refresh();
        }, 1_200);
        return;
      }
      if (step.do === 'login') {
        router.push(`/login?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        return;
      }
      if (step.do === 'refused') {
        if (step.clearConsent) setConsent(false);
        /* The earned balance or the rules moved under the page: show the current ones (review S5). */
        if (step.resetEarned) {
          setUseEarned(false);
          request.current = crypto.randomUUID();
        }
        if (step.refresh) router.refresh();
        setError((step.error && c.errors[step.error]) || t.common.errors.generic);
        setPhase('idle');
        return;
      }
      transaction.current = step.transactionId;
      open(step.transactionId);
    } catch {
      setError(t.common.errors.network);
      setPhase('idle');
    }
  };

  const changeQuantity = (value: number) => {
    setQuantity(value);
    setUseEarned(false);
    request.current = crypto.randomUUID();
    transaction.current = null;
    router.replace(`/checkout?kind=pack&quantity=${value}`, { scroll: false });
  };

  const changeEarned = (value: string) => {
    setEarnedInput(value.replace(/[^\d.]/g, ''));
    transaction.current = null;
    request.current = crypto.randomUUID();
  };

  return (
    <>
      {paddle && <Script src="https://cdn.paddle.com/paddle/v2/paddle.js" strategy="afterInteractive" onReady={initialize} onError={() => setError(c.errors.paddle_script)} />}
      <CheckoutSummary
        kind={kind}
        price={price}
        quantity={quantity}
        totals={totals}
        signedIn={signedIn}
        planActive={planActive}
        paymentsOn={paddle !== null}
        ready={ready}
        phase={phase}
        error={error}
        consent={consent}
        earned={earned}
        useEarned={useEarned}
        earnedInput={earnedInput}
        canReopen={transaction.current !== null}
        onQuantity={changeQuantity}
        onConsent={setConsent}
        onUseEarned={startEarned}
        onEarnedInput={changeEarned}
        onEarnedBlur={() => setEarnedInput((totals.earnedMinor / 100).toFixed(2))}
        onConfirm={() => void confirm()}
        onReopen={() => transaction.current && open(transaction.current)}
      />
    </>
  );
}
