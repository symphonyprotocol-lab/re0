'use client';

import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useState } from 'react';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatDate, formatDateTime, formatNumber } from '@/i18n/format';
import { Row, Section } from '@/components/account/parts';
import { Tabs } from '@/components/ui/kit/choices';
import { ConfirmDialog, Dialog } from '@/components/ui/kit/dialog';
import { Badge, Button, Checkbox, Field, IconButton, Input, Note } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';

export interface ApiKeyView {
  id: string;
  name: string;
  tail: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  /** May change things through MCP (post, follow up, manage Rees), not only read and ask. */
  canWrite: boolean;
  questions: number;
  spent: number;
}

const EXPIRIES = [
  ['never', null],
  ['d30', 30],
  ['d90', 90],
  ['d365', 365],
] as const;

const PLACEHOLDER = 're0_sk_…';

function statusOf(key: ApiKeyView, now: number): 'active' | 'expired' | 'revoked' {
  if (key.revokedAt) return 'revoked';
  if (key.expiresAt && new Date(key.expiresAt).getTime() <= now) return 'expired';
  return 'active';
}

type Client = 'claude' | 'codex' | 'json';

/** Codex's entry in `~/.codex/config.toml`. It reads the key from the environment, so no key is ever in it. */
export function codexConfig(url: string) {
  return `[mcp_servers.re0]\nurl = ${JSON.stringify(url)}\nbearer_token_env_var = "RE0_API_KEY"`;
}

/** The `claude mcp add` line and a JSON config for other clients, with the key or a placeholder. */
export function connectSnippets(url: string, secret: string) {
  return {
    claude: `claude mcp add --transport http re0 ${url} --header "Authorization: Bearer ${secret}"`,
    json: JSON.stringify({ mcpServers: { re0: { type: 'http', url, headers: { Authorization: `Bearer ${secret}` } } } }, null, 2),
  };
}

/**
 * `/settings?tab=api`: API keys for the MCP server -- create one (name,
 * optional expiry, whether it may change things; the key is shown once),
 * see each one's tail, access, dates and usage, revoke -- and how to
 * connect a client. A key's access is chosen once: more needs a new key.
 */
