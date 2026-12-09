'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CREDIT_ADJUSTMENT, ADMIN_REASON } from '@/lib/constants';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { CI } from '@/components/admin/console-icon';
import { ConfirmModal, Modal } from '@/components/admin/console-modal';
import { Button, Field, Input, Textarea, fieldNote } from '@/components/ui/kit/parts';
import { ChoiceCards, Fine, TextAction } from '@/components/ui/kit/records';
import { useToast } from '@/components/ui/toast';
import '@/components/admin/cn-users.css';

/** An endpoint's error code as the console's text: the dialog's own first, then the console's, then the generic one. Shared by the console's dialogs. */
export function useErrorText() {
  const { t } = useI18n();
  return (code: string | undefined, own: Record<string, string> = {}) =>
    (code && (own[code] ?? (t.console.errors as Record<string, string>)[code])) || t.console.errors.generic;
}

/** An error from the endpoint, at the top of a dialog. */
export function DialogError({ children }: { children: string }) {
  return children ? (
    <span className="cn-users-err" role="alert">
      {children}
    </span>
  ) : null;
}

/** 停用这个账号？ / 恢复这个账号？: what it does, then the status endpoint. */
export function UserStatusDialog({ id, disabled, open, onClose }: { id: string; disabled: boolean; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const g = t.consoleUsers.detail.toggle;
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <ConfirmModal
      open={open}
      title={disabled ? g.restoreTitle : g.disableTitle}
      icon={disabled ? 'undo' : 'ban'}
      danger={!disabled}
      footStart
      body={
        <>
          <DialogError>{error}</DialogError>
          {disabled ? g.restoreBody : g.disableBody}
        </>
      }
      confirmLabel={disabled ? g.restore : g.disable}
      busy={busy}
      onClose={() => (setError(''), onClose())}
      onConfirm={async () => {
        setBusy(true);
        setError('');
        const result = await api<{ error?: string }>(`/api/admin/users/${id}/status`, { method: 'POST', json: { disabled: !disabled } });
        setBusy(false);
        if (!result.ok) {
          setError(errorText(result.data.error));
          return;
        }
        onClose();
        toast(disabled ? g.restored : g.disabled);
        router.refresh();
      }}
    />
  );
}

