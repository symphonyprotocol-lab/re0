'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { REWARD_NUMBER_BOUNDS, REWARD_NUMBER_FIELDS, rewardNumberMin, type RewardNumberField, type RewardSettings } from '@/lib/domain/invites';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { CI } from '@/components/admin/console-icon';
import { Button, Field, Note, Switch } from '@/components/ui/kit/parts';
import { Fine, InlineFields, MiniInput, PageHead, Panel } from '@/components/ui/kit/records';
import './cn-settings.css';

const FORM_ID = 'invites-settings';
const INVITE_FIELDS = ['withdrawableInvites', 'withdrawableInvitesPerInviter', 'inviteCredits'] as const satisfies readonly RewardNumberField[];
const TASK_FIELDS = REWARD_NUMBER_FIELDS.filter((field) => !(INVITE_FIELDS as readonly string[]).includes(field));

/**
 * The 邀请与任务 head and settings (lib/services/invites.ts `saveRewardSettings`):
 * one form, one revision, one audit entry. The head's 保存设置 submits it;
 * `summary` (the figures) sits between the head and the form.
 */
export function InvitesForm({ initial, welcomeCredits, summary }: { initial: RewardSettings; welcomeCredits: number; summary: ReactNode }) {
  const { t, locale } = useI18n();
  const a = t.invites.admin;
  const f = a.form;
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [enabled, setEnabled] = useState(initial.invitesEnabled);
  const [values, setValues] = useState<Record<RewardNumberField, string>>(
    () => Object.fromEntries(REWARD_NUMBER_FIELDS.map((field) => [field, String(initial[field])])) as Record<RewardNumberField, string>,
  );
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setSaid(null);
    try {
      const whole = (value: string) => (/^\d+$/.test(value.trim()) ? Number(value.trim()) : null);
      const response = await fetch('/api/admin/invites', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ revision: saved.revision, invitesEnabled: enabled, ...Object.fromEntries(REWARD_NUMBER_FIELDS.map((field) => [field, whole(values[field])])) }),
      });
      const result = (await response.json()) as { settings?: RewardSettings; error?: keyof typeof a.errors };
      if (!response.ok || !result.settings) {
        setSaid({ ok: false, text: (result.error && a.errors[result.error]) || t.common.errors.generic });
        return;
      }
      setSaved(result.settings);
      setSaid({ ok: true, text: f.saved });
      router.refresh();
    } catch {
      setSaid({ ok: false, text: t.common.errors.network });
    } finally {
      setBusy(false);
    }
  }
  /** What each field pays for or limits, shown on hover (task-rewards.ts and its callers decide the tasks). */
  const about: Partial<Record<RewardNumberField, string>> = {
    withdrawableInvites: f.withdrawableInvitesHint,
    withdrawableInvitesPerInviter: f.withdrawableInvitesPerInviterHint,
    firstReeCredits: f.firstReeCreditsHint,
    firstPostCredits: f.firstPostCreditsHint,
    firstHelpfulCredits: f.firstHelpfulCreditsHint,
  };
  const field = (name: RewardNumberField) => (
    <Field key={name} id={`invites-${name}`} label={<span title={about[name]}>{f[name]}</span>}>
      <InlineFields>
        <MiniInput
          id={`invites-${name}`}
          className="cn-settings-num"
          type="number"
          inputMode="numeric"
          required
          min={rewardNumberMin(name)}
          max={REWARD_NUMBER_BOUNDS[name]}
          step="1"
          value={values[name]}
          onChange={(event) => setValues({ ...values, [name]: event.target.value })}
        />
      </InlineFields>
    </Field>
  );
  return (
    <>
      <PageHead
        title={a.title}
        lede={<span title={`${a.rules} ${a.note}`}>{a.lede}</span>}
        actions={
          <Button look="primary" small type="submit" form={FORM_ID} disabled={busy}>
            {busy ? f.saving : f.save}
          </Button>
        }
      />
      {said && (
        <Note tone={said.ok ? 'ok' : 'err'} avatar={said.ok ? undefined : <CI name="alert" />} role={said.ok ? 'status' : 'alert'}>
          {said.text}
        </Note>
      )}
      {summary}
      <form id={FORM_ID} className="cn-settings-2" onSubmit={save}>
        <Panel title={f.invitesTitle}>
          <fieldset className="cn-settings-fields" disabled={busy}>
            <Switch className="cn-settings-switch" checked={enabled} title={f.invitesEnabledHint} onChange={(event) => setEnabled(event.target.checked)}>
              {f.invitesEnabled}
            </Switch>
            {INVITE_FIELDS.map(field)}
          </fieldset>
        </Panel>
        <Panel title={f.tasksTitle}>
          <fieldset className="cn-settings-fields" disabled={busy}>
            {TASK_FIELDS.map(field)}
          </fieldset>
        </Panel>
        <Fine className="cn-settings-wide">
          {fill(f.signup, { n: formatNumber(welcomeCredits, locale) })} ·{' '}
          <Link href="/admin/pricing" className="ui-link">
            {f.signupLink}
          </Link>
          {saved.revision === 'default' && <> · {f.defaults}</>}
        </Fine>
      </form>
    </>
  );
}
