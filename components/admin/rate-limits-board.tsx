'use client';

import { useState, type FormEvent } from 'react';
import type { CeilingRow, RateLimitExemptionRow, RateLimitName, RateLimitRow, RateRuleValue } from '@/lib/services/rate-limit-settings';
import { RATE_LIMIT_EXEMPT_DEFAULT, RATE_LIMIT_MODEL_COST } from '@/lib/constants';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatDay, formatNumber } from '@/i18n/format';
import { CI } from '@/components/admin/console-icon';
import { Modal } from '@/components/admin/console-modal';
import { Person } from '@/components/admin/list-kit';
import { Badge, Button, Checkbox, Note, StateCard } from '@/components/ui/kit/parts';
import { CheckRow, DataTable, FilterBar, Fine, Fold, InlineFields, MiniInput, PageHead, Panel, RowTitle, TextAction } from '@/components/ui/kit/records';
import { useToast } from '@/components/ui/toast';
import './cn-settings.css';

interface Board { limits: RateLimitRow[]; exemptions: RateLimitExemptionRow[]; ceilings: CeilingRow[] }
type Drafts = Record<string, { perMinute: string; perHour: string }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const whole = (value: string) => (/^\d+$/.test(value.trim()) ? Number(value.trim()) : null);
const draftsOf = (limits: RateLimitRow[]): Drafts => Object.fromEntries(limits.map((row) => [row.name, { perMinute: String(row.perMinute ?? ''), perHour: String(row.perHour ?? '') }]));
const ceilingDraftsOf = (ceilings: CeilingRow[]): Record<string, string> => Object.fromEntries(ceilings.map((row) => [row.key, String(row.value)]));
const scopesOf = (exemptions: RateLimitExemptionRow[]) => Object.fromEntries(exemptions.map((row) => [row.userId, row.limits]));
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((name) => b.includes(name));

