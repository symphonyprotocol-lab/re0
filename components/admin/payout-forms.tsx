'use client';

import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useId, useState, type ReactNode } from 'react';
import { ADMIN_REASON, PAYOUT_TRANSFER_ID_MAX } from '@/lib/constants';
import { creditsToCents, formatCentsUsd as usd, liveFeeCents } from '@/lib/domain/payouts';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { CI, type ConsoleIconName } from '@/components/admin/console-icon';
import { useConfirmStep } from '@/components/admin/confirm-step';
import { Modal } from '@/components/admin/console-modal';
import { useToast } from '@/components/ui/toast';
import { Button, Field, Input, Note, Textarea, fieldNote } from '@/components/ui/kit/parts';
import { Fine, Panel } from '@/components/ui/kit/records';
import './cn-money.css';

/** Who a payout goes to, named in the confirmation of every final decision on it. */
export interface Payee {
  name: string;
  /** Where the money goes, as the confirmation names it: `PayPal a@b.c` or `USDT (TRC20) T…`. */
  to: string;
}

/** A Tron transaction hash as the field takes it: 64 hex digits (the server stores them in lower case). */
const TX_HASH = /^[0-9a-fA-F]{64}$/;

const reasonLength = (value: string) => Array.from(value.trim()).length;

/**
 * A final decision's confirmation with a reason typed in it (the mockup's
 * dlg with 原因 3–300): what it does, the reason, then 取消 and the action.
 * With `required` false the reason may stay empty (a note, say).
 */
export function ReasonDialog({
  open,
  onClose,
  onConfirm,
  title,
  body,
  label,
  confirmLabel,
  icon,
  danger = false,
  required = true,
  busy = false,
  error,
}: {
  open: boolean;
  onClose: () => void;
  /** Called with the trimmed reason once it is 3–300 characters (or empty when not required). */
  onConfirm: (reason: string) => void;
  title: string;
  body: ReactNode;
  label: string;
  confirmLabel: string;
  icon?: ConsoleIconName;
  danger?: boolean;
  required?: boolean;
  busy?: boolean;
  /** The action's own error, from the server. */
  error?: string;
}) {
  const { t } = useI18n();
  const id = useId();
  const formId = `${id}-form`;
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);
  const shown = (invalid ? (t.consolePayouts.errors as Record<string, string>).reason : '') || error || undefined;
  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={title}
      icon={icon ?? (danger ? 'alert' : 'check')}
      danger={danger}
      footer={
        <>
          <Button data-autofocus="" disabled={busy} onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button type="submit" form={formId} look={danger ? 'danger' : 'primary'} className={danger ? 'is-solid' : undefined} busy={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="cn-dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          const length = reasonLength(value);
          if ((required || length > 0) && (length < ADMIN_REASON.min || length > ADMIN_REASON.max)) return setInvalid(true);
          setInvalid(false);
          onConfirm(value.trim());
        }}
      >
        <p>{body}</p>
        <Field id={`${id}-reason`} label={label} note={`${ADMIN_REASON.min}–${ADMIN_REASON.max}`} error={shown}>
          <Textarea
            id={`${id}-reason`}
            name="reason"
            rows={3}
            maxLength={ADMIN_REASON.max}
            required={required}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            aria-invalid={shown ? true : undefined}
            aria-describedby={fieldNote(`${id}-reason`)}
          />
        </Field>
      </form>
    </Modal>
  );
}

function useAction() {
  const { t } = useI18n();
  const errors = t.consolePayouts.errors as Record<string, string>;
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ code: string; text: string } | null>(null);
  async function run(name: string, endpoint: string, body: Record<string, unknown>, done: string, next?: string): Promise<boolean> {
    setBusy(name);
    setError(null);
    const result = await api<{ error?: string }>(endpoint, { method: 'POST', json: body });
    setBusy(null);
    if (!result.ok) {
      const code = result.data.error ?? '';
      setError({ code, text: errors[code] ?? (t.console.errors as Record<string, string>)[code] ?? t.console.errors.generic });
      return false;
    }
    toast(done);
    if (next) router.push(next);
    else router.refresh();
    return true;
  }
  return { busy, error, setError: (code: string) => setError({ code, text: errors[code] ?? code }), clear: () => setError(null), run, router };
}

/**
 * 审核 (the mockup's 审核 card): approve keeps the hold and goes on to the
 * payment page; reject asks for 3–300 characters, which the user reads,
 * and releases it. `notice` is a line above the buttons (the PayPal address
 * changed); `blocked` says why approving is not possible now.
 */
export function PayoutReview({ id, credits, payee, allowed, blocked, notice, paymentHref }: { id: string; credits: number; payee: Payee; allowed: boolean; blocked?: string; notice?: ReactNode; paymentHref: string }) {
  const { t } = useI18n();
  const d = t.consolePayouts.payoutDetail;
  const c = t.consoleConfirm.payout;
  const { busy, error, setError, clear, run } = useAction();
  const amount = usd(creditsToCents(credits));
  const [note, setNote] = useState('');
  const [rejecting, setRejecting] = useState(false);
  return (
    <Panel title={d.decision}>
      {notice && <Note tone="warn" role="status">{notice}</Note>}
      {!allowed && (
        <Note tone="err" role="alert">
          {blocked ?? d.notAllowed}
        </Note>
      )}
      <Field id="review-note" label={d.note} error={error && !rejecting ? error.text : undefined}>
        <Input id="review-note" name="note" maxLength={ADMIN_REASON.max} value={note} onChange={(event) => setNote(event.target.value)} aria-describedby={fieldNote('review-note')} />
      </Field>
      <div className="cn-acts">
        <Button
          look="primary"
          small
          disabled={busy !== null || !allowed}
          onClick={() => {
            if (note.trim() && (reasonLength(note) < ADMIN_REASON.min || reasonLength(note) > ADMIN_REASON.max)) return setError('reason');
            void run('approved', `/api/admin/payouts/${id}/approve`, { note: note.trim() }, d.approved, paymentHref);
          }}
        >
          <CI name="check" />
          {d.approve}
        </Button>
        <Button
          look="danger"
          small
          disabled={busy !== null}
          onClick={() => {
            clear();
            setRejecting(true);
          }}
        >
          {d.reject}
        </Button>
      </div>
      <Fine>{d.decisionInfo}</Fine>
      <ReasonDialog
        open={rejecting}
        onClose={() => setRejecting(false)}
        title={c.rejectTitle}
        body={fill(c.rejectBody, { name: payee.name, paypal: payee.to, amount })}
        label={d.reasonLabel}
        confirmLabel={c.reject}
        danger
        busy={busy === 'rejected'}
        error={rejecting ? error?.text : undefined}
        onConfirm={async (reason) => {
          if (await run('rejected', `/api/admin/payouts/${id}/reject`, { note: reason }, d.rejected)) setRejecting(false);
        }}
      />
    </Panel>
  );
}

