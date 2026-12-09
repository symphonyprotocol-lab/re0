'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { ModelKind } from '@/lib/constants';
import type { GenerationAudience } from '@/lib/domain/models';
import type { ChainEntryView, ChainKey, ModelConfigView, ModelHealthEventView, ModelHealthView, RetiredModelView } from '@/lib/services/models';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { CI } from '@/components/admin/console-icon';
import { Badge, Button, IconButton, Note } from '@/components/ui/kit/parts';
import { Fine, Panel, TextAction } from '@/components/ui/kit/records';
import { useToast } from '@/components/ui/toast';
import { shortTime } from '@/components/admin/traffic';
import './cn-platform.css';

/** Dates arrive as strings from the server component. */
type Wire<T> = { [K in keyof T]: T[K] extends Date ? string : T[K] extends Date | null ? string | null : T[K] };
export type HealthWire = Wire<ModelHealthView>;
export type EventWire = Wire<ModelHealthEventView>;

export interface ChainBoard {
  configs: ModelConfigView[];
  retired: RetiredModelView[];
  chains: Record<ChainKey, ChainEntryView[]>;
  health: Record<string, HealthWire>;
  today: Record<string, { calls: number; failed: number }>;
  events: EventWire[];
  fallbacks: Record<ModelKind, { model: string; transport: string }>;
}

export function chainKeyOf(kind: ModelKind, audience: GenerationAudience): ChainKey {
  return kind === 'generation' ? `generation:${audience}` : kind as ChainKey;
}

export function coolingNow(health: HealthWire | undefined, now: number): boolean {
  return Boolean(health?.state === 'cooling' && health.coolingUntil && Date.parse(health.coolingUntil) > now);
}

/** Quota, a bad key or a missing model needs someone to act; a rate limit or a server error passes by itself. */
const SERIOUS = new Set(['quota', 'auth', 'model_missing']);

/**
 * One list as a card (the mockup's cn-ch rows): primary first, each entry's
 * health and today's calls, reorder by drag or arrows, pause, remove, clear
 * a cooldown, and a picker that probes and adds an entry as the last backup.
 */
