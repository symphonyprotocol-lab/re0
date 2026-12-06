'use client';

import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useState } from 'react';
import { ADMIN_PASSWORD_MIN } from '@/lib/constants';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { CI, type ConsoleIconName } from '@/components/admin/console-icon';
import { Button, Field, Input as KitInput, Note, fieldNote } from '@/components/ui/kit/parts';

export function Input({ id, label, hint, note, ...rest }: { id: string; label: string; hint?: string; note?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field id={id} label={label} note={note} hint={hint}>
      <KitInput id={id} aria-describedby={hint ? fieldNote(id) : undefined} {...rest} />
    </Field>
  );
}

/** The authenticator step of setup and enrolment (the mockup's cn-totp), with a real, scannable code. */
export function TotpSetup({ qr, secret, account }: { qr: string; secret: string; account?: string }) {
  const { t } = useI18n();
  const s = t.admin.setup;
  return (
    <div className="cn-totp">
      <div className="cn-qr">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={qr} alt={s.qrLabel} width={96} height={96} />
      </div>
      <div>
        <b>{s.totpTitle}</b>
        <small>{s.totpBody}</small>
        <small className="cn-mono">{secret.replace(/(.{4})(?=.)/g, '$1 ')}</small>
        {account && <small>RE0 Console · {account}</small>}
      </div>
    </div>
  );
}

/** The six-digit code field every form ends with. */
export function Totp() {
  const { t } = useI18n();
  return (
    <Input
      id="admin-totp"
      name="code"
      inputMode="numeric"
      pattern="[0-9]{6}"
      maxLength={6}
      required
      autoComplete="one-time-code"
      placeholder={t.admin.login.totpPlaceholder}
      label={t.admin.login.totp}
      title={t.admin.login.totpHint}
    />
  );
}

/** What went wrong, or a notice (`tone`), above the fields. */
export function FormError({ message, tone = 'err', icon = 'alert' }: { message: string; tone?: 'err' | 'info'; icon?: ConsoleIconName }) {
  return message ? (
    <Note tone={tone} role={tone === 'err' ? 'alert' : 'status'} avatar={<CI name={icon} />}>
      {message}
    </Note>
  ) : null;
}

export function Submit({ busy, disabled = false, label, icon }: { busy: boolean; disabled?: boolean; label: string; icon?: ConsoleIconName }) {
  return (
    <Button type="submit" look="primary" busy={busy} disabled={disabled} className="cn-submit">
      {!busy && icon && <CI name={icon} />}
      {label}
    </Button>
  );
}

/** `next` is already checked by the page (`safeAdminNext`), falling back to the overview. */
export function AdminLoginForm({ next = '/admin/overview', notice }: { next?: string; notice?: { text: string; tone: 'err' | 'info' } }) {
  const { t } = useI18n();
  const router = useRouter();
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <form
      id="admin-login-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setBusy(true);
        setError('');
        setLocked(false);
        const result = await api<{ error?: string; retryAfter?: number }>('/api/admin/auth/login', {
          method: 'POST',
          json: { email: form.get('email'), password: form.get('password'), code: form.get('code') },
        });
        setBusy(false);
        if (!result.ok && result.data.error === 'too_many_attempts') {
          /* The mockup's 登录锁定: the button rests until the lock ends (the server still decides). */
          const wait = Math.max(1, result.data.retryAfter ?? 60) * 1000;
          setLocked(true);
          setTimeout(() => {
            setLocked(false);
            setError('');
          }, wait);
          return setError(fill(t.admin.login.tooMany, { minutes: Math.max(1, Math.ceil((result.data.retryAfter ?? 60) / 60)) }));
        }
        if (!result.ok) return setError(t.admin.login.failed);
        router.push(next);
        router.refresh();
      }}
    >
      {error ? <FormError message={error} icon={locked ? 'lock' : 'alert'} /> : notice && <FormError message={notice.text} tone={notice.tone} icon={notice.tone === 'info' ? 'clock' : 'alert'} />}
      <Input id="admin-email" name="email" type="email" required autoComplete="username" label={t.admin.login.email} />
      <Input id="admin-password" name="password" type="password" required autoComplete="current-password" label={t.admin.login.password} />
      <Totp />
      <Submit busy={busy} disabled={locked} label={t.admin.login.submit} icon="lock" />
      <Note tone="info" avatar={<CI name="help" />}>
        <b>{t.admin.login.helpTitle}</b> {t.admin.login.help}
      </Note>
    </form>
  );
}

