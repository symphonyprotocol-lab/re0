'use client';

import { useEffect, useState } from 'react';
import type { FirecrawlKeyView } from '@/lib/services/firecrawl-keys';
import type { ServicePricingInput } from '@/lib/domain/service-pricing';
import { OptionalCostField } from '@/components/admin/service-cost-fields';
import { FirecrawlDefaultPricing } from '@/components/admin/firecrawl-default-pricing';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { CI } from '@/components/admin/console-icon';
import { Modal } from '@/components/admin/console-modal';
import { PageHead, RecordsTable, Stats, Subline } from '@/components/admin/list-kit';
import { Badge, Button, Checkbox, Field, Input, Note, StateCard, fieldNote } from '@/components/ui/kit/parts';
import { Fine, RowTitle, TextAction } from '@/components/ui/kit/records';
import { useToast } from '@/components/ui/toast';
import { shortTime } from '@/components/admin/traffic';
import './cn-platform.css';

type KeyItem = Omit<FirecrawlKeyView, 'lastUsedAt' | 'cooldownUntil' | 'createdAt' | 'updatedAt'> & {
  lastUsedAt: string | null; cooldownUntil: string | null; createdAt: string; updatedAt: string;
};
interface Board { keys: KeyItem[]; baseUrl: string; environmentConfigured: boolean; defaultPricing: ServicePricingInput | null }
export interface KeyDraft { id: string | null; name: string; apiKey: string; enabled: boolean; isFallback: boolean; tail: string | null; costPricing: ServicePricingInput | null }

/**
 * `/admin/firecrawl` (the mockup's Firecrawl Key 管理): the figures, the keys
 * in a table (kept masked to their last characters), the default parsing
 * cost, and the add, edit, enable or disable and delete steps.
 */
