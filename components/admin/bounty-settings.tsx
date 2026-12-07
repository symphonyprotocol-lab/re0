'use client';

import { useId, useState, type FormEvent } from 'react';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useI18n } from '@/i18n/client';
import { fill, formatDate } from '@/i18n/format';
import { Button, Checkbox, Field, Input, Note, Textarea } from '@/components/ui/kit/parts';
import { Fine, InlineFields, MiniInput, Panel } from '@/components/ui/kit/records';
import { FieldPair } from '@/components/ui/kit/editor';
import { useToast } from '@/components/ui/toast';
import { sendBountyAction } from '@/components/admin/bounty-actions';
import './cn-bounties.css';

export interface BountySettingsInitial {
  maxOpenBudget: number;
  defaultRunFee: number;
  defaultMaxRuns: number;
  defaultCooldownMinutes: number;
  defaultKeepPublicDays: number;
  termsConfirmedAt: string | null;
  overlapThresholdPct: number | null;
  excludedUsers: { id: string; name: string; email: string | null }[];
  revision: number;
  committed: number;
  termsRequired: boolean;
}

const grouped = (value: number) => value.toLocaleString('en-US');
const whole = (value: string) => {
  const plain = value.trim().replace(/,/g, '');
  return /^\d+$/.test(plain) ? Number(plain) : null;
};
/** The 查重 threshold: empty clears it (null), else a whole percent 1–100; undefined when it is neither. */
const percent = (value: string) => {
  const plain = value.trim().replace(/%$/, '').trim();
  if (plain === '') return null;
  return /^\d+$/.test(plain) && Number(plain) >= 1 && Number(plain) <= 100 ? Number(plain) : undefined;
};
/** The may-not-enter list as typed: one email or account id per line (commas and spaces split too). */
const accountsOf = (value: string) => value.split(/[\s,，;；]+/).map((one) => one.trim()).filter(Boolean);
const minutes = (value: string) => (/^\d+(\.\d+)?$/.test(value.trim()) ? Math.round(Number(value.trim()) * 60) : null);

