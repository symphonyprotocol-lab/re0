'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PAYPAL_EMAIL_MAX } from '@/lib/constants';
import { formatCreditsUsd as usd } from '@/lib/domain/payouts';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatDate, formatNumber } from '@/i18n/format';
import { Dialog } from '@/components/ui/kit/dialog';
import { Button, Field, fieldNote, Input, Note } from '@/components/ui/kit/parts';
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
        subtitle={p.lede}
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
          <Field id="paypal-email" label={p.email}>
            <Input id="paypal-email" name="email" type="email" required maxLength={PAYPAL_EMAIL_MAX} autoComplete="email" value={value} onChange={(event) => setValue(event.target.value)} />
          </Field>
          <Note icon="shield">{p.note}</Note>
          {error && <Note tone="err" role="alert">{error}</Note>}
        </form>
      </Dialog>
    </>
  );
}

/** "申请提现" (prototype `payoutModal`): whole credits from the account's effective minimum up to the earned balance, all of it by default. */
export function RequestPayoutButton({ withdrawable, minimum, email, enabled }: { withdrawable: number; minimum: number; email: string | null; enabled: boolean }) {
  const { t, locale } = useI18n();
  const r = t.payouts.request;
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [credits, setCredits] = useState(String(withdrawable));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const n = (value: number) => formatNumber(value, locale);
  const amount = Number(credits);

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
        subtitle={r.lede}
        icon="wallet"
        small
        footer={
          <>
            <Button look="white" onClick={() => setOpen(false)}>
              {r.cancel}
            </Button>
            <Button type="submit" form="payout-form" look="primary" busy={busy}>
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
          <Field
            id="payout-credits"
            label={r.credits}
            hint={
              <>
                {fill(r.creditsHint, { min: n(minimum), usd: usd(minimum), max: n(withdrawable) })}
                {Number.isInteger(amount) && amount > 0 && ` · ${fill(r.equals, { usd: usd(amount) })}`}
              </>
            }
          >
            <Input
              id="payout-credits"
              name="credits"
              type="number"
              inputMode="numeric"
              required
              min={minimum}
              max={withdrawable}
              step={1}
              value={credits}
              aria-describedby={fieldNote('payout-credits')}
              onChange={(event) => setCredits(event.target.value)}
            />
          </Field>
          <dl className="acct-sums">
            <dt>{r.email}</dt>
            <dd title={email ?? ''}>{email}</dd>
          </dl>
          <Note>{r.note}</Note>
          {error && <Note tone="err" role="alert">{error}</Note>}
        </form>
      </Dialog>
    </>
  );
}
