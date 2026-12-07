'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { CI } from '@/components/admin/console-icon';
import { ReasonDialog } from '@/components/admin/payout-forms';
import { useToast } from '@/components/ui/toast';
import { Button, Checkbox, Note, StateCard } from '@/components/ui/kit/parts';
import { Fine, Panel, TextAction } from '@/components/ui/kit/records';
import './cn-money.css';

type Slot = 'document' | 'selfie';
type Files = Record<Slot, { url: string; expiresAt: string } | null>;
type View = { phase: 'loading' } | { phase: 'live'; files: Files; expiresAt: number } | { phase: 'expired' } | { phase: 'deleted' } | { phase: 'failed' };

/**
 * The two images side by side (prototype manual-kyc.js `refreshPreviews`):
 * signed links fetched on arrival and on "重新获取预览", each fetch audited
 * on the server, and both previews dropped when the 60 seconds are up, so a
 * page left open shows nothing until renewed.
 */
export function KycFiles({ id, available }: { id: string; available: boolean }) {
  const { t } = useI18n();
  const d = t.consolePayouts.kycDetail;
  const [view, setView] = useState<View>(available ? { phase: 'loading' } : { phase: 'deleted' });
  const [now, setNow] = useState(() => Date.now());
  const started = useRef(false);

  const load = useCallback(async () => {
    setView({ phase: 'loading' });
    const result = await api<{ deleted?: boolean; files?: Files; expiresAt?: string | null }>(`/api/admin/kyc/${id}/files`, { method: 'POST', json: {} });
    if (!result.ok || !result.data.files) return setView({ phase: 'failed' });
    if (result.data.deleted) return setView({ phase: 'deleted' });
    setNow(Date.now());
    setView({ phase: 'live', files: result.data.files, expiresAt: Date.parse(result.data.expiresAt ?? '') || Date.now() + 60_000 });
  }, [id]);

  useEffect(() => {
    if (!available || started.current) return;
    started.current = true;
    void load();
  }, [available, load]);

  useEffect(() => {
    if (view.phase !== 'live') return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= view.expiresAt) setView({ phase: 'expired' });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [view]);

  const seconds = view.phase === 'live' ? Math.max(0, Math.ceil((view.expiresAt - now) / 1000)) : 0;
  const notice = view.phase === 'live' ? fill(d.noticeLive, { s: seconds }) : view.phase === 'expired' ? d.noticeExpired : view.phase === 'deleted' ? d.noticeDeleted : d.notice;

  const state = (title: string, body?: string, retry = false) => (
    <StateCard
      icon="image"
      title={title}
      body={body}
      error={retry}
      actions={
        retry ? (
          <Button small onClick={() => void load()}>
            <CI name="refresh" />
            {d.retry}
          </Button>
        ) : undefined
      }
    />
  );

  return (
    <Panel
      title={d.compare}
      actions={
        available && (view.phase === 'live' || view.phase === 'expired') ? (
          <TextAction onClick={() => void load()}>
            <CI name="refresh" />
            {d.renew}
          </TextAction>
        ) : undefined
      }
    >
      {view.phase === 'failed' ? (
        state(d.loadFailed, undefined, true)
      ) : view.phase === 'expired' ? (
        state(d.expiredTitle, d.expiredBody)
      ) : view.phase === 'deleted' ? (
        state(d.deletedTitle, d.deletedBody)
      ) : (
        <div className="cn-halves">
          {(['document', 'selfie'] as const).map((slot) => {
            const file = view.phase === 'live' ? view.files[slot] : null;
            return (
              <figure key={slot} className="cn-money-doc" id={`kyc-preview-${slot}`}>
                {file ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a 60-second signed link, never optimised or cached
                  <img src={file.url} alt={slot === 'document' ? d.documentAlt : d.selfieAlt} referrerPolicy="no-referrer" />
                ) : (
                  <span className="cn-doc">
                    <span>
                      <CI name={slot === 'document' ? 'image' : 'camera'} /> {view.phase === 'loading' ? d.loading : view.phase === 'live' ? d.noneTitle : slot === 'document' ? d.document : d.selfie}
                    </span>
                  </span>
                )}
                <figcaption>
                  <b>{slot === 'document' ? d.document : d.selfie}</b> · {slot === 'document' ? d.documentHint : d.selfieHint}
                </figcaption>
              </figure>
            );
          })}
        </div>
      )}
      <Fine>
        <span id="kyc-preview-notice" role="status">
          {notice}
        </span>
      </Fine>
    </Panel>
  );
}

