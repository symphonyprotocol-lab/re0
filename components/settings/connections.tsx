'use client';

import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useEffect, useState } from 'react';
import { dnsRecordName, wellKnownUrl } from '@/lib/domain/sources';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { ProviderMark } from '@/components/settings/provider-mark';
import { fill, formatRelative } from '@/i18n/format';
import { Section } from '@/components/account/parts';
import { Icon } from '@/components/ui/icons';
import { ConfirmDialog, Dialog } from '@/components/ui/kit/dialog';
import { Badge, Button, buttonClass, Field, fieldNote, Input, Note, StateCard } from '@/components/ui/kit/parts';
import './settings-tabs.css';
import { useToast } from '@/components/ui/toast';

export interface DomainRow {
  id: string;
  domain: string;
  status: 'pending' | 'verified' | 'failed';
  method: 'dns_txt' | 'well_known' | null;
  challenge: string;
  checkedAt: string | null;
}

type Method = 'dns_txt' | 'well_known';

/**
 * `/settings?tab=connections` (prototype app.js "连接与域名"): connect or
 * disconnect GitHub for repository imports, and the domains verified for
 * website crawls -- add, a verification wizard showing both ways at once
 * (either passing verifies; v47), remove.
 */
export function Connections({
  github,
  githubAccess,
  domains: initialDomains,
  outcome,
}: {
  github: { login: string; stale?: boolean } | null;
  githubAccess: { app: boolean; url: string };
  domains: DomainRow[];
  /** `?github=` after the connect flow returned. */
  outcome: 'connected' | 'canceled' | 'failed' | null;
}) {
  const { t, locale } = useI18n();
  const c = t.settings.connections;
  const router = useRouter();
  const toast = useToast();
  const [domains, setDomains] = useState(initialDomains);
  const [disconnecting, setDisconnecting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [wizard, setWizard] = useState<{ domain: DomainRow; method: Method } | null>(null);
  const [removing, setRemoving] = useState<DomainRow | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now());

  useEffect(() => setDomains(initialDomains), [initialDomains]);
  useEffect(() => {
    if (!outcome) return;
    toast(c.outcome[outcome]);
    router.replace('/settings?tab=connections', { scroll: false });
  }, [outcome, c.outcome, router, toast]);

  const reload = async () => {
    const result = await api<{ items: DomainRow[] }>('/api/domains');
    if (result.ok) setDomains(result.data.items);
  };

  const add = async () => {
    setError('');
    setBusy(true);
    const result = await api<{ domain?: DomainRow; error?: string }>('/api/domains', { method: 'POST', json: { domain: name } });
    setBusy(false);
    if (!result.ok || !result.data.domain) {
      const code = result.data.error as keyof typeof t.settings.errors | undefined;
      return setError(code && code in t.settings.errors ? t.settings.errors[code] : t.common.errors.generic);
    }
    setAdding(false);
    setName('');
    await reload();
    setWizard({ domain: result.data.domain, method: 'dns_txt' });
  };

  const verify = async () => {
    if (!wizard) return;
    setError('');
    setBusy(true);
    const result = await api<{ outcome?: 'verified' | 'not_found' | 'unreachable'; domain?: DomainRow; error?: string }>(`/api/domains/${wizard.domain.id}/verify`, {
      method: 'POST',
      json: { method: wizard.method },
    });
    setBusy(false);
    await reload();
    if (result.data.outcome === 'verified') {
      setWizard(null);
      toast(c.verified);
      return;
    }
    setError(result.data.outcome === 'unreachable' ? c.unreachable : result.data.outcome === 'not_found' ? c.notFound : t.common.errors.generic);
  };

  const copy = async (value: string) => {
    await navigator.clipboard.writeText(value).then(() => toast(c.copied), () => toast(t.common.errors.generic));
  };

  const row = (label: string, value: string) => (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );

  return (
    <>
      <Section title="GitHub">
        <div className="set-row">
          <div>
            <b>
              <ProviderMark provider="github" />
              {github ? github.login : 'GitHub'}
            </b>
            <small>{github?.stale ? t.knowledge.addModal.githubStale : github ? `${c.connected} · ${fill(c.githubConnected, { login: github.login })}` : c.githubIdle}</small>
          </div>
          {github && !github.stale ? (
            <>
              <a className={buttonClass('secondary', { small: true })} href={githubAccess.url} target="_blank" rel="noreferrer">
                {c.githubManage}
              </a>
              <button type="button" className="set-text-btn is-err" onClick={() => setDisconnecting(true)}>
                {c.disconnect}
              </button>
            </>
          ) : (
            <>
              <form method="post" action="/api/auth/github/connect">
                <input type="hidden" name="returnTo" value="/settings?tab=connections" />
                <Button type="submit" look="primary" small>
                  {github ? c.githubReconnect : c.connect}
                </Button>
              </form>
              {/* A connection that no longer works can still be removed, next to 重新授权 (v48 gh-stale). */}
              {github && (
                <button type="button" className="set-text-btn is-err" onClick={() => setDisconnecting(true)}>
                  {c.disconnect}
                </button>
              )}
            </>
          )}
        </div>
        <p className="acct-fine">{c.githubNote}</p>
      </Section>

      <Section title={c.domains}>
        <p className="acct-fine">{c.domainsBody}</p>
        {domains.length === 0 ? (
          <StateCard icon="globe" title={c.noDomains} />
        ) : (
          <ul className="set-rows" role="list">
            {domains.map((domain) => (
              <li key={domain.id} className="set-row">
                <div>
                  <b className="acct-mono">{domain.domain}</b>
                  <small>
                    {domain.status === 'verified'
                      ? `${domain.method ? c.method[domain.method] : c.method.dns_txt} · ${c.shared}`
                      : domain.checkedAt
                        ? fill(c.lastChecked, { time: formatRelative(domain.checkedAt, now, locale, t.discover.public.qa.justNow) })
                        : `${c.method.dns_txt} / ${c.method.well_known}`}
                  </small>
                </div>
                <Badge tone={domain.status === 'verified' ? 'ok' : domain.status === 'failed' ? 'err' : 'warn'}>{c.status[domain.status]}</Badge>
                {domain.status !== 'verified' && (
                  <Button
                    small
                    onClick={() => {
                      setError('');
                      setWizard({ domain, method: domain.method ?? 'dns_txt' });
                    }}
                  >
                    {c.continue}
                  </Button>
                )}
                <button type="button" className="set-text-btn is-err" aria-label={`${c.remove} ${domain.domain}`} onClick={() => setRemoving(domain)}>
                  <Icon name="trash" className="" />
                  {c.remove}
                </button>
              </li>
            ))}
          </ul>
        )}
        <Button
          small
          icon="plus"
          className="set-start"
          onClick={() => {
            setError('');
            setAdding(true);
          }}
        >
          {c.addDomain}
        </Button>
      </Section>

      <ConfirmDialog
        open={disconnecting}
        title={c.disconnectTitle}
        body={c.disconnectBody}
        confirmLabel={c.disconnect}
        danger
        icon="link"
        onClose={() => setDisconnecting(false)}
        onConfirm={async () => {
          setDisconnecting(false);
          const result = await api('/api/auth/github/connect', { method: 'DELETE' });
          if (!result.ok) return toast(t.common.errors.generic);
          router.refresh();
        }}
      />

      <ConfirmDialog
        open={Boolean(removing)}
        title={c.removeTitle}
        body={
          <>
            <p className="acct-mono">{removing?.domain}</p>
            <p>{c.removeBody}</p>
          </>
        }
        confirmLabel={c.removeConfirm}
        danger
        icon="trash"
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          const domain = removing!;
          setRemoving(null);
          await api(`/api/domains/${domain.id}`, { method: 'DELETE' });
          await reload();
        }}
      />

      <Dialog
        open={adding}
        onClose={() => setAdding(false)}
        title={c.wizardAddTitle}
        subtitle={c.wizardSubtitle}
        icon="globe"
        small
        footer={
          <>
            <Button look="white" onClick={() => setAdding(false)}>
              {t.common.actions.cancel}
            </Button>
            <Button type="submit" form="domain-form" look="primary" busy={busy}>
              {c.next}
            </Button>
          </>
        }
      >
        <form
          id="domain-form"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <Field id="domain-name" label={c.domainLabel} hint={c.domainHint} error={error}>
            <Input id="domain-name" className="acct-mono" value={name} placeholder="docs.example.com" maxLength={253} required data-autofocus="" autoComplete="off" autoCapitalize="none" spellCheck={false} aria-invalid={Boolean(error) || undefined} aria-describedby={fieldNote('domain-name')} onChange={(event) => setName(event.target.value)} />
          </Field>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(wizard)}
        onClose={() => setWizard(null)}
        title={c.wizardVerifyTitle}
        icon="shield"
        footer={
          <>
            <Button look="white" onClick={() => setWizard(null)}>
              {t.common.actions.cancel}
            </Button>
            <Button look="primary" onClick={verify} busy={busy}>
              {c.verify}
            </Button>
          </>
        }
      >
        {wizard && (
          <div className="acct-stack">
            <p className="acct-fine">{c.either}</p>
            <section className="set-verify">
              <h3>{c.method.dns_txt}</h3>
              <p className="acct-fine">{c.dnsHint}</p>
              <dl>
                {row(c.host, dnsRecordName(wizard.domain.domain))}
                {row(c.type, 'TXT')}
                {row(c.value, wizard.domain.challenge)}
              </dl>
            </section>
            <section className="set-verify">
              <h3>{c.method.well_known}</h3>
              <p className="acct-fine">{c.fileHint}</p>
              <dl>
                {row(c.filePath, wellKnownUrl(wizard.domain.domain))}
                {row(c.fileContent, wizard.domain.challenge)}
              </dl>
              <button type="button" className="set-text-btn" onClick={() => copy(wizard.domain.challenge)}>
                <Icon name="copy" className="" />
                {c.copy}
              </button>
            </section>
            {error && (
              <Note tone="err" icon="alert" role="alert">
                {error}
              </Note>
            )}
          </div>
        )}
      </Dialog>
    </>
  );
}
