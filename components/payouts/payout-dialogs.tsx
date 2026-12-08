'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PAYPAL_EMAIL_MAX } from '@/lib/constants';
import { formatCreditsUsd as usd } from '@/lib/domain/payouts';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatDate, formatNumber } from '@/i18n/format';
import { Dialog } from '@/components/ui/kit/dialog';
import { InlineFields } from '@/components/ui/kit/records';
import { Button, Field, Input, Note } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';

/** "绑定 / 更换" the PayPal e-mail (prototype `paypalModal`); a change starts the seven-day hold. */
export function PaypalButton({ email, disabled }: { email: string | null; disabled: boolean }) {
  const { t, locale } = useI18n();
  const p = t.payouts.paypal;
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(email ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setBusy(true);
    setError('');
    const result = await api<{ email?: string; holdUntil?: string | null; error?: string }>('/api/billing/paypal', { method: 'PUT', json: { email: value } });
    setBusy(false);
    if (!result.ok) {
      setError((p.errors as Record<string, string>)[result.data.error ?? ''] ?? p.errors.generic);
      return;
    }
    setOpen(false);
    const until = result.data.holdUntil;
    toast(until && result.data.email !== email ? fill(p.changed, { date: formatDate(until, locale) }) : p.saved);
    router.refresh();
  }

  return (
    <>
      <Button small disabled={disabled} onClick={() => (setValue(email ?? ''), setError(''), setOpen(true))}>
        {email ? t.payouts.card.change : t.payouts.card.connect}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={p.title}
        icon="wallet"
        small
        footer={
          <>
            <Button look="white" onClick={() => setOpen(false)}>
              {p.cancel}
            </Button>
            <Button type="submit" form="paypal-form" look="primary" busy={busy}>
              {p.save}
            </Button>
          </>
        }
      >
        <form
          id="paypal-form"
          className="acct-stack"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {/* v48 acPayDlg: lede and note as fine text, the error between the field and the note. */}
          <p className="acct-fine">{p.lede}</p>
          <Field id="paypal-email" label={p.email}>
            <Input id="paypal-email" name="email" type="email" required maxLength={PAYPAL_EMAIL_MAX} autoComplete="email" placeholder="name@example.com" value={value} aria-invalid={error ? true : undefined} onChange={(event) => setValue(event.target.value)} />
          </Field>
          {error && <Note tone="err" icon="alert" role="alert">{error}</Note>}
          <p className="acct-fine">{p.note}</p>
        </form>
      </Dialog>
    </>
  );
}

/** What is wrong with a payout amount before it is sent, if anything: a whole number from the minimum up to the earnings. */
export function payoutAmountError(amount: number, minimum: number, withdrawable: number): 'amount' | 'below_minimum' | 'over_balance' | null {
  if (!Number.isSafeInteger(amount) || amount <= 0) return 'amount';
  if (amount < minimum) return 'below_minimum';
  if (amount > withdrawable) return 'over_balance';
  return null;
}

/** "申请提现" (prototype `payoutModal`): whole credits from the account's effective minimum up to the earned balance, all of it by default. */
export function RequestPayoutButton({ withdrawable, minimum, enabled }: { withdrawable: number; minimum: number; enabled: boolean }) {
  const { t, locale } = useI18n();
  const r = t.payouts.request;
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [credits, setCredits] = useState(String(withdrawable));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const n = (value: number) => formatNumber(value, locale);
  const amount = /^\d+$/.test(credits.trim()) ? Number(credits.trim()) : 0;
  /* v48 acPayDlg: the amount is checked as it is typed, and 提交申请 waits for a valid one. */
  const invalid = payoutAmountError(amount, minimum, withdrawable);
  const shown = error || (invalid ? fill(r.errors[invalid], { min: n(minimum) }) : '');

  async function submit() {
    setBusy(true);
    setError('');
    const result = await api<{ error?: string }>('/api/billing/payouts', { method: 'POST', json: { credits: amount } });
    setBusy(false);
    if (!result.ok) {
      const message = (r.errors as Record<string, string>)[result.data.error ?? ''] ?? r.errors.generic;
      setError(fill(message, { min: n(minimum) }));
      return;
    }
    setOpen(false);
    toast(r.done);
    router.refresh();
  }

  return (
    <>
      <Button look="primary" icon="wallet" disabled={!enabled} onClick={() => (setCredits(String(withdrawable)), setError(''), setOpen(true))}>
        {t.payouts.card.request}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={r.title}
        icon="wallet"
        small
        footer={
          <>
            <Button look="white" onClick={() => setOpen(false)}>
              {r.cancel}
            </Button>
            <Button type="submit" form="payout-form" look="primary" busy={busy} disabled={Boolean(invalid)}>
              {r.submit}
            </Button>
          </>
        }
      >
        <form
          id="payout-form"
          className="acct-stack"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <p id="payout-lede" className="acct-fine">{fill(r.lede, { min: n(minimum), usd: usd(minimum), max: n(withdrawable) })}</p>
          <Field id="payout-credits" label={r.credits}>
            <InlineFields>
              <Input
                id="payout-credits"
                name="credits"
                inputMode="numeric"
                autoComplete="off"
                className="is-mono acct-payout-amount"
                required
                value={credits}
                aria-invalid={shown ? true : undefined}
                aria-describedby={shown ? 'payout-error payout-lede' : 'payout-lede'}
                onChange={(event) => (setError(''), setCredits(event.target.value))}
              />
              {fill(r.equals, { usd: usd(amount) })}
            </InlineFields>
          </Field>
          {/* Checked as typed, so a polite status rather than an alert on every key. */}
          {shown && (
            <div id="payout-error">
              <Note tone="err" icon="alert" role="status">
                {shown}
              </Note>
            </div>
          )}
          <p className="acct-fine">{r.note}</p>
        </form>
      </Dialog>
    </>
  );
}
