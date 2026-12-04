'use client';

import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useState } from 'react';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatDate, formatDateTime, formatNumber } from '@/i18n/format';
import { Section } from '@/components/account/parts';
import { Icon } from '@/components/ui/icons';
import { Segmented } from '@/components/ui/kit/choices';
import { CopyField } from '@/components/ui/kit/copy-field';
import { ConfirmDialog, Dialog } from '@/components/ui/kit/dialog';
import { Badge, Button, Checkbox, Field, IconButton, Input, Note } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { API_KEY_MAX_ACTIVE } from '@/lib/constants';
import './settings-tabs.css';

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
  const [expiry, setExpiry] = useState<(typeof EXPIRIES)[number][0]>('d90');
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
    setExpiry('d90');
    setCanWrite(false);
    setSecret(result.data.secret);
    await reload();
  };

  const copy = async (value: string) => {
    await navigator.clipboard.writeText(value).then(() => toast(a.created.copied), () => toast(t.common.errors.generic));
  };

  const snippets: Record<Client, string> = { ...connectSnippets(mcpUrl, PLACEHOLDER), codex: codexConfig(mcpUrl) };
  const fresh = secret ? connectSnippets(mcpUrl, secret) : null;
  const full = keys.filter((key) => statusOf(key, now) === 'active').length >= API_KEY_MAX_ACTIVE;

  const code = (value: string) => (
    <pre className="set-code">
      <code>{value}</code>
      <IconButton icon="copy" label={a.connect.copy} className="is-copy" onClick={() => copy(value)} />
    </pre>
  );

  return (
    <>
      <Section title={a.connect.title}>
        <CopyField label={a.connect.url} value={mcpUrl} copyLabel={a.connect.copy} copied={a.created.copied} failed={t.common.errors.generic} />
        <Segmented
          label={t.account.api.clients}
          items={[
            { key: 'claude', label: a.connect.claude, icon: 'term' },
            { key: 'codex', label: t.account.api.codex, icon: 'term' },
            { key: 'json', label: t.account.api.other, icon: 'code' },
          ]}
          value={client}
          onChange={setClient}
        />
        {client !== 'claude' && <p className="acct-fine">{client === 'codex' ? t.account.api.codexNote : a.connect.json}</p>}
        {code(snippets[client])}
        <p className="acct-fine acct-break">
          {a.connect.body} {a.connect.tools}
        </p>
      </Section>

      <Section title={a.title}>
        <div className="set-line">
          <Button
            look="primary"
            small
            icon="plus"
            disabled={full}
            onClick={() => {
              setError('');
              setCreating(true);
            }}
          >
            {a.create}
          </Button>
          <span className="acct-fine">{a.limit}</span>
        </div>
        {full && <Note tone="warn" icon="alert">{a.errors.too_many_keys}</Note>}
        {keys.length === 0 ? (
          <p className="acct-fine">{a.empty}</p>
        ) : (
          <ul className="set-rows">
            {keys.map((key) => {
              const status = statusOf(key, now);
              const used = key.lastUsedAt ? `${a.columns.lastUsed} ${formatDateTime(key.lastUsedAt, locale)}` : a.never;
              const usage = fill(a.usage, { questions: formatNumber(key.questions, locale), spent: formatNumber(key.spent, locale) });
              const ends = status === 'revoked' ? null : status === 'expired' ? a.status.expired : key.expiresAt ? fill(a.expires, { date: formatDate(key.expiresAt, locale) }) : a.noExpiry;
              return (
                <li key={key.id} className="set-row set-key">
                  <div>
                    <b>{key.name}</b>
                    <p>
                      <code>re0_sk_…{key.tail}</code>
                      <Badge tone="mute">{key.canWrite ? a.access.write : a.access.read}</Badge>
                    </p>
                    <small>{[used, usage, ends].filter(Boolean).join(' · ')}</small>
                  </div>
                  <Badge tone={status === 'active' ? 'ok' : status === 'revoked' ? 'err' : 'mute'}>{a.status[status]}</Badge>
                  {status === 'active' && (
                    <button type="button" className="set-text-btn is-err" aria-label={`${a.revoke} ${key.name}`} onClick={() => setRevoking(key)}>
                      <Icon name="ban" className="" />
                      {a.revoke}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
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
          <Field id="api-key-name" label={a.form.name} note={a.form.nameNote}>
            <Input id="api-key-name" value={name} placeholder={a.form.namePlaceholder} maxLength={60} required data-autofocus="" autoComplete="off" aria-invalid={error === a.errors.invalid_name || undefined} onChange={(event) => setName(event.target.value)} />
          </Field>
          {error && <Note tone="err" role="alert">{error}</Note>}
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
        </form>
      </Dialog>

      <Dialog
        open={Boolean(secret)}
        onClose={() => setSecret(null)}
        dismissible={false}
        title={a.created.title}
        subtitle={a.created.body}
        icon="key"
        small
        footer={
          <Button look="primary" data-autofocus="" onClick={() => setSecret(null)}>
            {a.created.done}
          </Button>
        }
      >
        {secret && fresh && (
          <div className="acct-stack">
            <div className="set-secret">
              <CopyField label="" value={secret} copyLabel={a.created.copy} copied={a.created.copied} failed={t.common.errors.generic} />
            </div>
            {code(fresh.claude)}
            <p className="acct-fine">{a.created.warn}</p>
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