/**
 * The newest pending submission's decision (the mockup's 决定 card): "我已完成
 * 审核" must be ticked to approve, and the approval is confirmed first
 * (an optional note for the user goes in that step); rejecting asks for a
 * 3–300 character reason, which the user reads. While submissions are
 * closed, the rejection says the user cannot resubmit. An expired document
 * cannot be approved.
 */
export function KycDecision({ id, name, submissionsOpen, expired = false }: { id: string; name: string; submissionsOpen: boolean; expired?: boolean }) {
  const { t } = useI18n();
  const d = t.consolePayouts.kycDetail;
  const c = t.consoleConfirm.kyc;
  const errors = t.consolePayouts.errors as Record<string, string>;
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<'verified' | 'rejected' | null>(null);
  const [matched, setMatched] = useState(false);
  const [asking, setAsking] = useState<'verified' | 'rejected' | null>(null);
  const [error, setError] = useState('');

  async function send(decision: 'verified' | 'rejected', reason: string) {
    setBusy(decision);
    setError('');
    const result = await api<{ error?: string }>(`/api/admin/kyc/${id}/${decision === 'verified' ? 'approve' : 'reject'}`, { method: 'POST', json: { matched, reason } });
    setBusy(null);
    if (!result.ok) {
      setError(errors[result.data.error ?? ''] ?? (t.console.errors as Record<string, string>)[result.data.error ?? ''] ?? t.console.errors.generic);
      return;
    }
    setAsking(null);
    toast(decision === 'verified' ? d.approved : d.rejected);
    router.refresh();
  }

  return (
    <Panel title={d.decision}>
      {expired && (
        <Note tone="err" role="alert">
          {errors.expired}
        </Note>
      )}
      <Checkbox name="matched" checked={matched} disabled={expired} onChange={(event) => setMatched(event.target.checked)}>
        {d.matched}
      </Checkbox>
      {error && !asking && (
        <Note tone="err" role="alert">
          {error}
        </Note>
      )}
      <div className="cn-acts">
        <Button
          look="primary"
          small
          disabled={busy !== null || expired}
          onClick={() => {
            if (!matched) return setError(errors.matched!);
            setError('');
            setAsking('verified');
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
            setError('');
            setAsking('rejected');
          }}
        >
          {d.reject}
        </Button>
      </div>
      <ReasonDialog
        key={`approve-${asking === 'verified'}`}
        open={asking === 'verified'}
        onClose={() => setAsking(null)}
        title={c.approveTitle}
        body={fill(c.approveBody, { name })}
        label={d.approveNote}
        confirmLabel={c.approve}
        icon="check"
        required={false}
        busy={busy === 'verified'}
        error={asking === 'verified' ? error : undefined}
        onConfirm={(reason) => void send('verified', reason)}
      />
      <ReasonDialog
        key={`reject-${asking === 'rejected'}`}
        open={asking === 'rejected'}
        onClose={() => setAsking(null)}
        title={c.rejectTitle}
        body={fill(submissionsOpen ? c.rejectBody : c.rejectBodyClosed, { name })}
        label={d.reasonLabel}
        confirmLabel={c.reject}
        danger
        busy={busy === 'rejected'}
        error={asking === 'rejected' ? error : undefined}
        onConfirm={(reason) => void send('rejected', reason)}
      />
    </Panel>
  );
}
