'use client';

import { useState, type FormEvent } from 'react';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { formatCreditsUsd } from '@/lib/domain/payouts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { Button } from '@/components/ui/kit/parts';
import { ChoiceCards, Fine, InlineFields, MiniInput, Panel } from '@/components/ui/kit/records';
import './cn-money.css';

type ErrorCode = 'invalid_payout_minimum' | 'pricing_conflict' | 'not_found';
/** A whole number of credits as typed, with or without thousands commas; anything else is null. */
const whole = (value: string) => {
  const plain = value.trim().replace(/,/g, '');
  return /^\d+$/.test(plain) ? Number(plain) : null;
};
const grouped = (value: number) => value.toLocaleString('en-US');

/** The site-wide payout minimum on the payout review page (the mockup's 全站提现最低额; lib/services/payout-minimum.ts `saveSitePayoutMinimum`). */
export function SitePayoutMinimumForm({ initial }: { initial: { credits: number; revision: string } }) {
  const { t } = useI18n();
  const m = t.consolePayouts.minimum;
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [value, setValue] = useState(grouped(initial.credits));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch('/api/admin/payout-settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ credits: whole(value), revision: saved.revision }),
      });
      const result = (await response.json()) as { minimum?: { credits: number; revision: string }; error?: ErrorCode };
      if (!response.ok || !result.minimum) {
        setMessage({ text: (result.error && m.errors[result.error]) || t.common.errors.generic, error: true });
        return;
      }
      setSaved(result.minimum);
      setMessage({ text: m.saved, error: false });
      router.refresh();
    } catch {
      setMessage({ text: t.common.errors.network, error: true });
    } finally {
      setBusy(false);
    }
  }
  const amount = whole(value);
  return (
    <Panel title={m.title}>
      <form onSubmit={save}>
        <InlineFields>
          <MiniInput
            className="cn-money-min"
            inputMode="numeric"
            required
            aria-label={m.site}
            title={m.siteHint}
            invalid={message?.error}
            disabled={busy}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          credits{amount !== null && ` · ${fill(m.usd, { usd: formatCreditsUsd(amount) })}`}
          <Button type="submit" small busy={busy}>
            {m.save}
          </Button>
        </InlineFields>
      </form>
      {saved.revision === 'default' && <Fine>{m.defaults}</Fine>}
      {message && (
        <p className={message.error ? 'cn-money-err' : 'ui-fine'} role={message.error ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}
    </Panel>
  );
}

/**
 * One user's own payout minimum on the console's user page (the mockup's
 * 提现最低额 picks): the site-wide one, or an own number, then 设置. The
 * caller draws the section and its title.
 */
export function UserPayoutMinimumForm({ userId, override, site }: { userId: string; override: number | null; site: number }) {
  const { t, locale } = useI18n();
  const m = t.consolePayouts.minimum;
  const router = useRouter();
  const [current, setCurrent] = useState(override);
  const [choice, setChoice] = useState<'site' | 'own'>(override === null ? 'site' : 'own');
  const [value, setValue] = useState(grouped(override ?? site));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const n = (credits: number) => formatNumber(credits, locale);
  async function send(credits: number | null) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/admin/users/${userId}/payout-minimum`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ credits }),
      });
      const result = (await response.json()) as { credits?: number | null; error?: ErrorCode };
      if (!response.ok || result.credits === undefined) {
        setMessage({ text: (result.error && m.errors[result.error]) || t.common.errors.generic, error: true });
        return;
      }
      setCurrent(result.credits);
      if (result.credits === null) setValue(grouped(site));
      setMessage({ text: m.saved, error: false });
      router.refresh();
    } catch {
      setMessage({ text: t.common.errors.network, error: true });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="cn-stack"
      onSubmit={(event) => {
        event.preventDefault();
        void send(choice === 'site' ? null : whole(value));
      }}
    >
      <ChoiceCards
        name={`payout-minimum-${userId}`}
        label={m.user}
        value={choice}
        onChange={(next) => setChoice(next as 'site' | 'own')}
        items={[
          { value: 'site', label: fill(m.userDefault, { n: n(site) }), disabled: busy },
          {
            value: 'own',
            label: m.userOwn,
            note: current !== null ? fill(m.userOverride, { n: n(current) }) : undefined,
            disabled: busy,
          },
        ]}
      />
      {choice === 'own' && (
        <InlineFields>
          <MiniInput inputMode="numeric" required aria-label={m.user} invalid={message?.error} disabled={busy} value={value} onChange={(e) => setValue(e.target.value)} />
          credits
        </InlineFields>
      )}
      <div className="cn-acts">
        <Button type="submit" small busy={busy} disabled={choice === 'site' && current === null}>
          {m.set}
        </Button>
      </div>
      {message && (
        <p className={message.error ? 'cn-money-err' : 'ui-fine'} role={message.error ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}
    </form>
  );
}