/** The first-run form: the TOTP secret is minted by the server and travels sealed, so the browser cannot pick its own. */
export function AdminBootstrapForm({ sealedSecret, secret, qr }: { sealedSecret: string; secret: string; qr: string }) {
  const { t } = useI18n();
  const s = t.admin.setup;
  const router = useRouter();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      id="admin-setup-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setBusy(true);
        setError('');
        const result = await api<{ error?: string }>('/api/admin/auth/bootstrap', {
          method: 'POST',
          json: { name: form.get('name'), email: form.get('email'), password: form.get('password'), code: form.get('code'), sealedSecret },
        });
        setBusy(false);
        if (result.ok) {
          router.push('/admin/overview');
          router.refresh();
          return;
        }
        const code = result.data.error;
        if (code === 'bootstrap_closed') {
          setError(s.closed);
          router.refresh();
          return;
        }
        setError(code && code in s.errors ? s.errors[code as keyof typeof s.errors] : t.common.errors.generic);
      }}
    >
      <FormError message={error} />
      <Input id="admin-name" name="name" required maxLength={40} placeholder="RE0 Admin" label={s.name} />
      <Input id="admin-email" name="email" type="email" required autoComplete="username" label={t.admin.login.email} />
      <Input id="admin-password" name="password" type="password" required minLength={ADMIN_PASSWORD_MIN} autoComplete="new-password" note={s.passwordHint} label={t.admin.login.password} />
      <TotpSetup qr={qr} secret={secret} account="owner" />
      <Totp />
      <Submit busy={busy} label={s.submit} />
    </form>
  );
}

/**
 * An invited administrator's enrolment (`/admin/login?invite=…`): who is
 * enrolling is fixed by the link, the TOTP secret is minted by the server and
 * travels sealed; a password and the first code finish it and sign in.
 */
export function AdminEnrolForm({ token, name, email, sealedSecret, secret, qr }: { token: string; name: string; email: string; sealedSecret: string; secret: string; qr: string }) {
  const { t } = useI18n();
  const s = t.admin.setup;
  const e = t.consoleRees.enrol;
  const router = useRouter();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      id="admin-enrol-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setBusy(true);
        setError('');
        const result = await api<{ error?: string }>('/api/admin/auth/enrol', {
          method: 'POST',
          json: { token, password: form.get('password'), code: form.get('code'), sealedSecret },
        });
        setBusy(false);
        if (result.ok) {
          router.push('/admin/overview');
          router.refresh();
          return;
        }
        const code = result.data.error;
        setError(code && code in e.errors ? e.errors[code as keyof typeof e.errors] : t.common.errors.generic);
      }}
    >
      <FormError message={error} />
      <Input id="admin-name" value={name} readOnly label={e.name} />
      <Input id="admin-email" type="email" value={email} readOnly autoComplete="username" label={e.email} />
      <Input id="admin-password" name="password" type="password" required minLength={ADMIN_PASSWORD_MIN} autoComplete="new-password" note={s.passwordHint} label={e.password} />
      <TotpSetup qr={qr} secret={secret} account={email} />
      <Totp />
      <Submit busy={busy} label={e.submit} />
      <Link href="/admin/login" className="cn-lfine">
        {t.admin.login.existing}
      </Link>
    </form>
  );
}
