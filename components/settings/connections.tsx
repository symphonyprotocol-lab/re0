'use client';

import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useEffect, useState } from 'react';
import { dnsRecordName, wellKnownUrl } from '@/lib/domain/sources';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatDateTime } from '@/i18n/format';
import { Row, Section } from '@/components/account/parts';
import { Icon } from '@/components/ui/icons';
import { Tabs } from '@/components/ui/kit/choices';
import { ConfirmDialog, Dialog } from '@/components/ui/kit/dialog';
import { Badge, Button, Field, fieldNote, Input, Note } from '@/components/ui/kit/parts';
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
 * website crawls -- add, a two-method verification wizard, remove.
 */
export function Connections({
  github,
  githubAccess,
  domains: initialDomains,
  outcome,
}: {
  github: { login: string } | null;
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
      <Section title={c.accounts}>
        <p className="ui-small">{c.accountsBody}</p>
        <Row
          icon={<Icon name="github" className="" />}
          title={
            <strong>
              GitHub {github && <Badge tone="ok">{c.connected}</Badge>}
            </strong>
          }
          note={<p>{github ? fill(c.githubConnected, { login: github.login }) : c.githubIdle}</p>}
        >
          {github ? (
            <Button small onClick={() => setDisconnecting(true)}>
              {c.disconnect}
            </Button>
          ) : (
            <form method="post" action="/api/auth/github/connect">
              <input type="hidden" name="returnTo" value="/settings?tab=connections" />
              <Button type="submit" look="primary" small>
                {c.connect}
              </Button>
            </form>
          )}
        </Row>
        <div className="acct-info">
          <p>{c.githubNote}</p>
          <p>{githubAccess.app ? c.githubAppAccess : c.githubOauthAccess}</p>
          <div className="acct-acts">
            <a className="ui-link" href={githubAccess.url} target="_blank" rel="noreferrer">
              {c.githubManage}
              <Icon name="external" className="" />
            </a>
            {github && (
              <form method="post" action="/api/auth/github/connect">
                <input type="hidden" name="returnTo" value="/settings?tab=connections" />
                <button type="submit" className="ui-link">{c.githubReconnect}</button>
              </form>
            )}
          </div>
        </div>
      </Section>

      <Section
        title={c.domains}
        aside={
          <Button
            small
            icon="plus"
            onClick={() => {
              setError('');
              setAdding(true);
            }}
          >
            {c.addDomain}
          </Button>
        }
      >
        <p className="ui-small">{c.domainsBody}</p>
        {domains.length === 0 && <p className="acct-none">{c.noDomains}</p>}
        {domains.map((domain) => (
          <Row
            key={domain.id}
            title={<strong className="acct-mono">{domain.domain}</strong>}
            note={
              <p>
                {domain.method ? c.method[domain.method] : `${c.method.dns_txt} / ${c.method.well_known}`} · {c.shared}
                {domain.checkedAt && domain.status !== 'verified' && ` · ${fill(c.lastChecked, { time: formatDateTime(domain.checkedAt, locale) })}`}
              </p>
            }
          >
            <Badge tone={domain.status === 'verified' ? 'ok' : domain.status === 'failed' ? 'err' : 'warn'} icon={domain.status === 'verified' ? 'check' : 'clock'}>
              {c.status[domain.status]}
            </Badge>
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
            <Button small look="danger" icon="trash" aria-label={`${c.remove} ${domain.domain}`} onClick={() => setRemoving(domain)}>
              {c.removeConfirm}
            </Button>
          </Row>
        ))}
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
        subtitle={c.wizardSubtitle}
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
            <p className="acct-mono">{wizard.domain.domain}</p>
            <Tabs
              id="domain-method"
              label={c.wizardVerifyTitle}
              items={(['dns_txt', 'well_known'] as const).map((method) => ({ key: method, label: c.method[method] }))}
              value={wizard.method}
              onChange={(method) => setWizard({ ...wizard, method })}
            />
            <div id="domain-method-panel" role="tabpanel" aria-labelledby={`domain-method-${wizard.method}`} className="acct-stack">
              <p className="ui-small">{wizard.method === 'dns_txt' ? c.dnsHint : c.fileHint}</p>
              <dl className="acct-facts acct-code-facts">
                {wizard.method === 'dns_txt' ? (
                  <>
                    {row(c.host, dnsRecordName(wizard.domain.domain))}
                    {row(c.type, 'TXT')}
                    {row(c.value, wizard.domain.challenge)}
                  </>
                ) : (
                  <>
                    {row(c.filePath, wellKnownUrl(wizard.domain.domain))}
                    {row(c.fileContent, wizard.domain.challenge)}
                  </>
                )}
              </dl>
            </div>
            <Button icon="copy" onClick={() => copy(wizard.domain.challenge)}>
              {c.copy}
            </Button>
            <Note>{c.either}</Note>
            {error && <Note tone="err" role="alert">{error}</Note>}
          </div>
        )}
      </Dialog>
    </>
  );
}