/** 停用账号 / 恢复账号 (the mockup's account actions): the button and its confirmation. */
export function UserStatusButton({ id, disabled }: { id: string; disabled: boolean }) {
  const { t } = useI18n();
  const a = t.consoleUsers.detail.actions;
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button look={disabled ? 'secondary' : 'danger'} small onClick={() => setOpen(true)}>
        <CI name={disabled ? 'undo' : 'ban'} />
        {disabled ? a.restore : a.disable}
      </Button>
      <UserStatusDialog id={id} disabled={disabled} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/**
 * 调整用户 credits (the mockup's user-credits dialog): Pack or Plan, grant or
 * deduct, 1–10,000,000 whole credits and a 3–300 character reason. A Plan
 * grant needs an active Plan, so that choice is closed without one. One
 * idempotency key per opening (`requestId`): a double click or a retry
 * applies once.
 */
export function AdjustCreditsDialog({ id, name, planActive, open, requestId, onClose }: { id: string; name: string; planActive: boolean; open: boolean; requestId: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const a = t.consoleUsers.detail.adjust;
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [bucket, setBucket] = useState<'pack' | 'plan'>('pack');
  const [direction, setDirection] = useState<'grant' | 'deduct'>('grant');
  const planLocked = direction === 'grant' && !planActive;
  const close = () => {
    setError('');
    setBucket('pack');
    setDirection('grant');
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={close}
      title={a.title}
      subtitle={`${name} · ${id}`}
      icon="coins"
      footStart
      footer={
        <>
          <Button onClick={close}>{t.common.actions.cancel}</Button>
          <Button type="submit" form="adjust-form" look="primary" busy={busy}>
            {a.confirm}
          </Button>
        </>
      }
    >
      <form
        id="adjust-form"
        className="cn-users-form"
        noValidate
        onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const amount = Number(String(form.get('amount') ?? '').replaceAll(',', '').trim());
          const reason = String(form.get('reason') ?? '').trim();
          const length = Array.from(reason).length;
          if (!Number.isInteger(amount) || amount < CREDIT_ADJUSTMENT.min || amount > CREDIT_ADJUSTMENT.max) return setError(a.errors.amount);
          if (length < ADMIN_REASON.min || length > ADMIN_REASON.max) return setError(a.errors.reason);
          if (bucket === 'plan' && planLocked) return setError(a.errors.no_plan);
          setBusy(true);
          setError('');
          const result = await api<{ error?: string; delta?: number }>(`/api/admin/users/${id}/credits`, {
            method: 'POST',
            json: { bucket, direction, amount, reason, requestId },
          });
          setBusy(false);
          if (!result.ok) return setError(errorText(result.data.error, a.errors));
          close();
          const delta = result.data.delta ?? (direction === 'grant' ? amount : -amount);
          toast(fill(a.done, { delta: `${delta > 0 ? '+' : ''}${formatNumber(delta, locale)}` }));
          router.refresh();
        }}
      >
        <DialogError>{error}</DialogError>
        <div className="ui-field">
          <span className="ui-field-label">{a.bucket}</span>
          <ChoiceCards
            name="bucket"
            label={a.bucket}
            value={bucket}
            onChange={(value) => setBucket(value === 'plan' ? 'plan' : 'pack')}
            items={[
              { value: 'pack', label: a.pack, note: a.packHint },
              { value: 'plan', label: a.plan, note: a.planHint, disabled: planLocked, why: planLocked ? a.noPlan : undefined },
            ]}
          />
        </div>
        <div className="ui-field">
          <span className="ui-field-label">{a.direction}</span>
          <ChoiceCards
            name="direction"
            label={a.direction}
            value={direction}
            onChange={(value) => {
              const next = value === 'deduct' ? 'deduct' : 'grant';
              setDirection(next);
              if (next === 'grant' && !planActive) setBucket('pack');
            }}
            items={[
              { value: 'grant', label: a.grant },
              { value: 'deduct', label: a.deduct },
            ]}
          />
        </div>
        <Field id="credit-amount" label={a.amount} note={a.amountHint}>
          <Input id="credit-amount" name="amount" type="number" inputMode="numeric" min={CREDIT_ADJUSTMENT.min} max={CREDIT_ADJUSTMENT.max} step={1} required />
        </Field>
        <Field id="credit-reason" label={a.reason} note={a.reasonHint}>
          <Textarea id="credit-reason" name="reason" rows={2} required minLength={ADMIN_REASON.min} maxLength={ADMIN_REASON.max} aria-describedby={fieldNote('credit-reason')} />
        </Field>
        <Fine>{a.info}</Fine>
      </form>
    </Modal>
  );
}

/** 调整 credits (the mockup's account actions): the button and its dialog. */
export function AdjustCreditsButton({ id, name, planActive }: { id: string; name: string; planActive: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [requestId, setRequestId] = useState('');
  return (
    <>
      <Button
        look="primary"
        small
        onClick={() => {
          setRequestId(crypto.randomUUID());
          setOpen(true);
        }}
      >
        <CI name="coins" />
        {t.consoleUsers.detail.actions.adjust}
      </Button>
      <AdjustCreditsDialog id={id} name={name} planActive={planActive} open={open} requestId={requestId} onClose={() => setOpen(false)} />
    </>
  );
}

/** 强制吊销这个 Key？: what it does, then the audited revoke. */
export function ApiKeyRevokeDialog({ userId, userName, keyId, keyName, open, onClose }: { userId: string; userName: string; keyId: string; keyName: string; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const a = t.apiKeys.admin;
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <ConfirmModal
      open={open}
      title={a.revokeTitle}
      icon="ban"
      danger
      footStart
      body={
        <>
          <DialogError>{error}</DialogError>
          {fill(a.revokeBody, { name: userName, key: keyName })}
        </>
      }
      confirmLabel={t.consoleUsers.detail.keys.revoke}
      busy={busy}
      onClose={() => (setError(''), onClose())}
      onConfirm={async () => {
        setBusy(true);
        setError('');
        const result = await api<{ error?: string }>(`/api/admin/users/${userId}/api-keys/${keyId}`, { method: 'DELETE' });
        setBusy(false);
        if (!result.ok) {
          setError(errorText(result.data.error));
          return;
        }
        onClose();
        toast(a.revoked);
        router.refresh();
      }}
    />
  );
}

/** 强制吊销 in a key's row: a text action and its confirmation. */
export function ApiKeyRevokeButton(props: { userId: string; userName: string; keyId: string; keyName: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <TextAction onClick={() => setOpen(true)}>{t.apiKeys.admin.revoke}</TextAction>
      <ApiKeyRevokeDialog {...props} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
