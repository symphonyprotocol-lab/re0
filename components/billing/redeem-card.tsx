'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/i18n/client';
import { fill, formatDate, formatNumber } from '@/i18n/format';
import { Section } from '@/components/account/parts';
import { Button, buttonClass, Input, Note } from '@/components/ui/kit/parts';
import { WorkspaceLink } from '@/components/shell/workspace-link';

interface Redeemed {
  kind: 'plan' | 'pack';
  credits: number;
  plan: { startsAt: string; endsAt: string; months: number; queued: boolean } | null;
}

/** As people type: upper case, dashes every four characters (a prefix's own dashes kept). */
function shape(value: string): string {
  const parts = value.toUpperCase().replace(/[^A-Z0-9-]/g, '').split('-');
  return parts.map((part, index) => (index === parts.length - 1 ? (part.match(/.{1,4}/g) ?? ['']).join('-') : part)).join('-');
}

/**
 * The balance tab's 兑换码 card (docs/design/redeem-codes.md 6.2): a code in,
 * then what it gave or why not. Each submission carries its own request id,
 * so a double click or a retry after a dropped response redeems once.
 */
/**
 * Until when 兑换 waits after a refusal: the server counts tries per person and
 * per address (v48 rd-rate), so any code waits out `retryAfter`, a new one too.
 */
export function redeemLockedUntil(body: { error?: string; retryAfter?: number }, now: number): number | null {
  return body.error === 'too_many_attempts' ? now + Math.max(1, body.retryAfter ?? 60) * 1000 : null;
}

/**
 * After a redemption, in this order: a code that came in the address
 * (`/redeem?code=`) is spent, so it leaves the address (out of the browser
 * history and of the next reload), and so does 兑换记录's `page`; then the
 * refresh redraws the balance and 兑换记录 on its first page, where the new
 * redemption is.
 */
export function afterRedeemed(href: string, replace: (url: URL) => void, refresh: () => void): void {
  const url = new URL(href);
  if (url.searchParams.has('code') || url.searchParams.has('page')) {
    url.searchParams.delete('code');
    url.searchParams.delete('page');
    replace(url);
  }
  refresh();
}

export function RedeemCard({ initialCode = '' }: { initialCode?: string }) {
  const { t, locale } = useI18n();
  const r = t.billing.redeem;
  const router = useRouter();
  const [code, setCode] = useState(shape(initialCode));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string; code?: string } | null>(null);
  const request = useRef<{ code: string; id: string } | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  /* The lock lifts by itself when its time is up. */
  useEffect(() => {
    if (lockedUntil === null) return;
    const timer = window.setTimeout(() => setLockedUntil(null), Math.max(0, lockedUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [lockedUntil]);
  const n = (value: number) => formatNumber(value, locale);
  const date = (value: string) => formatDate(value, locale);

  const success = (result: Redeemed) => {
    if (result.kind === 'pack') return fill(r.success.pack, { credits: n(result.credits) });
    const plan = result.plan!;
    return plan.queued
      ? fill(r.success.planQueued, { start: date(plan.startsAt), until: date(plan.endsAt) })
      : fill(r.success.plan, { until: date(plan.endsAt), credits: n(result.credits) });
  };
  const failure = (body: { error?: string; retryAfter?: number; startsAt?: string }) => {
    const errors = r.errors as Record<string, string>;
    const template = (body.error && errors[body.error]) || r.errors.generic;
    return fill(template, { minutes: Math.max(1, Math.ceil((body.retryAfter ?? 60) / 60)), date: body.startsAt ? date(body.startsAt) : '' });
  };

  const submit = async () => {
    const value = code.trim();
    if (!value || busy || lockedUntil !== null) return;
    /* The same code submitted again keeps its request id until it gets a definite answer. */
    if (request.current?.code !== value) request.current = { code: value, id: crypto.randomUUID() };
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch('/api/billing/redeem', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: value, requestId: request.current.id }),
      });
      const body = (await response.json().catch(() => ({}))) as Redeemed & { error?: string; retryAfter?: number; startsAt?: string };
      /* Only a definite answer retires the id: after a 5xx or a timeout the redemption may have committed, and a retry must replay it. */
      if (response.status < 500) request.current = null;
      if (!response.ok) {
        setMessage({ ok: false, text: failure(body), code: body.error });
        setLockedUntil(redeemLockedUntil(body, Date.now()));
        return;
      }
      setMessage({ ok: true, text: success(body) });
      setCode('');
      afterRedeemed(window.location.href, (url) => window.history.replaceState(null, '', url), () => router.refresh());
    } catch {
      setMessage({ ok: false, text: r.errors.generic });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section id="redeem" headingId="redeem-title" title={r.title}>
      <form
        className="acct-inline bill-redeem"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Input
          id="redeem-code"
          className="is-mono"
          aria-label={r.label}
          value={code}
          onChange={(event) => setCode(shape(event.target.value))}
          placeholder={r.placeholder}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={60}
        />
        {/* v48 rd-rate: 兑换 waits out the lock, whatever code is in the box. */}
        <Button type="submit" look="primary" small busy={busy} disabled={!code.trim() || lockedUntil !== null}>
          {busy ? r.submitting : r.submit}
        </Button>
      </form>
      {message && (
        <Note
          tone={message.ok ? 'ok' : 'err'}
          role={message.ok ? 'status' : 'alert'}
          action={
            message.code === 'plan_subscription_renewing' ? (
              <WorkspaceLink href="/settings?tab=balance" className={buttonClass('secondary', { small: true })}>
                {t.billing.plan.manage}
              </WorkspaceLink>
            ) : undefined
          }
        >
          {message.text}
        </Note>
      )}
      <p className="acct-fine">{r.hint}</p>
    </Section>
  );
}
