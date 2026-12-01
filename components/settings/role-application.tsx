'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { VERIFICATION_LINK_MAX, VERIFICATION_LINKS_MAX, VERIFICATION_STATEMENT_MAX } from '@/lib/constants';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { Button, Field, Input, Note, Textarea } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';

type ErrorCode = 'statement' | 'links' | 'requirements' | 'pending' | 'cooldown' | 'role' | 'disabled' | 'failed';

/**
 * The verification application (prototype `#role-application`): a statement
 * of up to 500 characters with a live count and up to three optional links.
 * Disabled unless the server says the user may apply; the server checks the
 * threshold again on submit, and its refusal shows inline.
 */
export function RoleApplication({ eligible, note }: { eligible: boolean; note: string }) {
  const { t } = useI18n();
  const a = t.roles.apply;
  const router = useRouter();
  const toast = useToast();
  const [statement, setStatement] = useState('');
  const [links, setLinks] = useState<string[]>(() => Array.from({ length: VERIFICATION_LINKS_MAX }, () => ''));
  const [error, setError] = useState<ErrorCode | null>(null);
  const [busy, setBusy] = useState(false);
  const count = Array.from(statement).length;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!eligible || busy) return;
    const text = statement.trim();
    if (!text || Array.from(text).length > VERIFICATION_STATEMENT_MAX) {
      setError('statement');
      return;
    }
    setBusy(true);
    setError(null);
    const result = await api<{ error?: string }>('/api/account/verification', {
      method: 'POST',
      json: { statement: text, links: links.map((link) => link.trim()).filter(Boolean) },
    }).catch(() => ({ ok: false, status: 0, data: { error: 'failed' } }));
    setBusy(false);
    if (!result.ok) {
      const code = result.data.error ?? 'failed';
      setError((code in a.errors ? code : 'failed') as ErrorCode);
      return;
    }
    setStatement('');
    setLinks(links.map(() => ''));
    toast(a.submitted);
    router.refresh();
  };

  return (
    <>
      <Note tone={eligible ? 'ok' : 'info'} icon={eligible ? 'check' : 'lock'}>{note}</Note>
      <form id="role-application" className="acct-stack" onSubmit={submit} noValidate>
        <fieldset className="acct-stack" disabled={!eligible || busy}>
          <Field
            id="role-statement"
            label={a.statement}
            note={
              <span aria-live="polite" className={count > VERIFICATION_STATEMENT_MAX ? 'acct-over' : undefined}>
                {count} / {VERIFICATION_STATEMENT_MAX}
              </span>
            }
          >
            <Textarea
              id="role-statement"
              name="statement"
              rows={6}
              required
              maxLength={VERIFICATION_STATEMENT_MAX}
              value={statement}
              onChange={(event) => setStatement(event.target.value)}
              placeholder={a.statementPlaceholder}
              aria-invalid={error === 'statement' || undefined}
            />
          </Field>
          <div className="ui-field" role="group" aria-labelledby="role-links">
            <span id="role-links" className="ui-field-label">{a.links}</span>
            {links.map((link, index) => (
              <Input
                key={index}
                name="link"
                type="url"
                inputMode="url"
                maxLength={VERIFICATION_LINK_MAX}
                placeholder="https://"
                aria-label={fill(a.link, { n: index + 1 })}
                aria-invalid={error === 'links' || undefined}
                value={link}
                onChange={(event) => setLinks(links.map((value, at) => (at === index ? event.target.value : value)))}
              />
            ))}
          </div>
        </fieldset>
        {error && <Note tone="err" role="alert">{a.errors[error]}</Note>}
        <div className="acct-acts">
          <Button type="submit" look="primary" busy={busy} disabled={!eligible}>
            {a.submit}
          </Button>
        </div>
        <p className="ui-small">{a.footnote}</p>
      </form>
    </>
  );
}
