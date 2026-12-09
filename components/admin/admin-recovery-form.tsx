'use client';

import { useEffect, useRef, useState } from 'react';
import { FormError, Input, Submit, Totp, TotpSetup } from '@/components/admin/admin-auth-forms';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { buttonClass } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { api } from '@/lib/client/upload';
import { ADMIN_PASSWORD_MIN } from '@/lib/constants';
import { heldToken, takeFragment } from '@/lib/http/recovery-token';

interface Challenge {
  name: string;
  email: string;
  kind: 'reset' | 'enable';
  secret: string;
  sealedSecret: string;
  qr: string;
}

type Failure = { error?: string; retryAfter?: number };

/**
 * The recovery form (`/admin/recover#<token>`). The page has already taken
 * the token off the address (lib/http/recovery-token.ts). It is kept only in
 * this page's memory, so a reload needs the link again, and sent only in a
 * request body.
 */
export function AdminRecoveryForm() {
  const { t } = useI18n();
  const r = t.consoleRecovery;
  const token = useRef('');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [error, setError] = useState('');
  const [phase, setPhase] = useState<'opening' | 'closed' | 'form' | 'done'>('opening');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [retry, setRetry] = useState(false);

  const explain = (data: Failure) => {
    if (data.error === 'too_many_attempts') return fill(t.admin.login.tooMany, { minutes: Math.max(1, Math.ceil((data.retryAfter ?? 60) / 60)) });
    return data.error && data.error in r.errors ? r.errors[data.error as keyof typeof r.errors] : t.common.errors.generic;
  };

  useEffect(() => {
    /* The effect below opens it. */
    token.current ||= heldToken();
    const onHashChange = () => {
      const next = takeFragment();
      if (!next) return;
      token.current = next;
      setAttempt((value) => value + 1);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    const aborter = new AbortController();
    setChallenge(null);
    setError('');
    setRetry(false);
    setPhase('opening');
    if (!token.current) {
      setError(r.missing);
      setPhase('closed');
      return;
    }
    void api<Challenge & Failure>('/api/admin/auth/recover/open', { method: 'POST', json: { token: token.current }, signal: aborter.signal }).then((result) => {
      if (aborter.signal.aborted) return;
      if (!result.ok) {
        setError(explain(result.data));
        setRetry(result.data.error !== 'recovery_invalid');
        setPhase('closed');
        return;
      }
      setChallenge(result.data);
      setPhase('form');
    });
    return () => aborter.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per link; the texts do not change under the page
  }, [attempt]);

  if (phase === 'done') {
    return (
      <form>
        <p role="status" className="cn-note-line">{r.done}</p>
        <Link href="/admin/login" className={buttonClass('primary', { className: 'cn-submit' })}>
          {r.signIn}
        </Link>
      </form>
    );
  }
  if (phase !== 'form' || !challenge) {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setAttempt((value) => value + 1);
        }}
      >
        {phase === 'opening' ? <p role="status" className="cn-note-line">{r.opening}</p> : <FormError message={error} />}
        {retry && <Submit busy={false} label={r.retry} />}
      </form>
    );
  }
  return (
    <form
      id="admin-recovery-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setError('');
        if (form.get('password') !== form.get('confirm')) return setError(r.errors.confirm);
        setBusy(true);
        const result = await api<Failure>('/api/admin/auth/recover', {
          method: 'POST',
          json: { token: token.current, password: form.get('password'), code: form.get('code'), sealedSecret: challenge.sealedSecret },
        });
        setBusy(false);
        if (result.ok) {
          token.current = '';
          setChallenge(null);
          return setPhase('done');
        }
        setError(explain(result.data));
      }}
    >
      <FormError message={error} />
      <p className="cn-note-line">{challenge.kind === 'enable' ? r.enableNote : r.resetNote}</p>
      <Input id="admin-name" value={challenge.name} readOnly label={r.name} />
      <Input id="admin-email" type="email" value={challenge.email} readOnly autoComplete="username" label={r.email} />
      <Input id="admin-password" name="password" type="password" required minLength={ADMIN_PASSWORD_MIN} maxLength={256} autoComplete="new-password" placeholder={t.admin.setup.passwordHint} label={r.password} />
      <Input id="admin-password-confirm" name="confirm" type="password" required minLength={ADMIN_PASSWORD_MIN} maxLength={256} autoComplete="new-password" label={r.confirm} />
      <TotpSetup qr={challenge.qr} secret={challenge.secret} />
      <Totp />
      <Submit busy={busy} label={r.submit} />
    </form>
  );
}
