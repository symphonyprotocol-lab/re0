'use client';

import { useState } from 'react';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatDateTime, formatNumber } from '@/i18n/format';
import { Spinner } from '@/components/ui/icons';
import { useToast } from '@/components/ui/toast';

export interface McpCallView {
  id: string;
  tool: string;
  effect: string;
  result: 'started' | 'ok' | 'failed' | 'rate_limited' | 'unfinished';
  errorCode: string | null;
  costCredits: number | null;
  clientName: string | null;
  keyName: string;
  keyTail: string;
  reeName: string | null;
  createdAt: string;
}

const TONES = { started: '', ok: 'green', failed: 'red', rate_limited: 'orange', unfinished: 'orange' } as const;

/** What the account's keys did through MCP (`/settings?tab=api`), newest first, a page at a time. */
export function McpCalls({ initial }: { initial: { items: McpCallView[]; next: string | null } }) {
  const { t, locale } = useI18n();
  const c = t.apiKeys.calls;
  const toast = useToast();
  const [items, setItems] = useState(initial.items);
  const [next, setNext] = useState(initial.next);
  const [busy, setBusy] = useState(false);

  const more = async () => {
    setBusy(true);
    const result = await api<{ items: McpCallView[]; next: string | null }>(`/api/account/mcp-calls?before=${next}`);
    setBusy(false);
    if (!result.ok) return toast(t.common.errors.generic);
    setItems((shown) => [...shown, ...result.data.items]);
    setNext(result.data.next);
  };

  const title = (call: McpCallView) => (call.effect === 'connection' ? c.connection : call.effect === 'unknown' ? c.unknownTool : call.tool);
  const client = (name: string) => (name in c.clients ? c.clients[name as keyof typeof c.clients] : c.clients.other);
  const error = (code: string) => (code in c.errors ? c.errors[code as keyof typeof c.errors] : code);

  return (
    <section className="card settings-card">
      <h2>{c.title}</h2>
      <p className="muted small domains-lede">{c.lede}</p>
      <div className="mt24">
        {items.length === 0 && <p className="small muted">{c.empty}</p>}
        {items.map((call) => (
          <div key={call.id} className="domain-row api-key-row mcp-call-row">
            <div className="min-w-0">
              <h3>
                {title(call)}
                {call.reeName && <span className="mcp-call-ree"> · {call.reeName}</span>}
              </h3>
              <small>
                {formatDateTime(call.createdAt, locale)} · {call.keyName} <span className="api-key-tail">re0_sk_…{call.keyTail}</span>
                {call.clientName && <> · {client(call.clientName)}</>}
              </small>
              {(call.errorCode || call.costCredits !== null) && (
                <small className="api-key-usage">
                  {[call.errorCode && call.result !== 'rate_limited' ? error(call.errorCode) : null, call.costCredits === null ? null : fill(c.cost, { credits: formatNumber(call.costCredits, locale) })].filter(Boolean).join(' · ')}
                </small>
              )}
            </div>
            <span className={`tag ${TONES[call.result]} flex-none`}>{c.results[call.result]}</span>
          </div>
        ))}
      </div>
      {next && (
        <button type="button" className="btn secondary sm mt16" disabled={busy} onClick={more}>
          {busy && <Spinner />}
          {c.more}
        </button>
      )}
    </section>
  );
}
