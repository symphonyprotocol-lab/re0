'use client';

/**
 * The console's 新建用户 (on the users list) and 新建 Ree (on a user's Rees
 * tab). Pages render these only while ADMIN_CREATE_ACCOUNTS is on, and the
 * routes behind them refuse while it is off (lib/http/admin-create.ts).
 */
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { DISPLAY_NAME_MAX, QUERY_FEE, REE_CATEGORIES, REE_LIMITS } from '@/lib/constants';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { CI } from '@/components/admin/console-icon';
import { Modal } from '@/components/admin/console-modal';
import { Button, Checkbox, Field, Input, Note, Select, Textarea, fieldNote } from '@/components/ui/kit/parts';
import { ChoiceCards, Fine, textActionClass } from '@/components/ui/kit/records';
import { useToast } from '@/components/ui/toast';
import '@/components/admin/cn-users.css';

type Found = { id: string; login: string; name: string | null; avatarUrl: string | null; existingUserId: string | null };

/** An error from the endpoint, at the top of a dialog. */
function DialogError({ children }: { children: string }) {
  return children ? (
    <span className="cn-users-err" role="alert">
      {children}
    </span>
  ) : null;
}

function useErrorText() {
  const { t } = useI18n();
  return (code: string | undefined, own: Record<string, string>) => (code && (own[code] ?? (t.console.errors as Record<string, string>)[code])) || t.console.errors.generic;
}

/** 新建用户: a GitHub user (looked up and confirmed first) or a console-only account, then that user's page. */
export function CreateUserButton({ welcomeCredits }: { welcomeCredits: number }) {
  const { t, locale } = useI18n();
  const c = t.consoleCreate.user;
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'github' | 'console'>('github');
  const [login, setLogin] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [finding, setFinding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => {
    setOpen(false);
    setKind('github');
    setLogin('');
    setFound(null);
    setError('');
  };
  const find = async () => {
    setFinding(true);
    setError('');
    setFound(null);
    const result = await api<Found & { error?: string }>(`/api/admin/users/github?${new URLSearchParams({ login: login.trim() })}`);
    setFinding(false);
    if (!result.ok) return setError(errorText(result.data.error, c.errors));
    setFound(result.data);
  };
  return (
    <>
      <Button look="primary" small onClick={() => setOpen(true)}>
        <CI name="plus" />
        {c.open}
      </Button>
      <Modal
        open={open}
        onClose={close}
        title={c.title}
        subtitle={c.subtitle}
        icon="users"
        footStart
        footer={
          <>
            <Button onClick={close}>{t.common.actions.cancel}</Button>
            <Button type="submit" form="create-user-form" look="primary" busy={busy} disabled={kind === 'github' && (!found || Boolean(found.existingUserId))}>
              {c.create}
            </Button>
          </>
        }
      >
        <form
          id="create-user-form"
          className="cn-users-form"
          noValidate
          onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const name = String(form.get('name') ?? '').trim();
            const email = String(form.get('email') ?? '').trim();
            const lang = String(form.get('lang') ?? locale);
            if (kind === 'github' && !found) return setError(c.errors.github_unconfirmed);
            if (kind === 'console' && !name) return setError(c.errors.name);
            if (!email) return setError(c.errors.email);
            setBusy(true);
            setError('');
            const payload = kind === 'github' ? { kind, login: found!.login, githubId: found!.id, name, email, lang } : { kind, name, email, lang };
            const result = await api<{ id?: string; error?: string }>('/api/admin/users', { method: 'POST', json: payload });
            setBusy(false);
            if (!result.ok || !result.data.id) return setError(errorText(result.data.error, c.errors));
            close();
            toast(c.done);
            router.push(`/admin/users/${result.data.id}`);
          }}
        >
          <DialogError>{error}</DialogError>
          <div className="ui-field">
            <span className="ui-field-label">{c.kind}</span>
            <ChoiceCards
              name="kind"
              label={c.kind}
              value={kind}
              onChange={(value) => {
                setKind(value === 'console' ? 'console' : 'github');
                setError('');
              }}
              items={[
                { value: 'github', label: c.github, note: c.githubNote },
                { value: 'console', label: c.console, note: c.consoleNote },
              ]}
            />
          </div>
          {kind === 'github' && (
            <>
              <Field id="create-user-login" label={c.login} note={c.loginHint}>
                <span className="cn-acts">
                  <Input
                    id="create-user-login"
                    name="login"
                    autoComplete="off"
                    spellCheck={false}
                    value={login}
                    maxLength={40}
                    aria-describedby={fieldNote('create-user-login')}
                    onChange={(event) => {
                      setLogin(event.target.value);
                      setFound(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        if (login.trim()) void find();
                      }
                    }}
                  />
                  <Button small busy={finding} disabled={!login.trim()} onClick={() => void find()}>
                    {finding ? c.finding : c.find}
                  </Button>
                </span>
              </Field>
              {found && (
                <Note
                  tone={found.existingUserId ? 'warn' : 'info'}
                  avatar={found.avatarUrl ? <img src={found.avatarUrl} alt="" width={34} height={34} style={{ borderRadius: '50%' }} /> : undefined}
                  action={found.existingUserId ? <Link className={textActionClass()} href={`/admin/users/${found.existingUserId}`}>
                        {c.openExisting}
                      </Link> : undefined}
                >
                  <strong>{found.name ?? found.login}</strong> · @{found.login} · {fill(c.githubId, { id: found.id })}
                  <br />
                  {found.existingUserId ? c.exists : c.confirmed}
                </Note>
              )}
            </>
          )}
          <Field id="create-user-name" label={c.name} note={kind === 'github' ? c.nameGithubHint : c.nameConsoleHint}>
            <Input id="create-user-name" name="name" maxLength={DISPLAY_NAME_MAX} required={kind === 'console'} aria-describedby={fieldNote('create-user-name')} />
          </Field>
          <Field id="create-user-email" label={c.email} note={kind === 'github' ? c.emailGithubHint : c.emailConsoleHint}>
            <Input id="create-user-email" name="email" type="email" autoComplete="off" maxLength={254} required aria-describedby={fieldNote('create-user-email')} />
          </Field>
          <div className="ui-field">
            <span className="ui-field-label">{c.lang}</span>
            <Select name="lang" aria-label={c.lang} defaultValue={locale}>
              <option value="zh">{c.langs.zh}</option>
              <option value="en">{c.langs.en}</option>
            </Select>
          </div>
          <Fine>{fill(c.reward, { credits: formatNumber(welcomeCredits, locale) })}</Fine>
        </form>
      </Modal>
    </>
  );
}

