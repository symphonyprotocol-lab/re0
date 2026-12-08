'use client';

import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { useState } from 'react';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatTodayOrDate, plural } from '@/i18n/format';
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

/* v48: every new key expires, a year at most. */
const EXPIRIES = [
  ['d30', 30],
  ['d90', 90],
  ['d365', 365],
] as const;

function statusOf(key: ApiKeyView, now: number): 'active' | 'expired' | 'revoked' {
  if (key.revokedAt) return 'revoked';
  if (key.expiresAt && new Date(key.expiresAt).getTime() <= now) return 'expired';
  return 'active';
}

type Client = 'claude' | 'codex';

/** 「90 天后过期」/ "expires in 90 days" (v48), counted in whole days left. */
export function expiresIn(at: string, now: number, a: { expiresIn: { one: string; other: string } }) {
  const days = Math.max(1, Math.ceil((new Date(at).getTime() - now) / 86_400_000));
  return fill(plural(days, a.expiresIn), { n: days });
}

/** Codex's entry in `~/.codex/config.toml`. It reads the key from the environment, so no key is ever in it. */
export function codexConfig(url: string) {
  return `[mcp_servers.re0]\nurl = ${JSON.stringify(url)}\nbearer_token_env_var = "RE0_API_KEY"`;
}

/** The `claude mcp add` command (v48): it reads the key from RE0_API_KEY, so no key is ever in it. */
export function claudeCommand(url: string) {
  return `claude mcp add --transport http re0 ${url} \\\n  --header "Authorization: Bearer $RE0_API_KEY"`;
}

/** What the new-key dialog shows once: the key set in RE0_API_KEY, then the command. */
export function freshKeySnippet(url: string, secret: string) {
  return `export RE0_API_KEY=${secret}\n${claudeCommand(url)}`;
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
  /* Off unless chosen: a key gets only what it is asked to do. */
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

  const snippets: Record<Client, string> = { claude: claudeCommand(mcpUrl), codex: codexConfig(mcpUrl) };
  const fresh = secret ? freshKeySnippet(mcpUrl, secret) : null;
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
          ]}
          value={client}
          onChange={setClient}
        />
        {client === 'codex' && <p className="acct-fine">{t.account.api.codexNote}</p>}
        {code(snippets[client])}
        <p className="acct-fine">{[a.connect.body, a.connect.tools].join(locale === 'en' ? ' ' : '')}</p>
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
              const used = key.lastUsedAt ? `${a.columns.lastUsed} ${formatTodayOrDate(key.lastUsedAt, now, locale)}` : a.never;
              const usage = fill(plural(key.questions, a.usage), { questions: formatNumber(key.questions, locale), spent: formatNumber(key.spent, locale) });
              const ends = status === 'revoked' ? null : status === 'expired' ? a.status.expired : key.expiresAt ? expiresIn(key.expiresAt, now, a) : a.rotateHint;
              return (
                <li key={key.id} className="set-row set-key">
                  <div>
                    <b>{key.name}</b>
                    <p>
                      <code>re0_sk_…{key.tail}</code>
                      <Badge tone="mute">{key.canWrite ? a.access.write : a.access.read}</Badge>
                      {/* A key made before keys had to expire: still works, but its owner should replace it. */}
                      {status === 'active' && !key.expiresAt && <Badge tone="warn">{a.rotate}</Badge>}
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
            {code(fresh)}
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
        solid
        icon="ban"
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
