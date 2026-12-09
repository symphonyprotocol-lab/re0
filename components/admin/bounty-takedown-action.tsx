'use client';

import { useId, useState } from 'react';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { Button, Checkbox, Field, Note, Textarea, fieldNote } from '@/components/ui/kit/parts';
import { ChoiceCards } from '@/components/ui/kit/records';
import { CI } from '@/components/admin/console-icon';
import { Modal } from '@/components/admin/console-modal';

export interface WinnerTakedown {
  bounty: string;
  reward: number;
  /** The keep-public end, as the page writes it. */
  until: string;
  reclaim: number;
  /** Paid out, converted or spent: not pursued. */
  kept: number;
  inPayouts: number;
}

/**
 * 下架 Ree for a Ree that won a bounty (the mockup's console ree-down and
 * ree-down2; docs/design/bounties.md §5.4 A): the usual takedown with a
 * reason type. 违规 takes back what is left of the reward (rejecting an
 * unpaid payout request that holds part of it first) and bars the account,
 * after a tick; 其他原因 takes nothing back.
 */
export function WinnerTakedownAction({ reeId, winner, label }: { reeId: string; winner: WinnerTakedown; label: string }) {
  const { t, locale } = useI18n();
  const r = t.consoleRees.ree.takedown;
  const k = t.consoleBountyReview.takedown;
  const router = useRouter();
  const id = `takedown-${useId().replace(/\W+/g, '')}`;
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<'violation' | 'other' | ''>('');
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const n = (value: number) => formatNumber(value, locale);
  const violation = category === 'violation';

  async function submit() {
    const errors = t.consoleBountyReview.errors;
    const length = Array.from(reason.trim()).length;
    if (!category) return setError(errors.category_required);
    if (violation && !confirmed) return setError(errors.confirm_required);
    if (length < 3 || length > 300) return setError(fill(t.console.reason.invalid, { min: 3, max: 300 }));
    setBusy(true);
    setError('');
    const result = await api<{ error?: string }>(`/api/admin/rees/${reeId}/takedown`, { method: 'POST', json: { reason: reason.trim(), category, confirm: violation && confirmed } });
    setBusy(false);
    if (!result.ok) {
      const code = result.data.error ?? '';
      setError((errors as Record<string, string>)[code] ?? (t.console.errors as Record<string, string>)[code] ?? t.console.errors.generic);
      return;
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Button look="danger" small onClick={() => (setError(''), setOpen(true))}>
        {label}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={r.title}
        subtitle={r.body}
        icon="eyeoff"
        danger
        footStart
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t.common.actions.cancel}</Button>
            <Button look="danger" busy={busy} onClick={submit}>
              {violation && winner.reclaim > 0 ? fill(k.submitReclaim, { n: n(winner.reclaim) }) : k.submit}
            </Button>
          </>
        }
      >
        <div className="cn-dialog-form">
          <Note tone="info" avatar={<CI name="trophy" />}>
            {fill(k.winner, { bounty: winner.bounty, reward: n(winner.reward), date: winner.until })}
          </Note>
          <Field id={`${id}-kind`} label={k.category} note={k.required}>
            <ChoiceCards
              name={`${id}-kind`}
              label={k.category}
              value={category}
              onChange={(value) => (setCategory(value as 'violation' | 'other'), setError(''))}
              items={[
                { value: 'violation', label: <><CI name="alert" /> {k.violation}</>, note: k.violationNote },
                { value: 'other', label: <><CI name="more" /> {k.other}</>, note: k.otherNote },
              ]}
            />
          </Field>
          {violation && (
            <>
              <Note tone="err" avatar={<CI name="coins" />}>
                {winner.reclaim > 0 ? (
                  <>
                    <b>{fill(k.reclaim, { n: n(winner.reclaim) })}</b> {fill(k.reclaimBody, { reward: n(winner.reward), paid: n(winner.kept) })}
                  </>
                ) : (
                  k.reclaimNone
                )}
              </Note>
              {winner.inPayouts > 0 && (
                <Note tone="warn" avatar={<CI name="wallet" />}>
                  {fill(k.inPayout, { n: n(winner.reclaim), held: n(winner.inPayouts) })}
                </Note>
              )}
              <Note tone="warn" avatar={<CI name="ban" />}>
                {k.ban}
              </Note>
              <Checkbox checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)}>
                {fill(k.confirm, { n: n(winner.reclaim), payout: winner.inPayouts > 0 ? k.confirmPayout : '' })}
              </Checkbox>
            </>
          )}
          {category === 'other' && (
            <Note tone="ok" avatar={<CI name="check" />}>
              {k.keep}
            </Note>
          )}
          <Field id={`${id}-reason`} label={r.reason} note={r.reasonNote} error={error || undefined}>
            <Textarea id={`${id}-reason`} rows={3} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} aria-invalid={error ? true : undefined} aria-describedby={fieldNote(`${id}-reason`)} />
          </Field>
        </div>
      </Modal>
    </>
  );
}