/** The console's rate-limit page: each limit's two windows, the daily and per-minute ceilings, reset to default, and the exempt accounts with the limits each covers. */
export function RateLimitsBoard({ initial }: { initial: Board }) {
  const { t, locale } = useI18n();
  const m = t.rateLimits;
  const toast = useToast();
  const [data, setData] = useState(initial);
  const [drafts, setDrafts] = useState<Drafts>(() => draftsOf(initial.limits));
  const [ceilingDrafts, setCeilingDrafts] = useState(() => ceilingDraftsOf(initial.ceilings));
  const [scopes, setScopes] = useState<Record<string, RateLimitName[]>>(() => scopesOf(initial.exemptions));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [account, setAccount] = useState('');
  const [note, setNote] = useState('');
  const [covers, setCovers] = useState<RateLimitName[]>([...RATE_LIMIT_EXEMPT_DEFAULT]);
  const [removing, setRemoving] = useState<RateLimitExemptionRow | null>(null);
  const message = (code?: string) => m.errors[code as keyof typeof m.errors] ?? m.errors.failed;
  const n = (value: number) => formatNumber(value, locale);
  const names = data.limits.map((row) => row.name);
  const rule = (value: RateRuleValue) => (value.windowSeconds === 60 ? fill(m.minuteRule, { n: n(value.limit) }) : value.windowSeconds === 3_600 ? fill(m.hourRule, { n: n(value.limit) }) : fill(m.secondsRule, { n: n(value.limit), seconds: n(value.windowSeconds) }));

  const reload = async () => {
    const result = await api<Board>('/api/admin/rate-limits', { cache: 'no-store' });
    if (!result.ok) throw new Error('reload');
    setData(result.data);
    setDrafts(draftsOf(result.data.limits));
    setCeilingDrafts(ceilingDraftsOf(result.data.ceilings));
    setScopes(scopesOf(result.data.exemptions));
  };
  /* A change the server accepted is reported as done even if the list then fails to load. */
  const mutate = async (request: () => ReturnType<typeof api<{ error?: string }>>, done: string, after?: () => void) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await request();
      if (!result.ok) { setError(message(result.data.error)); return; }
      after?.();
      toast(done);
      try {
        await reload();
      } catch {
        setNotice(m.reloadFailed);
      }
    } catch {
      setError(m.errors.failed);
    } finally {
      setBusy(false);
    }
  };
  const save = (name: string) => {
    const draft = drafts[name]!;
    return mutate(() => api('/api/admin/rate-limits', { method: 'PUT', json: { name, perMinute: whole(draft.perMinute), perHour: whole(draft.perHour) } }), m.saved);
  };
  const reset = (name: string) => mutate(() => api('/api/admin/rate-limits', { method: 'DELETE', json: { name } }), m.resetDone);
  const saveCeiling = (key: string) => mutate(() => api('/api/admin/rate-limits/ceilings', { method: 'PUT', json: { key, value: whole(ceilingDrafts[key] ?? '') } }), m.saved);
  const resetCeiling = (key: string) => mutate(() => api('/api/admin/rate-limits/ceilings', { method: 'DELETE', json: { key } }), m.resetDone);
  const add = (event: FormEvent) => {
    event.preventDefault();
    const value = account.trim();
    void mutate(
      () => api('/api/admin/rate-limits/exemptions', { method: 'POST', json: { ...(UUID.test(value) ? { userId: value } : { email: value }), note, limits: covers } }),
      m.added,
      () => { setAccount(''); setNote(''); setCovers([...RATE_LIMIT_EXEMPT_DEFAULT]); },
    );
  };
  const saveScope = (row: RateLimitExemptionRow) => mutate(() => api('/api/admin/rate-limits/exemptions', { method: 'POST', json: { userId: row.userId, limits: scopes[row.userId] ?? row.limits } }), m.updated);
  const remove = () => removing && mutate(() => api(`/api/admin/rate-limits/exemptions/${removing.userId}`, { method: 'DELETE' }), m.removed, () => setRemoving(null));

  const toggle = (list: readonly RateLimitName[], name: RateLimitName, on: boolean) => (on ? names.filter((each) => each === name || list.includes(each)) : list.filter((each) => each !== name));
  const checkboxes = (id: string, label: string, value: readonly RateLimitName[], onChange: (next: RateLimitName[]) => void) => (
    <CheckRow label={label}>
      {names.map((name) => (
        <Checkbox key={name} id={`${id}-${name}`} checked={value.includes(name)} disabled={busy} onChange={(e) => onChange(toggle(value, name, e.target.checked))}>
          <span className="cn-mono">{name}</span>
        </Checkbox>
      ))}
    </CheckRow>
  );

  const limitRows = data.limits.map((row) => {
    const draft = drafts[row.name] ?? { perMinute: '', perHour: '' };
    const edit = (key: 'perMinute' | 'perHour', value: string) => setDrafts({ ...drafts, [row.name]: { ...draft, [key]: value } });
    const changed = draft.perMinute !== String(row.perMinute) || draft.perHour !== String(row.perHour);
    const name = (
      <span key="name" title={m.about[row.name]}>
        <RowTitle sub={<span className="cn-mono">{`${row.name} · ${fill(m.defaults, { rules: row.defaultRules.map(rule).join(' · ') })}`}</span>}>{m.names[row.name]}</RowTitle>
        {(RATE_LIMIT_MODEL_COST as readonly string[]).includes(row.name) && <Badge tone="warn">{m.modelCost}</Badge>}
      </span>
    );
    if (!row.editable) return [name, <Fine key="fixed">{m.notEditable}</Fine>, '', '', ''];
    return [
      name,
      <MiniInput key="minute" className="cn-settings-num" type="number" inputMode="numeric" min={1} max={1_000_000} step={1} aria-label={`${m.names[row.name]} ${m.perMinute}`} value={draft.perMinute} disabled={busy} onChange={(e) => edit('perMinute', e.target.value)} />,
      <MiniInput key="hour" className="cn-settings-num" type="number" inputMode="numeric" min={1} max={1_000_000} step={1} aria-label={`${m.names[row.name]} ${m.perHour}`} value={draft.perHour} disabled={busy} onChange={(e) => edit('perHour', e.target.value)} />,
      <Badge key="state" tone={row.overridden ? 'warn' : undefined}>{row.overridden ? m.custom : m.default}</Badge>,
      <span key="actions" className="cn-settings-acts">
        <TextAction disabled={busy || !changed} onClick={() => void save(row.name)}>{m.save}</TextAction>
        {row.overridden && <TextAction disabled={busy} onClick={() => void reset(row.name)}>{m.reset}</TextAction>}
      </span>,
    ];
  });

  const ceilingRows = data.ceilings.map((row) => {
    const draft = ceilingDrafts[row.key] ?? '';
    const ruleOf = (value: number) => fill(row.per === 'day' ? m.dayRule : m.minuteRule, { n: n(value) });
    return [
      /* The default is shown once the value has been changed, beside 恢复默认. */
      <RowTitle key="name" sub={<span className="cn-mono">{row.overridden ? `${row.key} · ${fill(m.ceilingDefault, { rule: ruleOf(row.defaultValue) })}` : row.key}</span>}>{m.ceilings[row.key]}</RowTitle>,
      <InlineFields key="value">
        <MiniInput className="cn-settings-num" type="number" inputMode="numeric" min={1} max={100_000} step={1} aria-label={m.ceilings[row.key]} value={draft} disabled={busy} onChange={(e) => setCeilingDrafts({ ...ceilingDrafts, [row.key]: e.target.value })} />
        {row.per === 'day' ? m.dayUnit : m.minuteUnit}
      </InlineFields>,
      row.exemptedBy ? fill(m.exemptedBy, { name: row.exemptedBy }) : m.notExemptable,
      <span key="actions" className="cn-settings-acts">
        <TextAction disabled={busy || draft === String(row.value)} onClick={() => void saveCeiling(row.key)}>{m.save}</TextAction>
        {row.overridden && <TextAction disabled={busy} onClick={() => void resetCeiling(row.key)}>{m.reset}</TextAction>}
      </span>,
    ];
  });

  const exemptRows = data.exemptions.map((row) => {
    const scope = scopes[row.userId] ?? row.limits;
    return [
      <Person key="account" name={row.name} email={row.email} />,
      <Fold key="covers" summary={fill(m.coverCount, { n: n(scope.length) })}>
        {checkboxes(`scope-${row.userId}`, row.name, scope, (next) => setScopes({ ...scopes, [row.userId]: next }))}
      </Fold>,
      <span key="since">
        {row.note ?? '—'}
        <small className="cn-sub">{formatDay(row.createdAt)}</small>
      </span>,
      <span key="actions" className="cn-settings-acts">
        <TextAction disabled={busy || scope.length === 0 || sameSet(scope, row.limits)} onClick={() => void saveScope(row)}>{m.saveCovers}</TextAction>
        <TextAction disabled={busy} onClick={() => { setError(''); setRemoving(row); }}>{m.remove}</TextAction>
      </span>,
    ];
  });

  return <>
    <PageHead title={m.title} lede={m.lede} />
    {error && !removing && <Note tone="err" role="alert" avatar={<CI name="alert" />}>{error}</Note>}
    {notice && <Note tone="warn" role="status">{notice}</Note>}
    <DataTable
      label={m.limitsTitle}
      columns={[{ label: m.limit, width: 1.6 }, { label: m.perMinute, width: 0.8 }, { label: m.perHour, width: 0.8 }, { label: m.status, width: 0.8 }, { label: '', width: 1, actions: true }]}
      rows={limitRows}
      empty={<StateCard title={m.errors.not_found} />}
    />
    <Panel title={m.ceilingsTitle}>
      <Fine>{m.ceilingsLede}</Fine>
      <DataTable
        label={m.ceilingsTitle}
        columns={[{ label: m.ceiling, width: 2 }, { label: m.value, width: 0.8 }, { label: m.exemption, width: 1.2 }, { label: '', width: 0.5, actions: true }]}
        rows={ceilingRows}
        empty={<StateCard title={m.errors.not_found} />}
      />
    </Panel>
    <Panel title={m.exemptTitle}>
      <form className="cn-settings-exempt" onSubmit={add}>
        {checkboxes('new', m.covers, covers, setCovers)}
        <FilterBar>
          <label className="ui-search">
            <CI name="users" />
            <input required value={account} placeholder={m.emailHint} aria-label={m.email} disabled={busy} onChange={(e) => setAccount(e.target.value)} />
          </label>
          <label className="ui-search">
            <input maxLength={200} value={note} placeholder={m.noteHint} aria-label={m.note} disabled={busy} onChange={(e) => setNote(e.target.value)} />
          </label>
          <Button look="primary" small type="submit" disabled={busy || covers.length === 0}>{m.add}</Button>
        </FilterBar>
      </form>
      <DataTable
        label={m.exemptTitle}
        columns={[{ label: m.account, width: 1.3 }, { label: m.coversColumn, width: 1.6 }, { label: m.noteSince, width: 1 }, { label: '', width: 1, actions: true }]}
        rows={exemptRows}
        empty={<StateCard icon="users" title={m.exemptEmpty} />}
      />
    </Panel>
    <RemoveExemption row={removing} error={error} busy={busy} onClose={() => !busy && setRemoving(null)} onConfirm={() => void remove()} />
  </>;
}

/** 移除「…」的豁免？: what removing does, 取消 and 移除. */
export function RemoveExemption({ row, error, busy, onClose, onConfirm }: { row: RateLimitExemptionRow | null; error: string; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const { t } = useI18n();
  const m = t.rateLimits;
  return (
    <Modal
      open={Boolean(row)}
      onClose={onClose}
      title={fill(m.removeTitle, { name: row?.name ?? '' })}
      icon="alert"
      danger
      footer={
        <>
          <Button data-autofocus="" onClick={onClose}>{t.common.actions.cancel}</Button>
          <Button look="danger" className="is-solid" busy={busy} onClick={onConfirm}>{m.remove}</Button>
        </>
      }
    >
      {error && <Note tone="err" role="alert" avatar={<CI name="alert" />}>{error}</Note>}
      <p>{m.removeBody}</p>
    </Modal>
  );
}