/** 新建 Ree under a user's account: the wizard's fields, free as on the site. */
export function CreateReeButton({ userId, userName }: { userId: string; userName: string }) {
  const { t } = useI18n();
  const c = t.consoleCreate.ree;
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => {
    setOpen(false);
    setError('');
  };
  return (
    <>
      <Button look="primary" small onClick={() => setOpen(true)}>
        <CI name="plus" />
        {c.open}
      </Button>
      <Modal
        open={open}
        onClose={close}
        title={c.title}
        subtitle={fill(c.subtitle, { name: userName })}
        icon="book"
        footStart
        footer={
          <>
            <Button onClick={close}>{t.common.actions.cancel}</Button>
            <Button type="submit" form="create-ree-form" look="primary" busy={busy}>
              {c.create}
            </Button>
          </>
        }
      >
        <form
          id="create-ree-form"
          className="cn-users-form"
          noValidate
          onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const name = String(form.get('name') ?? '').trim();
            const fee = Number(String(form.get('queryFee') ?? '').replaceAll(',', '').trim() || '0');
            if (!name) return setError(c.errors.name);
            if (!form.get('category')) return setError(c.errors.category);
            if (!Number.isInteger(fee) || fee < QUERY_FEE.min || fee > QUERY_FEE.max) return setError(c.errors.fee);
            setBusy(true);
            setError('');
            const result = await api<{ id?: string; error?: string }>(`/api/admin/users/${userId}/rees`, {
              method: 'POST',
              json: {
                name,
                description: String(form.get('description') ?? ''),
                category: String(form.get('category')),
                systemPrompt: String(form.get('systemPrompt') ?? ''),
                queryFee: fee,
                isPublic: form.get('isPublic') === 'on',
              },
            });
            setBusy(false);
            if (!result.ok) return setError(errorText(result.data.error, c.errors));
            close();
            toast(c.done);
            router.refresh();
          }}
        >
          <DialogError>{error}</DialogError>
          <Field id="create-ree-name" label={c.name}>
            <Input id="create-ree-name" name="name" maxLength={REE_LIMITS.name} required />
          </Field>
          <Field id="create-ree-description" label={c.description}>
            <Textarea id="create-ree-description" name="description" rows={2} maxLength={REE_LIMITS.description} />
          </Field>
          <div className="ui-field">
            <span className="ui-field-label">{c.category}</span>
            <Select name="category" aria-label={c.category} defaultValue="">
              <option value="" disabled>
                —
              </option>
              {REE_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {t.common.categories[category]}
                </option>
              ))}
            </Select>
          </div>
          <Field id="create-ree-fee" label={c.fee} note={c.feeHint}>
            <Input id="create-ree-fee" name="queryFee" type="number" inputMode="numeric" min={QUERY_FEE.min} max={QUERY_FEE.max} step={1} defaultValue={QUERY_FEE.default} aria-describedby={fieldNote('create-ree-fee')} />
          </Field>
          <Field id="create-ree-prompt" label={c.prompt} note={c.promptHint}>
            <Textarea id="create-ree-prompt" name="systemPrompt" rows={3} maxLength={REE_LIMITS.systemPrompt} aria-describedby={fieldNote('create-ree-prompt')} />
          </Field>
          <Checkbox name="isPublic" note={c.isPublicNote}>
            {c.isPublic}
          </Checkbox>
          <Fine>{c.free}</Fine>
        </form>
      </Modal>
    </>
  );
}
