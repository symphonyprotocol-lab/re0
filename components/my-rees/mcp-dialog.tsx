'use client';

import { useState, type ReactNode } from 'react';
import { codexConfig } from '@/components/settings/api-keys-tab';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Segmented } from '@/components/ui/kit/choices';
import { ConfirmDialog, Dialog } from '@/components/ui/kit/dialog';
import { Button, buttonClass } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatDateTime } from '@/i18n/format';
import { api } from '@/lib/client/upload';

/** What the dialog needs from the server: the MCP address and the account's keys that still work. */
export interface McpConnect {
  url: string;
  keys: { id: string; name: string; tail: string; lastUsedAt: string | null }[];
}

const SETTINGS = '/settings?tab=api';

/** `claude mcp add`, reading the key from the environment, as the mock-up writes it. */
const claudeLine = (url: string) => `claude mcp add --transport http re0 ${url} \\\n  --header "Authorization: Bearer $RE0_API_KEY"`;

function CopyButton({ text, light = false }: { text: string; light?: boolean }) {
  const { t } = useI18n();
  const m = t.myRees.mcp;
  const toast = useToast();
  return (
    <button
      type="button"
      className={`myr-cp${light ? ' is-light' : ''}`}
      aria-label={m.copy}
      title={m.copy}
      onClick={() => void navigator.clipboard.writeText(text).then(() => toast(m.copied), () => toast(m.copyFailed))}
    >
      <Icon name="copy" className="" />
    </button>
  );
}

/** 用 Claude 或 Codex 创建 Ree: a key, the address, the line for each tool, what to ask, and the keys in use. */
export function McpDialog({ open, onClose, connect }: { open: boolean; onClose: () => void; connect: McpConnect }) {
  const { t, locale } = useI18n();
  const m = t.myRees.mcp;
  const toast = useToast();
  const router = useNavigationRouter();
  const [tool, setTool] = useState<'claude' | 'codex'>('claude');
  const [revoking, setRevoking] = useState<McpConnect['keys'][number] | null>(null);
  const [busy, setBusy] = useState(false);
  const code = tool === 'claude' ? claudeLine(connect.url) : `# ~/.codex/config.toml\n${codexConfig(connect.url)}`;

  async function revoke() {
    if (!revoking) return;
    setBusy(true);
    const result = await api(`/api/account/api-keys/${revoking.id}`, { method: 'DELETE' });
    setBusy(false);
    setRevoking(null);
    if (!result.ok) return toast(t.common.errors.generic);
    toast(m.revoked);
    router.refresh();
  }

  const step = (n: number, title: string) => (
    <h3 className="myr-mcp-h">
      <span className="myr-step-n">{n}</span>
      {title}
    </h3>
  );

  return (
    <>
      <Dialog open={open} onClose={onClose} icon="terminal" title={m.title} subtitle={m.lede} footer={<Button onClick={onClose}>{t.common.actions.close}</Button>}>
        <div className="myr-mcp">
          <section>
            {step(1, m.key)}
            <p className="myr-mcp-note">{m.keyBody}</p>
            <div className="myr-ep">
              <span>{m.endpoint}</span>
              <code>{connect.url}</code>
              <CopyButton text={connect.url} light />
            </div>
            <Link href={SETTINGS} className={buttonClass('secondary', { small: true, className: 'myr-mcp-go' })}>
              <Icon name="key" className="" />
              {m.keyGo}
            </Link>
          </section>
          <section>
            {step(2, m.connect)}
            <Segmented
              label={m.connect}
              items={[
                { key: 'claude', label: 'Claude Code', icon: 'terminal' },
                { key: 'codex', label: 'Codex', icon: 'terminal' },
              ]}
              value={tool}
              onChange={setTool}
            />
            <p className="myr-mcp-note">{m.hint[tool]}</p>
            <pre className="myr-code">
              <code>{code}</code>
              <CopyButton text={code} />
            </pre>
          </section>
          <section>
            {step(3, m.try)}
            <div className="myr-code is-light">
              <span>{m.prompt}</span>
              <CopyButton text={m.prompt} light />
            </div>
          </section>
          <section>
            {step(4, m.after)}
            <div className="myr-can">
              <b>
                <Icon name="check" className="" />
                {m.can}
              </b>
              <ul>
                {m.canList.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <p className="myr-mcp-note">{m.afterNote}</p>
          </section>
          <section>
            <h3 className="myr-mcp-h">{m.keys}</h3>
            {connect.keys.length === 0 ? (
              <p className="myr-mcp-note">{m.noKeys}</p>
            ) : (
              <div className="myr-keys">
                {connect.keys.map((key) => (
                  <div key={key.id} className="myr-key">
                    <span className="myr-cli">
                      <Icon name="terminal" className="" />
                      {key.name}
                    </span>
                    <span>
                      <code>re0_sk_…{key.tail}</code>
                      <small>{key.lastUsedAt ? fill(m.usedAt, { time: formatDateTime(key.lastUsedAt, locale) }) : m.neverUsed}</small>
                    </span>
                    <button type="button" className="myr-ic-t" onClick={() => setRevoking(key)}>
                      <Icon name="ban" className="" />
                      {m.revoke}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </Dialog>
      <ConfirmDialog
        open={revoking !== null}
        icon="ban"
        danger
        title={t.apiKeys.revokeTitle}
        body={<p>{revoking ? fill(t.apiKeys.revokeBody, { name: revoking.name }) : ''}</p>}
        confirmLabel={m.revoke}
        busy={busy}
        onClose={() => !busy && setRevoking(null)}
        onConfirm={() => void revoke()}
      />
    </>
  );
}

/** A button that opens the dialog; without what it needs (a page that could not load it), a link to the API tab. */
export function McpButton({ connect, className, children }: { connect: McpConnect | null; className: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!connect) {
    return (
      <Link href={SETTINGS} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {children}
      </button>
      <McpDialog open={open} onClose={() => setOpen(false)} connect={connect} />
    </>
  );
}
