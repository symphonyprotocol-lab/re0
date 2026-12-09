'use client';

import { useState } from 'react';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatDateTime, formatNumber } from '@/i18n/format';
import { Section } from '@/components/account/parts';
import { Badge, Button } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import './settings-tabs.css';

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

const TONES = { started: 'mute', ok: 'ok', failed: 'err', rate_limited: 'warn', unfinished: 'warn' } as const;

/**
 * `/settings?tab=api`, under the keys: what the account's keys did through
 * MCP, newest first, a page at a time -- in the tab's own lines (`set-row`).
 */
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
  /* Never the raw code: one re0 has no words for yet reads as another reason. */
  const error = (code: string) => (code in c.errors ? c.errors[code as keyof typeof c.errors] : c.errors.other);

  return (
    <Section title={c.title}>
      <p className="acct-fine">{c.lede}</p>
      {items.length === 0 ? (
        <p className="acct-fine">{c.empty}</p>
      ) : (
        <ul className="set-rows">
          {items.map((call) => {
            const outcome = [call.errorCode && call.result !== 'rate_limited' ? error(call.errorCode) : null, call.costCredits === null ? null : fill(c.cost, { credits: formatNumber(call.costCredits, locale) })].filter(Boolean).join(' · ');
            return (
              <li key={call.id} className="set-row set-key">
                <div>
                  <b>
                    <span>
                      {title(call)}
                      {call.reeName && <> · {call.reeName}</>}
                    </span>
                  </b>
                  <p>
                    <code>re0_sk_…{call.keyTail}</code>
                    {call.clientName && <Badge tone="mute">{client(call.clientName)}</Badge>}
                  </p>
                  <small>{[formatDateTime(call.createdAt, locale), call.keyName, outcome].filter(Boolean).join(' · ')}</small>
                </div>
                <Badge tone={TONES[call.result]}>{c.results[call.result]}</Badge>
              </li>
            );
          })}
        </ul>
      )}
      {next && (
        <div className="set-line">
          <Button look="white" small busy={busy} onClick={more}>
            {c.more}
          </Button>
        </div>
      )}
    </Section>
  );
}