/** The bounty settings (lib/services/admin-bounties.ts `saveBountySettings`): the cap, the defaults, the terms. */
export function BountySettingsForm({ initial }: { initial: BountySettingsInitial }) {
  const { t, locale } = useI18n();
  const s = t.consoleBounties.settings;
  const id = useId();
  const router = useRouter();
  const toast = useToast();
  const [revision, setRevision] = useState(initial.revision);
  const [values, setValues] = useState({
    budget: grouped(initial.maxOpenBudget),
    fee: grouped(initial.defaultRunFee),
    runs: String(initial.defaultMaxRuns),
    cooldown: String(Number((initial.defaultCooldownMinutes / 60).toFixed(2))),
    keep: String(initial.defaultKeepPublicDays),
    overlap: initial.overlapThresholdPct === null ? '' : String(initial.overlapThresholdPct),
    excluded: initial.excludedUsers.map((one) => one.email ?? one.id).join('\n'),
  });
  const [terms, setTerms] = useState(initial.termsConfirmedAt !== null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof values, value: string) => setValues((current) => ({ ...current, [key]: value }));

  async function save(event: FormEvent) {
    event.preventDefault();
    const payload = {
      maxOpenBudget: whole(values.budget),
      defaultRunFee: whole(values.fee),
      defaultMaxRuns: whole(values.runs),
      defaultCooldownMinutes: minutes(values.cooldown),
      defaultKeepPublicDays: whole(values.keep),
    };
    const overlapThresholdPct = percent(values.overlap);
    if (Object.values(payload).some((value) => value === null) || overlapThresholdPct === undefined) {
      setError(s.errors.invalid_settings);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await sendBountyAction('/api/admin/bounty-settings', 'PUT', { ...payload, overlapThresholdPct, excludedAccounts: accountsOf(values.excluded), termsConfirmed: terms, revision });
    setBusy(false);
    if (!result.ok) {
      const errors = s.errors as Record<string, string>;
      const accounts = Array.isArray(result.data.accounts) ? result.data.accounts.join(locale === 'zh' ? '、' : ', ') : '';
      setError(errors[result.code] ? fill(errors[result.code]!, { accounts }) : result.code === 'network' ? t.common.errors.network : t.common.errors.generic);
      return;
    }
    setRevision(Number(result.data.revision));
    toast(s.saved);
    router.refresh();
  }

  return (
    <form className="cn-bt-settings" onSubmit={save}>
      <Panel title={s.budget}>
        <InlineFields>
          <MiniInput className="cn-bt-wide" aria-label={s.budget} aria-describedby={`${id}-budget-hint`} inputMode="numeric" invalid={whole(values.budget) === null} value={values.budget} onChange={(event) => set('budget', event.target.value)} />
          credits
        </InlineFields>
        <p id={`${id}-budget-hint`} className="ui-fine">
          {fill(s.budgetHint, { committed: grouped(initial.committed) })}
        </p>
      </Panel>
      <Panel title={s.defaults} small={s.defaultsHint}>
        <FieldPair>
          <Field id={`${id}-fee`} label={s.fee}>
            <Input id={`${id}-fee`} inputMode="numeric" autoComplete="off" aria-invalid={whole(values.fee) === null || undefined} value={values.fee} onChange={(event) => set('fee', event.target.value)} />
          </Field>
          <Field id={`${id}-runs`} label={s.runs}>
            <Input id={`${id}-runs`} inputMode="numeric" autoComplete="off" aria-invalid={whole(values.runs) === null || undefined} value={values.runs} onChange={(event) => set('runs', event.target.value)} />
          </Field>
          <Field id={`${id}-cooldown`} label={s.cooldown}>
            <Input id={`${id}-cooldown`} inputMode="decimal" autoComplete="off" aria-invalid={minutes(values.cooldown) === null || undefined} value={values.cooldown} onChange={(event) => set('cooldown', event.target.value)} />
          </Field>
          <Field id={`${id}-keep`} label={s.keepPublic}>
            <Input id={`${id}-keep`} inputMode="numeric" autoComplete="off" aria-invalid={whole(values.keep) === null || undefined} value={values.keep} onChange={(event) => set('keep', event.target.value)} />
          </Field>
        </FieldPair>
      </Panel>
      <Panel title={s.overlap}>
        <InlineFields>
          <MiniInput
            aria-label={s.overlapField}
            aria-describedby={`${id}-overlap-hint`}
            inputMode="numeric"
            placeholder={s.overlapUnset}
            invalid={percent(values.overlap) === undefined}
            value={values.overlap}
            onChange={(event) => set('overlap', event.target.value)}
          />
          %
        </InlineFields>
        <p id={`${id}-overlap-hint`} className="ui-fine">
          <b>{s.overlapField}</b> · {s.overlapHint}
        </p>
      </Panel>
      <Panel title={s.excluded}>
        <Field id={`${id}-excluded`} label={s.excludedField} hint={s.excludedHint}>
          <Textarea id={`${id}-excluded`} rows={4} autoComplete="off" spellCheck={false} placeholder="name@example.com" value={values.excluded} onChange={(event) => set('excluded', event.target.value)} />
        </Field>
        <Fine>{initial.excludedUsers.length ? fill(s.excludedNow, { names: initial.excludedUsers.map((one) => one.name).join(locale === 'zh' ? '、' : ', ') }) : s.excludedNone}</Fine>
      </Panel>
      <Panel title={s.terms}>
        <Checkbox checked={terms} onChange={(event) => setTerms(event.target.checked)} note={s.termsHint}>
          {s.termsConfirm}
        </Checkbox>
        {initial.termsConfirmedAt && terms && <Fine>{fill(s.termsConfirmedAt, { date: formatDate(initial.termsConfirmedAt, locale) })}</Fine>}
        {!initial.termsRequired && <Fine>{s.termsNotRequired}</Fine>}
      </Panel>
      {error && (
        <Note tone="err" role="alert">
          {error}
        </Note>
      )}
      <div>
        <Button look="primary" small type="submit" busy={busy}>
          {s.save}
        </Button>
      </div>
    </form>
  );
}
