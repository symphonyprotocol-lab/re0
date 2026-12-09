'use client';

import { useState } from 'react';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { ROLE_REASON_MAX } from '@/lib/constants';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { Modal } from '@/components/admin/console-modal';
import { Button, Field, Textarea, fieldNote } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import '@/components/admin/cn-users.css';

type Decision = 'approved' | 'rejected';

/**
 * 通过这项角色认证？ / 驳回这项角色认证？ (the mockup's verif-app and
 * verif-rej): what the decision does and a note, required to reject (1–500
 * characters, the applicant reads it) and optional to approve; then the
 * decision endpoint.
 */
export function VerificationDecisionDialog({ id, name, decision, onClose }: { id: string; name: string; decision: Decision | null; onClose: () => void }) {
  const { t } = useI18n();
  const v = t.consoleUsers.verifications.detail;
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const approve = decision === 'approved';
  const close = () => (setError(''), onClose());
  const formId = 'verification-decision';
  return (
    <Modal
      open={decision !== null}
      onClose={close}
      title={approve ? v.approveTitle : v.rejectTitle}
      icon={approve ? 'check' : 'alert'}
      danger={!approve}
      footer={
        <>
          <Button onClick={close}>{t.common.actions.cancel}</Button>
          <Button type="submit" form={formId} look={approve ? 'primary' : 'danger'} className={approve ? undefined : 'is-solid'} busy={busy}>
            {approve ? v.approveConfirm : v.rejectConfirm}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="cn-users-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!decision) return;
          const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
          const length = Array.from(reason).length;
          if ((decision === 'rejected' && length < 1) || length > ROLE_REASON_MAX) {
            setError(v.errors.reason);
            return;
          }
          setBusy(true);
          setError('');
          const result = await api<{ error?: string }>(`/api/admin/verifications/${id}/${approve ? 'approve' : 'reject'}`, { method: 'POST', json: { reason } });
          setBusy(false);
          if (!result.ok) {
            const code = result.data.error ?? '';
            setError((v.errors as Record<string, string>)[code] ?? (t.console.errors as Record<string, string>)[code] ?? t.console.errors.generic);
            return;
          }
          close();
          toast(approve ? v.approved : v.rejected);
          router.refresh();
        }}
      >
        <p>{fill(approve ? v.approveBody : v.rejectBody, { name })}</p>
        <Field id="verification-reason" label={approve ? v.note : v.reason} note={approve ? v.noteHint : `1–${ROLE_REASON_MAX}`} error={error || undefined}>
          <Textarea
            id="verification-reason"
            name="reason"
            rows={3}
            maxLength={ROLE_REASON_MAX}
            required={!approve}
            aria-invalid={error ? true : undefined}
            aria-describedby={fieldNote('verification-reason')}
          />
        </Field>
      </form>
    </Modal>
  );
}

/** 决定 on a pending request: 批准认证 and 拒绝申请, each behind its dialog. */
export function VerificationDecision({ id, name }: { id: string; name: string }) {
  const { t } = useI18n();
  const v = t.consoleUsers.verifications.detail;
  const [decision, setDecision] = useState<Decision | null>(null);
  return (
    <div className="cn-acts">
      <Button look="primary" small onClick={() => setDecision('approved')}>
        {v.approve}
      </Button>
      <Button look="danger" small onClick={() => setDecision('rejected')}>
        {v.reject}
      </Button>
      <VerificationDecisionDialog id={id} name={name} decision={decision} onClose={() => setDecision(null)} />
    </div>
  );
}