/**
 * 记录打款 (the mockup's 记录打款 card): the PayPal transfer id, or for USDT
 * the Tron transaction hash, and the net dollars, with the fee (requested −
 * paid) shown as it is typed; or a failure reason, which releases the hold.
 * Both are final and confirmed first. While `allowed` is false only the
 * failure can be recorded.
 */
export function PayoutPayment({ id, credits, payee, allowed, usdt = false }: { id: string; credits: number; payee: Payee; allowed: boolean; usdt?: boolean }) {
  const { t } = useI18n();
  const d = t.consolePayouts.payoutDetail;
  const c = t.consoleConfirm.payout;
  const { busy, error, setError, clear, run, router } = useAction();
  const { ask, dialog } = useConfirmStep();
  const amount = usd(creditsToCents(credits));
  const [transferId, setTransferId] = useState('');
  const [paid, setPaid] = useState('');
  const [reason, setReason] = useState('');
  const fee = paid ? liveFeeCents(paid, credits) : null;
  const max = creditsToCents(credits);
  const stale = error?.code === 'stale';
  return (
    <Panel title={d.payment}>
      <form id="manual-payout-result" className="cn-stack" onSubmit={(event) => event.preventDefault()}>
        <Field id="payout-transfer" label={usdt ? d.txHash : d.transferId} note={usdt ? d.txHashNote : d.transferNote}>
          <Input
            id="payout-transfer"
            name={usdt ? 'txHash' : 'transferId'}
            className={usdt ? 'is-mono' : undefined}
            maxLength={usdt ? 96 : PAYOUT_TRANSFER_ID_MAX}
            autoComplete="off"
            spellCheck={false}
            disabled={!allowed}
            value={transferId}
            onChange={(event) => setTransferId(event.target.value)}
          />
        </Field>
        <Field id="payout-actual" label={d.paid} note={d.paidLimit} hint={`${d.fee}: ${fee === null ? '—' : usd(fee)}`}>
          <Input
            id="payout-actual"
            name="actual"
            type="number"
            inputMode="decimal"
            min={0.01}
            max={Math.floor(max) / 100}
            step={0.01}
            placeholder={(Math.floor(max) / 100).toFixed(2)}
            title={fill(d.paidHint, { max: usd(max) })}
            disabled={!allowed}
            value={paid}
            onChange={(event) => setPaid(event.target.value)}
            aria-describedby={fieldNote('payout-actual')}
          />
        </Field>
        <Field id="payout-failure" label={d.failure} note={d.failureNote}>
          <Input id="payout-failure" name="reason" maxLength={ADMIN_REASON.max} placeholder={d.failurePlaceholder} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <div className="cn-acts">
          {error && (
            <Note tone="err" role="alert">
              {error.text}
            </Note>
          )}
          {stale && (
            <Button small onClick={() => router.refresh()}>
              {d.seeResult}
            </Button>
          )}
          <Button
            look="primary"
            small
            disabled={busy !== null || !allowed || stale}
            onClick={() => {
              if (usdt ? !TX_HASH.test(transferId.trim()) : !transferId.trim()) return setError(usdt ? 'tx_hash' : 'transfer_id');
              if (fee === null) return setError('paid_amount');
              clear();
              ask({
                title: c.paidTitle,
                footStart: true,
                body: fill(c.paidBody, { name: payee.name, paypal: payee.to, paid: usd(Math.round(Number(paid) * 100)), transfer: transferId.trim(), amount }),
                label: c.paid,
                run: async () => void (await run('paid', `/api/admin/payouts/${id}/paid`, { ...(usdt ? { txHash: transferId.trim() } : { transferId: transferId.trim() }), paid }, d.paidDone)),
              });
            }}
          >
            <CI name="check" />
            {d.markPaid}
          </Button>
          <Button
            look="danger"
            small
            disabled={busy !== null}
            onClick={() => {
              if (reasonLength(reason) < ADMIN_REASON.min || reasonLength(reason) > ADMIN_REASON.max) return setError('reason');
              clear();
              ask({
                title: c.failedTitle,
                footStart: true,
                body: fill(c.failedBody, { name: payee.name, paypal: payee.to, amount }),
                label: c.failed,
                danger: true,
                run: async () => void (await run('failed', `/api/admin/payouts/${id}/failed`, { reason: reason.trim() }, d.failedDone)),
              });
            }}
          >
            {d.markFailed}
          </Button>
        </div>
      </form>
      <Fine>{usdt ? d.paymentInfoUsdt : d.paymentInfo}</Fine>
      {dialog}
    </Panel>
  );
}