export function ChainPanel({ kind, audience, board }: { kind: ModelKind; audience: GenerationAudience; board: ChainBoard }) {
  const { t, locale } = useI18n();
  const m = t.admin.models;
  const c = m.chain;
  const router = useRouter();
  const toast = useToast();
  const key = chainKeyOf(kind, audience);
  const stored = board.chains[key];
  const [items, setItems] = useState<{ id: string; active: boolean }[]>(() => stored.map((entry) => ({ id: entry.configId, active: entry.active })));
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState<number | null>(null);
  const [pick, setPick] = useState('');
  const [addError, setAddError] = useState('');
  /* A refresh brings the server's list. */
  const signature = stored.map((entry) => `${entry.configId}:${entry.active}`).join(',');
  useEffect(() => setItems(stored.map((entry) => ({ id: entry.configId, active: entry.active }))), [signature]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = Date.now();
  const byId = new Map(board.configs.map((config) => [config.id, config]));
  const candidates = board.configs.filter((config) => config.kind === kind && !items.some((item) => item.id === config.id));
  const title = kind === 'generation' ? `${m.kinds.generation} · ${m.audiences[audience]}` : m.kinds[kind];

  const message = (error?: string) => {
    const code = error as keyof typeof m.errors | undefined;
    return code && code in m.errors ? m.errors[code] : t.common.errors.generic;
  };
  const failed = (error?: string) => toast(message(error));

  /* What the page last read from the server: a list changed since (another administrator) is refused, never overwritten. */
  const expected = stored.map((entry) => ({ id: entry.configId, active: entry.active }));

  const save = async (next: { id: string; active: boolean }[]) => {
    const previous = items;
    setItems(next);
    setBusy(true);
    const result = await api<{ error?: string }>('/api/admin/models/chain', { method: 'PUT', json: { kind, audience, entries: next, expected } });
    setBusy(false);
    if (!result.ok) {
      setItems(previous);
      failed(result.data.error);
      /* A stale list: show what is stored now. */
      router.refresh();
      return;
    }
    toast(c.saved);
    router.refresh();
  };

  const remove = async (id: string) => {
    setBusy(true);
    const result = await api<{ error?: string }>('/api/admin/models/chain', { method: 'DELETE', json: { kind, audience, id, expected } });
    setBusy(false);
    if (!result.ok) {
      failed(result.data.error);
      router.refresh();
      return;
    }
    toast(c.removed);
    router.refresh();
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const next = [...items];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    void save(next);
  };

  const add = async () => {
    if (!pick) return;
    setBusy(true);
    setAddError('');
    const result = await api<{ error?: string }>('/api/admin/models/chain', { method: 'POST', json: { kind, audience, id: pick } });
    setBusy(false);
    if (!result.ok) return setAddError(message(result.data.error));
    setPick('');
    toast(c.added);
    router.refresh();
  };

  const clear = async (id: string) => {
    setBusy(true);
    const result = await api<{ error?: string }>(`/api/admin/models/${id}/cooldown`, { method: 'DELETE' });
    setBusy(false);
    if (!result.ok) return failed(result.data.error);
    toast(c.cleared);
    router.refresh();
  };

  const note = kind === 'embedding' ? c.embeddingNote : audience === 'plan' ? c.planNote : c.order;
  if (items.length === 0) {
    return (
      <Panel title={title}>
        <Note tone="info">{fill(c.empty, { model: board.fallbacks[kind].model })}</Note>
        <Fine>{note}</Fine>
      </Panel>
    );
  }

  let shown = 0;
  return (
    <Panel title={title}>
      <div aria-busy={busy}>
        {items.map((item, index) => {
          const config = byId.get(item.id);
          if (!config) return null;
          const health = board.health[item.id];
          const cooling = coolingNow(health, now);
          const today = board.today[item.id];
          const position = item.active ? shown++ : null;
          const label = position === null ? c.paused : position === 0 ? c.primary : fill(c.backup, { n: position });
          const facts = [
            label,
            config.model,
            ...(cooling && health?.coolingUntil ? [fill(c.until, { time: shortTime(health.coolingUntil) })] : []),
            fill(c.today, { calls: formatNumber(today?.calls ?? 0, locale), failed: formatNumber(today?.failed ?? 0, locale) }),
          ];
          return (
            <div
              key={item.id}
              className={`cn-ch cn-platform-chain${item.active ? '' : ' is-off'}${dragging === index ? ' is-drag' : ''}`}
              draggable={!busy}
              title={c.drag}
              onDragStart={(event) => { setDragging(index); event.dataTransfer.effectAllowed = 'move'; }}
              onDragOver={(event) => { if (dragging !== null) event.preventDefault(); }}
              onDrop={(event) => { event.preventDefault(); if (dragging !== null) move(dragging, index); setDragging(null); }}
              onDragEnd={() => setDragging(null)}
            >
              <span className="cn-n" aria-hidden="true">{position === null ? '–' : position === 0 ? '★' : position}</span>
              <span>
                <b>{config.name}</b>{' '}
                <span className="cn-platform-tags">
                  {!item.active ? (
                    <Badge>{c.paused}</Badge>
                  ) : cooling ? (
                    <Badge tone={SERIOUS.has(health!.reason ?? '') ? 'err' : 'warn'}>{fill(c.cooling, { reason: c.reasons[health!.reason ?? 'server'] })}</Badge>
                  ) : (
                    <Badge tone="ok">{c.ok}</Badge>
                  )}
                  {kind === 'generation' && config.readsImages === false && <Badge tone="err">{m.vision.no}</Badge>}
                </span>
                <small>{facts.join(' · ')}</small>
              </span>
              <span className="cn-platform-acts">
                <button type="button" className="ui-icon-btn is-flat cn-platform-ib" aria-label={`${c.up}: ${config.name}`} title={c.up} disabled={busy || index === 0} onClick={() => move(index, index - 1)}>
                  ↑
                </button>
                <button type="button" className="ui-icon-btn is-flat cn-platform-ib" aria-label={`${c.down}: ${config.name}`} title={c.down} disabled={busy || index === items.length - 1} onClick={() => move(index, index + 1)}>
                  ↓
                </button>
                <IconButton
                  flat
                  icon={item.active ? 'pause' : 'play'}
                  label={`${item.active ? c.pause : c.resume}: ${config.name}`}
                  title={item.active ? c.pause : c.resume}
                  disabled={busy}
                  onClick={() => save(items.map((entry, at) => (at === index ? { ...entry, active: !entry.active } : entry)))}
                />
                {cooling && (
                  <TextAction disabled={busy} onClick={() => clear(item.id)}>
                    {c.clear}
                  </TextAction>
                )}
                <IconButton flat icon="close" label={`${c.remove}: ${config.name}`} title={c.remove} disabled={busy || items.length < 2} onClick={() => remove(item.id)} />
              </span>
            </div>
          );
        })}
      </div>
      <div className="cn-platform-pick">
        <select aria-label={c.addPick} value={pick} onChange={(event) => { setPick(event.target.value); setAddError(''); }} disabled={busy || candidates.length === 0}>
          <option value="">{c.addPick}</option>
          {candidates.map((config) => (
            <option key={config.id} value={config.id}>
              {config.name}
            </option>
          ))}
        </select>
        <Button small disabled={busy || !pick} onClick={add}>
          {busy && pick ? c.adding : c.add}
        </Button>
      </div>
      {addError && (
        <Note tone="err" role="alert" avatar={<CI name="alert" />}>
          {addError}
        </Note>
      )}
      <Fine>{note}</Fine>
    </Panel>
  );
}

/** The page's warning: a list whose primary (or every entry) is cooling. */
export function ChainBanners({ board }: { board: ChainBoard }) {
  const { t } = useI18n();
  const m = t.admin.models;
  const c = m.chain;
  const now = Date.now();
  const lines: { key: string; text: string; serious: boolean }[] = [];
  const lists: { key: ChainKey; label: string }[] = [
    { key: 'generation:free', label: fill(c.plan, { audience: m.audiences.free }) },
    { key: 'generation:plan', label: fill(c.plan, { audience: m.audiences.plan }) },
    { key: 'embedding', label: m.uses.embedding },
    { key: 'transcription', label: m.uses.transcription },
  ];
  for (const list of lists) {
    const active = board.chains[list.key].filter((entry) => entry.active);
    if (active.length === 0) continue;
    const cooling = active.filter((entry) => coolingNow(board.health[entry.configId], now));
    if (cooling.length === active.length && active.length > 1) {
      lines.push({ key: list.key, text: fill(c.bannerAll, { list: list.label }), serious: true });
      continue;
    }
    const primary = active[0]!;
    const health = board.health[primary.configId];
    if (!coolingNow(health, now)) continue;
    const name = board.configs.find((config) => config.id === primary.configId)?.name ?? '';
    lines.push({
      key: list.key,
      text: fill(c.banner, { list: list.label, name, reason: c.reasons[health!.reason ?? 'server'], time: shortTime(health!.coolingUntil!) }),
      serious: SERIOUS.has(health!.reason ?? ''),
    });
  }
  if (lines.length === 0) return null;
  return (
    <>
      {lines.map((line) => (
        <Note key={line.key} tone={line.serious ? 'err' : 'warn'} role="status" avatar={<CI name="clock" />}>
          {line.text}
        </Note>
      ))}
    </>
  );
}

/** "最近切换": cooldowns starting, ending and cleared by hand. */
export function ChainEvents({ events }: { events: EventWire[] }) {
  const { t } = useI18n();
  const c = t.admin.models.chain;
  return (
    <Panel title={c.events}>
      {events.length === 0 ? (
        <Fine>{c.eventsEmpty}</Fine>
      ) : (
        <div>
          {events.map((event) => (
            <div key={event.id} className="cn-platform-ln">
              <span>
                <time dateTime={event.createdAt}>{shortTime(event.createdAt)}</time> · <b>{event.name ?? t.admin.models.job.unknown}</b>
              </span>
              <span className={event.event === 'cooling' && SERIOUS.has(event.reason ?? '') ? 'cn-platform-err' : undefined}>{fill(c.event[event.event], { reason: c.reasons[event.reason ?? 'server'] })}</span>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