export function ApiKeysTab({ keys: initialKeys, mcpUrl }: { keys: ApiKeyView[]; mcpUrl: string }) {
  const { t, locale } = useI18n();
  const a = t.apiKeys;
  const router = useRouter();
  const toast = useToast();
  const [keys, setKeys] = useState(initialKeys);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [expiry, setExpiry] = useState<(typeof EXPIRIES)[number][0]>('never');
  const [canWrite, setCanWrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiKeyView | null>(null);
  const [now] = useState(() => Date.now());
  const [client, setClient] = useState<Client>('claude');

  const reload = async () => {
    const result = await api<{ items: ApiKeyView[] }>('/api/account/api-keys');
    if (result.ok) setKeys(result.data.items);
  };

  const create = async () => {
    setError('');
    setBusy(true);
    const days = EXPIRIES.find(([value]) => value === expiry)![1];
    const result = await api<{ secret?: string; error?: string }>('/api/account/api-keys', { method: 'POST', json: { name, expiresInDays: days, canWrite } });
    setBusy(false);
    if (!result.ok || !result.data.secret) {
      const code = result.data.error as keyof typeof a.errors | undefined;
      return setError(code && code in a.errors ? a.errors[code] : t.common.errors.generic);
    }
    setCreating(false);
    setName('');
    setExpiry('never');
    setCanWrite(false);
    setSecret(result.data.secret);
    await reload();
  };

  const copy = async (value: string) => {
    await navigator.clipboard.writeText(value).then(() => toast(a.created.copied), () => toast(t.common.errors.generic));
  };

  const snippets: Record<Client, string> = { ...connectSnippets(mcpUrl, PLACEHOLDER), codex: codexConfig(mcpUrl) };
  const fresh = secret ? connectSnippets(mcpUrl, secret) : null;

  const code = (value: string) => (
    <div className="acct-code">
      <code>{value}</code>
      <IconButton icon="copy" label={a.connect.copy} onClick={() => copy(value)} />
    </div>
  );

  return (
    <>
      <Section title={a.connect.title}>
        <p>{a.connect.body}</p>
        <div className="ui-field">
          <span className="ui-field-label">{a.connect.url}</span>
          {code(mcpUrl)}
        </div>
        <Tabs
          id="mcp-client"
          label={t.account.api.clients}
          items={[
            { key: 'claude', label: a.connect.claude },
            { key: 'codex', label: t.account.api.codex },
            { key: 'json', label: t.account.api.other },
          ]}
          value={client}
          onChange={setClient}
        />
        <div id="mcp-client-panel" role="tabpanel" aria-labelledby={`mcp-client-${client}`} className="acct-stack">
          {client !== 'claude' && <p className="ui-small">{client === 'codex' ? t.account.api.codexNote : a.connect.json}</p>}
          {code(snippets[client])}
        </div>
        <p className="ui-small acct-break">{a.connect.tools}</p>
      </Section>

      <Section
        title={a.title}
        aside={
          <Button
            look="primary"
            small
            icon="plus"
            onClick={() => {
              setError('');
              setCreating(true);
            }}
          >
            {a.create}
          </Button>
        }
      >
        <p>{a.lede}</p>
        <Note icon="wallet">{a.spendNote}</Note>
        {keys.length === 0 && <p className="acct-none">{a.empty}</p>}
        {keys.map((key) => {
          const status = statusOf(key, now);
          return (
            <Row
              key={key.id}
              title={
                <strong>
                  {key.name} <code>re0_sk_…{key.tail}</code> <Badge tone={key.canWrite ? 'warn' : undefined}>{key.canWrite ? a.access.write : a.access.read}</Badge>
                </strong>
              }
              note={
                <>
                  <p>
                    {a.columns.created} {formatDateTime(key.createdAt, locale)} · {a.columns.lastUsed} {key.lastUsedAt ? formatDateTime(key.lastUsedAt, locale) : a.never} ·{' '}
                    {key.expiresAt ? fill(a.expires, { date: formatDate(key.expiresAt, locale) }) : a.noExpiry}
                  </p>
                  <p>{fill(a.usage, { questions: formatNumber(key.questions, locale), spent: formatNumber(key.spent, locale) })}</p>
                </>
              }
            >
              <Badge tone={status === 'active' ? 'ok' : status === 'revoked' ? 'err' : 'warn'}>{a.status[status]}</Badge>
              {status !== 'revoked' && (
                <Button small look="danger" aria-label={`${a.revoke} ${key.name}`} onClick={() => setRevoking(key)}>
                  {a.revoke}
                </Button>
              )}
            </Row>
          );
        })}
      </Section>

      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title={a.form.title}
        subtitle={a.form.subtitle}
        icon="key"
        small
        footer={
          <>
            <Button look="white" onClick={() => setCreating(false)}>
              {t.common.actions.cancel}
            </Button>
            <Button type="submit" form="api-key-form" look="primary" busy={busy}>
              {a.form.submit}
            </Button>
          </>
        }
      >
        <form
          id="api-key-form"
          className="acct-stack"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <Field id="api-key-name" label={a.form.name}>
            <Input id="api-key-name" value={name} placeholder={a.form.namePlaceholder} maxLength={60} required data-autofocus="" autoComplete="off" onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field id="api-key-expiry" label={a.form.expiry}>
            <select id="api-key-expiry" className="ui-input" value={expiry} onChange={(event) => setExpiry(event.target.value as typeof expiry)}>
              {EXPIRIES.map(([value]) => (
                <option key={value} value={value}>
                  {a.form.expiryOptions[value]}
                </option>
              ))}
            </select>
          </Field>
          <Checkbox checked={canWrite} onChange={(event) => setCanWrite(event.target.checked)} note={a.form.writeHint}>
            {a.form.write}
          </Checkbox>
          {error && <Note tone="err" role="alert">{error}</Note>}
        </form>
      </Dialog>

      <Dialog
        open={Boolean(secret)}
        onClose={() => setSecret(null)}
        dismissible={false}
        title={a.created.title}
        subtitle={a.created.body}
        icon="key"
        footer={
          <Button look="primary" onClick={() => setSecret(null)}>
            {a.created.done}
          </Button>
        }
      >
        {secret && fresh && (
          <div className="acct-stack">
            <div className="acct-code">
              <code>{secret}</code>
            </div>
            <Button icon="copy" data-autofocus="" onClick={() => copy(secret)}>
              {a.created.copy}
            </Button>
            <div className="ui-field">
              <span className="ui-field-label">{a.connect.claude}</span>
              {code(fresh.claude)}
            </div>
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={Boolean(revoking)}
        title={a.revokeTitle}
        body={revoking ? fill(a.revokeBody, { name: revoking.name }) : ''}
        confirmLabel={a.revoke}
        danger
        icon="key"
        onClose={() => setRevoking(null)}
        onConfirm={async () => {
          const key = revoking!;
          setRevoking(null);
          const result = await api(`/api/account/api-keys/${key.id}`, { method: 'DELETE' });
          if (!result.ok) return toast(t.common.errors.generic);
          toast(a.revoked);
          await reload();
          router.refresh();
        }}
      />
    </>
  );
}
