'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PAYPAL_EMAIL_MAX, TAX_FORMS, TRON_ADDRESS_SHAPE } from '@/lib/constants';
import { formatCreditsUsd as usd, type PayoutMethod, type PayoutStage } from '@/lib/domain/payouts';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatDate, formatNumber } from '@/i18n/format';
import { Dialog } from '@/components/ui/kit/dialog';
import { ChoiceCards, InlineFields } from '@/components/ui/kit/records';
import { Button, Checkbox, Field, Input, Note } from '@/components/ui/kit/parts';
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

/**
 * "设置 / 更换" the USDT (TRC20) address. No identity verification is needed;
 * setting it, the first time too, starts the seven-day hold on USDT payouts.
 * The shape is checked as it is typed; the checksum on the server.
 */
export function UsdtButton({ address }: { address: string | null }) {
  const { t, locale } = useI18n();
  const u = t.payouts.usdt;
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(address ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const typed = value.trim();
  const shapeError = typed && !TRON_ADDRESS_SHAPE.test(typed) ? u.errors.invalid_address : '';
  const shown = error || shapeError;

  async function save() {
    setBusy(true);
    setError('');
    const result = await api<{ address?: string; holdUntil?: string | null; error?: string }>('/api/billing/usdt', { method: 'PUT', json: { address: typed } });
    setBusy(false);
    if (!result.ok) {
      setError((u.errors as Record<string, string>)[result.data.error ?? ''] ?? u.errors.generic);
      return;
    }
    setOpen(false);
    const until = result.data.holdUntil;
    toast(until && result.data.address !== address ? fill(u.saved, { date: formatDate(until, locale) }) : u.unchanged);
    router.refresh();
  }

  return (
    <>
      <Button small onClick={() => (setValue(address ?? ''), setError(''), setOpen(true))}>
        {address ? t.payouts.card.change : t.payouts.card.set}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={u.title}
        icon="wallet"
        small
        footer={
          <>
            <Button look="white" onClick={() => setOpen(false)}>
              {u.cancel}
            </Button>
            <Button type="submit" form="usdt-form" look="primary" busy={busy} disabled={!typed || Boolean(shapeError)}>
              {u.save}
            </Button>
          </>
        }
      >
        <form
          id="usdt-form"
          className="acct-stack"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <p className="acct-fine">{u.lede}</p>
          <Field id="usdt-address" label={u.address}>
            <Input
              id="usdt-address"
              name="address"
              required
              maxLength={64}
              autoComplete="off"
              spellCheck={false}
              className="is-mono"
              placeholder="T…"
              value={value}
              aria-invalid={shown ? true : undefined}
              onChange={(event) => (setError(''), setValue(event.target.value))}
            />
          </Field>
          {shown && <Note tone="err" icon="alert" role="alert">{shown}</Note>}
          <Note tone="warn" icon="alert">
            {u.warning}
          </Note>
          <p className="acct-fine">{u.note}</p>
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

/** Each method as the request dialog offers it: its stage, where the money goes (masked), and when a hold ends. */
export interface MethodChoice {
  stage: PayoutStage;
  destination: string | null;
  holdUntil: string | null;
}

/**
 * "申请提现" (prototype `payoutModal`): the method (PayPal or USDT, whichever
 * is ready), whole credits from the account's effective minimum up to the
 * earned balance (all of it by default), and for USDT the tax declaration
 * PayPal's identity record already carries.
 */
export function RequestPayoutButton({ withdrawable, minimum, enabled, methods }: { withdrawable: number; minimum: number; enabled: boolean; methods: Record<PayoutMethod, MethodChoice> }) {
  const { t, locale } = useI18n();
  const r = t.payouts.request;
  const router = useRouter();
  const toast = useToast();
  const ready = (['paypal', 'usdt'] as const).filter((key) => methods[key].stage === 'eligible');
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<PayoutMethod>(ready[0] ?? 'paypal');
  const [credits, setCredits] = useState(String(withdrawable));
  const [taxForm, setTaxForm] = useState<(typeof TAX_FORMS)[number]>('W-8BEN');
  const [declared, setDeclared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const n = (value: number) => formatNumber(value, locale);
  const amount = /^\d+$/.test(credits.trim()) ? Number(credits.trim()) : 0;
  /* v48 acPayDlg: the amount is checked as it is typed, and 提交申请 waits for a valid one. */
  const invalid = payoutAmountError(amount, minimum, withdrawable);
  const shown = error || (invalid ? fill(r.errors[invalid], { min: n(minimum) }) : '');
  const usdt = method === 'usdt';
  /* Why a method cannot be picked now, in the card's warning line. */
  const why = (choice: MethodChoice): string | undefined => {
    const date = choice.holdUntil ? formatDate(choice.holdUntil, locale) : '';
    const reasons: Partial<Record<PayoutStage, string>> = {
      identity_required: r.why.identity,
      identity_pending: r.why.identityPending,
      paypal: r.why.paypal,
      hold: fill(r.why.hold, { date }),
      wallet: r.why.wallet,
      wallet_hold: fill(r.why.hold, { date }),
    };
    return choice.stage === 'eligible' ? undefined : reasons[choice.stage];
  };

  async function submit() {
    setBusy(true);
    setError('');
    const result = await api<{ error?: string }>('/api/billing/payouts', { method: 'POST', json: { credits: amount, method, ...(usdt ? { taxForm, declared } : {}) } });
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
      <Button
        look="primary"
        icon="wallet"
        disabled={!enabled || ready.length === 0}
        onClick={() => (setCredits(String(withdrawable)), setMethod(ready[0] ?? 'paypal'), setDeclared(false), setError(''), setOpen(true))}
      >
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
            <Button type="submit" form="payout-form" look="primary" busy={busy} disabled={Boolean(invalid) || (usdt && !declared)}>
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
          <ChoiceCards
            name="method"
            label={r.method}
            column
            value={method}
            onChange={(value) => (setError(''), setMethod(value as PayoutMethod))}
            items={(['paypal', 'usdt'] as const).map((key) => ({
              value: key,
              label: key === 'paypal' ? r.methods.paypal : r.methods.usdt,
              note: methods[key].destination ?? undefined,
              disabled: methods[key].stage !== 'eligible',
              why: why(methods[key]),
            }))}
          />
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
          {usdt && (
            <>
              <Field id="payout-tax" label={r.taxForm}>
                <select id="payout-tax" name="taxForm" className="ui-input" value={taxForm} onChange={(event) => setTaxForm(event.target.value as (typeof TAX_FORMS)[number])}>
                  {TAX_FORMS.map((form) => (
                    <option key={form} value={form}>
                      {t.payouts.kyc.taxForms[form]}
                    </option>
                  ))}
                </select>
              </Field>
              <Checkbox name="declared" checked={declared} onChange={(event) => setDeclared(event.target.checked)}>
                {r.declared}
              </Checkbox>
            </>
          )}
          {/* Checked as typed, so a polite status rather than an alert on every key. */}
          {shown && (
            <div id="payout-error">
              <Note tone="err" icon="alert" role="status">
                {shown}
              </Note>
            </div>
          )}
          <p className="acct-fine">{usdt ? r.noteUsdt : r.note}</p>
        </form>
      </Dialog>
    </>
  );
}