export function FirecrawlKeysBoard({ initial }: { initial: Board }) {
  const { t, locale } = useI18n();
  const m = t.firecrawl;
  const toast = useToast();
  const [data, setData] = useState(initial);
  const [draft, setDraft] = useState<KeyDraft | null>(null);
  const [removing, setRemoving] = useState<KeyItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  const cooling = (key: KeyItem) => Boolean(key.cooldownUntil && new Date(key.cooldownUntil).getTime() > now);
  const message = (code?: string) => code === 'cost_pricing' ? t.servicePricing.invalid : m.errors[code as keyof typeof m.errors] ?? m.errors.failed;
  const reload = async () => {
    const result = await api<Board>('/api/admin/firecrawl/keys', { cache: 'no-store' });
    if (!result.ok) throw new Error('reload');
    setData(result.data); setNow(Date.now());
  };
  const run = async (operation: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await operation(); } catch { setError(m.errors.failed); } finally { setBusy(false); }
  };
  const open = (key?: KeyItem) => {
    setError('');
    setDraft(key ? { id: key.id, name: key.name, apiKey: '', enabled: key.enabled, isFallback: key.isFallback, tail: key.apiKeyTail, costPricing: key.costPricing }
      : { id: null, name: '', apiKey: '', enabled: true, isFallback: false, tail: null, costPricing: null });
  };
  const save = () => draft && run(async () => {
    const result = await api<{ key: KeyItem; error?: string }>(`/api/admin/firecrawl/keys${draft.id ? `/${draft.id}` : ''}`, {
      method: draft.id ? 'PUT' : 'POST', json: { name: draft.name, apiKey: draft.apiKey, enabled: draft.enabled, isFallback: draft.isFallback, costPricing: draft.costPricing },
    });
    if (!result.ok) { setError(message(result.data.error)); return; }
    setDraft(null); toast(m.saved); await reload();
  });
  const toggle = (key: KeyItem) => run(async () => {
    const result = await api<{ error?: string }>(`/api/admin/firecrawl/keys/${key.id}`, { method: 'PUT', json: { name: key.name, apiKey: '', enabled: !key.enabled } });
    if (!result.ok) { setError(message(result.data.error)); return; }
    await reload(); toast(m.saved);
  });
  const remove = () => removing && run(async () => {
    const result = await api<{ error?: string }>(`/api/admin/firecrawl/keys/${removing.id}`, { method: 'DELETE' });
    if (!result.ok) { setError(message(result.data.error)); return; }
    setRemoving(null); await reload(); toast(m.deleted);
  });
  const n = (value: number) => formatNumber(value, locale);
  const status = (key: KeyItem) => key.lastStatus === null ? m.never : key.lastStatus === 0 ? m.requestFailed : String(key.lastStatus);

  return <>
    <PageHead title={m.title} lede={m.lede} actions={<>
      <Button look="primary" small disabled={busy} onClick={() => open()}><CI name="plus" />{m.add}</Button>
      <TextAction disabled={busy} onClick={() => void run(reload)}><CI name="refresh" />{m.refresh}</TextAction>
    </>} />
    {error && !draft && !removing && <Note tone="err" role="alert" avatar={<CI name="alert" />}>{error}</Note>}
    <Stats columns={3} items={[
      { label: m.total, value: n(data.keys.length) },
      { label: m.available, value: n(data.keys.filter((key) => key.enabled && !cooling(key)).length) },
      { label: m.uses, value: n(data.keys.reduce((sum, key) => sum + key.useCount, 0)) },
    ]} />
    {data.keys.length === 0 ? <StateCard icon="key" title={m.empty} /> : <RecordsTable
      label={m.title}
      empty={m.empty}
      widths={[1, 1.2, 1, 0.6, 0.7, 1, 1.4]}
      head={[m.keyColumn, m.type, m.status, m.uses, m.cost, m.lastUsed, '']}
      rows={data.keys.map((key) => [
        <RowTitle key="name" sub={<span className="cn-mono">…{key.apiKeyTail}</span>}>{key.name}</RowTitle>,
        key.isFallback ? m.mainAccount : m.rotatingAccount,
        <span key="state">
          <Badge tone={!key.enabled ? undefined : cooling(key) ? 'warn' : key.isFallback ? 'info' : 'ok'}>{!key.enabled ? m.disabled : cooling(key) ? m.cooling : key.isFallback ? m.standby : m.enabled}</Badge>
          {key.enabled && cooling(key) && <Subline>{fill(m.cooldown, { time: shortTime(key.cooldownUntil!) })}</Subline>}
        </span>,
        n(key.useCount),
        key.costPricing ? `$${key.costPricing.price}` : data.defaultPricing ? <span key="cost">${data.defaultPricing.price}<Subline>{m.costDefault}</Subline></span> : t.servicePricing.unknown,
        <span key="last">{key.lastUsedAt ? shortTime(key.lastUsedAt) : m.never}<Subline>{m.lastStatus}: {status(key)}</Subline></span>,
        <>
          <TextAction disabled={busy} onClick={() => open(key)}>{m.edit}</TextAction>
          <TextAction disabled={busy} onClick={() => void toggle(key)}>{key.enabled ? m.disable : m.enable}</TextAction>
          <TextAction disabled={busy} onClick={() => { setError(''); setRemoving(key); }}>{m.remove}</TextAction>
        </>,
      ])}
    />}
    <FirecrawlDefaultPricing
      initial={data.defaultPricing}
      onSaved={reload}
      footnote={<>{t.servicePricing.keyFirst} {m.endpoint}: {data.baseUrl.replace(/^https?:\/\//, '')} · {data.environmentConfigured ? m.environmentReady : m.environmentMissing}</>}
    />
    <Fine>{m.policy} {m.fallback}</Fine>
    <KeyFormDialog draft={draft} setDraft={setDraft} error={error} busy={busy} defaultPricing={data.defaultPricing} onSave={() => void save()} onClose={() => !busy && setDraft(null)} />
    <KeyDeleteDialog target={removing} error={error} busy={busy} onClose={() => !busy && setRemoving(null)} onConfirm={() => void remove()} />
  </>;
}

/** Adding or editing a key (the mockup's 添加/编辑 Firecrawl Key): the key itself is never shown again, only its tail. */
export function KeyFormDialog({ draft, setDraft, error, busy, defaultPricing, onSave, onClose }: {
  draft: KeyDraft | null; setDraft: (draft: KeyDraft) => void; error: string; busy: boolean; defaultPricing: ServicePricingInput | null; onSave: () => void; onClose: () => void;
}) {
  const { t } = useI18n();
  const m = t.firecrawl;
  return <>
    <Modal open={Boolean(draft)} onClose={onClose} icon="key" title={draft?.id ? m.editTitle : m.createTitle}
      footer={<><Button disabled={busy} onClick={onClose}>{t.common.actions.cancel}</Button><Button look="primary" type="submit" form="firecrawl-key-form" busy={busy}>{m.save}</Button></>}>
      {draft && <form id="firecrawl-key-form" className="cn-platform-form" onSubmit={(event) => { event.preventDefault(); onSave(); }}>
        <Field id="firecrawl-name" label={m.name} note="≤ 80">
          <Input id="firecrawl-name" autoComplete="off" required maxLength={80} value={draft.name} placeholder={m.nameHint} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        </Field>
        <Field id="firecrawl-key" label={m.key} hint={draft.tail ? fill(m.keepKey, { tail: `…${draft.tail}` }) : m.storage}>
          <Input id="firecrawl-key" type="password" autoComplete="new-password" required={!draft.id} minLength={8} maxLength={512} value={draft.apiKey} aria-describedby={fieldNote('firecrawl-key')} aria-invalid={error === m.errors.api_key || error === m.errors.duplicate || undefined} onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })} />
        </Field>
        <Checkbox checked={draft.isFallback} note={m.fallbackHint} onChange={(event) => setDraft({ ...draft, isFallback: event.target.checked })}>{m.fallbackField}</Checkbox>
        <OptionalCostField service="firecrawl" label={m.ownCost} value={draft.costPricing} defaultValue={defaultPricing} onChange={(costPricing) => setDraft({ ...draft, costPricing })} />
        <Checkbox checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })}>{m.enabledField}</Checkbox>
        {error && <Note tone="err" role="alert" avatar={<CI name="alert" />}>{error}</Note>}
      </form>}
    </Modal>
  </>;
}

/** Deleting a key. */
export function KeyDeleteDialog({ target, error, busy, onClose, onConfirm }: { target: { name: string } | null; error: string; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const { t } = useI18n();
  const m = t.firecrawl;
  return <>
    <Modal open={Boolean(target)} onClose={onClose} icon="trash" danger title={fill(m.deleteTitle, { name: target?.name ?? '' })}
      footer={<><Button data-autofocus="" disabled={busy} onClick={onClose}>{t.common.actions.cancel}</Button><Button look="danger" className="is-solid" busy={busy} onClick={onConfirm}>{m.remove}</Button></>}>
      <p>{m.deleteBody}</p>
      {error && <Note tone="err" role="alert" avatar={<CI name="alert" />}>{error}</Note>}
    </Modal>
  </>;
}
