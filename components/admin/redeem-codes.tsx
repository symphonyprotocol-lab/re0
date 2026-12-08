'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { api } from '@/lib/client/upload';
import { revealedFor, type Revealed } from '@/lib/client/revealed-code';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { CI } from '@/components/admin/console-icon';
import { Modal } from '@/components/admin/console-modal';
import { Button, Checkbox, Field, Input, Note, Textarea, buttonClass } from '@/components/ui/kit/parts';
import { ChoiceCards, CodeBlock, Fold, TextAction } from '@/components/ui/kit/records';
import { useToast } from '@/components/ui/toast';
import './cn-settings.css';

/* The form's times are UTC+8 wall clock, whatever the browser's zone (as on 价格与促销). */
const localTime = (iso: string) => new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 16);
const utcTime = (value: string) => (value ? new Date(`${value}:00+08:00`).toISOString() : '');

type Errors = Record<string, string>;

function useErrorText() {
  const { t } = useI18n();
  const errors = t.redeemAdmin.errors as Errors;
  return (code?: string) => (code && errors[code]) || errors.generic!;
}

interface Draft {
  name: string;
  note: string;
  kind: 'plan' | 'pack';
  months: string;
  quantity: string;
  mode: 'single' | 'multi';
  count: string;
  uses: string;
  unlimited: boolean;
  customCode: string;
  prefix: string;
  perCode: string;
  perUser: string;
  startsAt: string;
  expiresAt: string;
  noExpiry: boolean;
}

function freshDraft(): Draft {
  return {
    name: '',
    note: '',
    kind: 'pack',
    months: '1',
    quantity: '1',
    mode: 'single',
    count: '100',
    uses: '100',
    unlimited: false,
    customCode: '',
    prefix: '',
    perCode: '1',
    perUser: '1',
    startsAt: '',
    expiresAt: localTime(new Date(Date.now() + 90 * 86_400_000).toISOString()),
    noExpiry: false,
  };
}

function payload(draft: Draft) {
  const multi = draft.mode === 'multi';
  return {
    name: draft.name,
    note: draft.note,
    kind: draft.kind,
    planMonths: draft.kind === 'plan' ? draft.months : undefined,
    packQuantity: draft.kind === 'pack' ? draft.quantity : undefined,
    codeCount: multi ? 1 : draft.count,
    maxRedemptions: multi ? (draft.unlimited ? null : draft.uses) : draft.perCode,
    perUserLimit: draft.perUser,
    prefix: multi && draft.customCode.trim() ? '' : draft.prefix,
    customCode: multi ? draft.customCode : '',
    startsAt: draft.startsAt ? utcTime(draft.startsAt) : undefined,
    expiresAt: draft.noExpiry ? null : utcTime(draft.expiresAt),
  };
}

/** Whether the new-batch form may close on its own: not while it sends, nor once its codes are made (they show next, once). */
export function formMayClose(busy: boolean, result: unknown): boolean {
  return !busy && !result;
}

/* Which field a refusal is about, so that field is marked as well as the message shown. */
const FIELD_OF: Record<string, keyof Draft | 'limits'> = {
  invalid_name: 'name',
  invalid_note: 'note',
  invalid_target: 'months',
  invalid_count: 'count',
  invalid_limits: 'limits',
  invalid_prefix: 'prefix',
  invalid_custom_code: 'customCode',
  custom_code_taken: 'customCode',
  invalid_window: 'expiresAt',
};

function downloadCsv(name: string, codes: string[]) {
  const quote = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const blob = new Blob([`﻿${['code', ...codes].map(quote).join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `re0-redeem-codes-${name.replace(/[^\w-]+/g, '-').slice(0, 40) || 'batch'}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

/** `生成兑换码`: the button, the new-batch form, then the codes it made, to download or copy. */
export function CreateBatchButton({ planCredits, packCredits }: { planCredits: number; packCredits: number }) {
  const { t } = useI18n();
  const r = t.redeemAdmin;
  const router = useRouter();
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(freshDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code?: string; text: string } | null>(null);
  const [result, setResult] = useState<{ id: string; name: string; codes: string[] } | null>(null);
  const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));

  const close = () => {
    if (busy) return;
    setOpen(false);
    if (result) {
      setResult(null);
      router.refresh();
    }
  };
  /* The form's own close. It closes by itself once the codes are made (its `open` turns false), and that close must not take the codes away before they are shown. */
  const closeForm = () => {
    if (!formMayClose(busy, result)) return;
    setOpen(false);
  };
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await api<{ batch?: { id: string; name: string }; codes?: string[]; error?: string }>('/api/admin/redeem-batches', { method: 'POST', json: payload(draft) });
      if (!response.ok || !response.data.batch) {
        setError({ code: response.data.error, text: errorText(response.data.error) });
        return;
      }
      setResult({ id: response.data.batch.id, name: response.data.batch.name, codes: response.data.codes ?? [] });
      setDraft(freshDraft());
    } catch {
      setError({ text: errorText() });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button look="primary" small icon="plus" onClick={() => { setError(null); setOpen(true); }}>
        {r.create}
      </Button>
      <NewBatchDialog
        open={open && !result}
        draft={draft}
        set={set}
        busy={busy}
        error={error}
        planCredits={planCredits}
        packCredits={packCredits}
        onClose={closeForm}
        onSubmit={() => void submit()}
      />
      <MadeCodesDialog result={open ? result : null} onClose={close} onView={() => { setOpen(false); setResult(null); }} />
    </>
  );
}

/** The new-batch form (the mockup's 生成兑换码 dialog). */
export function NewBatchDialog({ open, draft, set, busy, error, planCredits, packCredits, onClose, onSubmit }: {
  open: boolean;
  draft: Draft;
  set: (change: Partial<Draft>) => void;
  busy: boolean;
  error: { code?: string; text: string } | null;
  planCredits: number;
  packCredits: number;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const { t, locale } = useI18n();
  const r = t.redeemAdmin;
  const f = r.form;
  const n = (value: number) => formatNumber(value, locale);
  const field = error?.code ? FIELD_OF[error.code] : undefined;
  // invalid_target is about whichever target field is showing: months for a plan, quantity for a pack.
  const bad = field === 'months' && draft.kind === 'pack' ? 'quantity' : field;
  const invalid = (field: keyof Draft | 'limits') => (bad === field ? true : undefined);
  const multi = draft.mode === 'multi';
  return (
    <Modal
      footStart
      open={open}
      onClose={onClose}
      title={f.title}
      subtitle={f.subtitle}
      icon="gift"
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button look="primary" type="submit" form="redeem-batch-form" busy={busy}>
            {busy ? f.submitting : f.submit}
          </Button>
        </>
      }
    >
      <form
        id="redeem-batch-form"
        className="cn-dialog-form"
        /* The server's answer is the note in the form (v48 rf-bad), not the browser's bubble. */
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <Field id="redeem-name" label={f.name} note={f.nameNote}>
          <Input id="redeem-name" required maxLength={80} aria-invalid={invalid('name')} placeholder={f.nameHint} value={draft.name} onChange={(event) => set({ name: event.target.value })} />
        </Field>
        <div className="ui-field">
          <span className="ui-field-label">{f.kind}</span>
          <ChoiceCards name="redeem-kind" label={f.kind} value={draft.kind} onChange={(kind) => set({ kind: kind as Draft['kind'] })} items={[{ value: 'plan', label: f.kindPlan }, { value: 'pack', label: f.kindPack }]} />
        </div>
        {draft.kind === 'plan' ? (
          <Field id="redeem-months" label={f.months} hint={fill(f.creditsPlan, { credits: n(planCredits), months: draft.months || '—' })}>
            <Input id="redeem-months" type="number" min={1} max={12} required aria-invalid={invalid('months')} value={draft.months} onChange={(event) => set({ months: event.target.value })} />
          </Field>
        ) : (
          <Field id="redeem-quantity" label={f.quantity} hint={fill(f.creditsPack, { credits: n(packCredits * (Number(draft.quantity) || 0)) })}>
            <Input id="redeem-quantity" type="number" min={1} max={10} required aria-invalid={invalid('quantity')} value={draft.quantity} onChange={(event) => set({ quantity: event.target.value })} />
          </Field>
        )}
        <div className="ui-field">
          <span className="ui-field-label">{f.mode}</span>
          <ChoiceCards name="redeem-mode" label={f.mode} value={draft.mode} onChange={(mode) => set({ mode: mode as Draft['mode'] })} items={[{ value: 'single', label: f.modeSingle }, { value: 'multi', label: f.modeMulti }]} />
        </div>
        {multi ? (
          <div className="cn-settings-2">
            <Field id="redeem-uses" label={f.uses}>
              <Input id="redeem-uses" type="number" min={1} required={!draft.unlimited} disabled={draft.unlimited} aria-invalid={invalid('limits')} value={draft.uses} onChange={(event) => set({ uses: event.target.value })} />
              <Checkbox checked={draft.unlimited} onChange={(event) => set({ unlimited: event.target.checked })}>
                {f.unlimited}
              </Checkbox>
            </Field>
            <Field id="redeem-custom" label={f.customCode} hint={f.customHint}>
              <Input id="redeem-custom" maxLength={40} autoComplete="off" aria-invalid={invalid('customCode')} value={draft.customCode} onChange={(event) => set({ customCode: event.target.value.toUpperCase() })} />
            </Field>
          </div>
        ) : (
          <div className="cn-settings-2">
            <Field id="redeem-count" label={f.count}>
              <Input id="redeem-count" type="number" inputMode="numeric" min={1} max={10000} required aria-invalid={invalid('count')} value={draft.count} onChange={(event) => set({ count: event.target.value })} />
            </Field>
            <Field id="redeem-prefix" label={f.prefix} note={f.prefixNote}>
              <Input id="redeem-prefix" maxLength={8} autoComplete="off" aria-invalid={invalid('prefix')} value={draft.prefix} onChange={(event) => set({ prefix: event.target.value.toUpperCase() })} />
            </Field>
          </div>
        )}
        {error && <Note tone="err" role="alert" avatar={<CI name="alert" />}>{error.text}</Note>}
        <Fold summary={f.advanced} open={bad === 'expiresAt' || bad === 'note' || (multi && bad === 'prefix') || (!multi && bad === 'limits') || undefined}>
          <div className="cn-settings-2">
            {multi && !draft.customCode.trim() && (
              <Field id="redeem-prefix" label={f.prefix} note={f.prefixNote}>
                <Input id="redeem-prefix" maxLength={8} autoComplete="off" aria-invalid={invalid('prefix')} value={draft.prefix} onChange={(event) => set({ prefix: event.target.value.toUpperCase() })} />
              </Field>
            )}
            {!multi && (
              <Field id="redeem-per-code" label={f.perCode}>
                <Input id="redeem-per-code" type="number" min={1} required aria-invalid={invalid('limits')} value={draft.perCode} onChange={(event) => set({ perCode: event.target.value })} />
              </Field>
            )}
            <Field id="redeem-per-user" label={f.perUser}>
              <Input id="redeem-per-user" type="number" min={1} max={1000} required aria-invalid={invalid('limits')} value={draft.perUser} onChange={(event) => set({ perUser: event.target.value })} />
            </Field>
            <Field id="redeem-starts" label={f.startsAt} hint={f.startsHint}>
              <Input id="redeem-starts" type="datetime-local" value={draft.startsAt} onChange={(event) => set({ startsAt: event.target.value })} />
            </Field>
            <Field id="redeem-expires" label={f.expiresAt}>
              <Input id="redeem-expires" type="datetime-local" required={!draft.noExpiry} disabled={draft.noExpiry} aria-invalid={invalid('expiresAt')} value={draft.expiresAt} onChange={(event) => set({ expiresAt: event.target.value })} />
              <Checkbox checked={draft.noExpiry} onChange={(event) => set({ noExpiry: event.target.checked })}>
                {f.noExpiry}
              </Checkbox>
            </Field>
            <div className="cn-settings-wide">
              <Field id="redeem-note" label={f.note} hint={f.noteHint}>
                <Textarea id="redeem-note" maxLength={500} rows={2} aria-invalid={invalid('note')} value={draft.note} onChange={(event) => set({ note: event.target.value })} />
              </Field>
            </div>
          </div>
        </Fold>
      </form>
    </Modal>
  );
}

/** 已生成 n 个兑换码: the codes, shown this once, to download or copy; then the batch. */
export function MadeCodesDialog({ result, onClose, onView }: { result: { id: string; name: string; codes: string[] } | null; onClose: () => void; onView: () => void }) {
  const { t, locale } = useI18n();
  const r = t.redeemAdmin;
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!result) return;
    await navigator.clipboard.writeText(result.codes.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 2_000);
  };
  return (
    <Modal
      footStart
      open={Boolean(result)}
      onClose={onClose}
      title={fill(r.result.title, { n: formatNumber(result?.codes.length ?? 0, locale) })}
      icon="gift"
      footer={
        result && (
          <>
            <Button onClick={onClose}>{t.common.actions.cancel}</Button>
            <Link className={buttonClass('primary')} href={`/admin/redeem-codes/${result.id}`} onClick={onView}>
              {r.result.view}
            </Link>
          </>
        )
      }
    >
      {result && (
        <>
          <p>{r.result.body}</p>
          <CodeBlock className="cn-settings-codes">{result.codes.join('\n')}</CodeBlock>
          <div className="cn-acts">
            <TextAction onClick={() => downloadCsv(result.name, result.codes)}>{r.result.download}</TextAction>
            <TextAction onClick={() => void copy()}>{copied ? r.result.copied : r.result.copy}</TextAction>
          </div>
        </>
      )}
    </Modal>
  );
}

/** A batch page's buttons: export its codes, edit name / note / expiry, and disable or enable the whole batch. */
export function BatchActions({ batch, exportHref }: { batch: { id: string; name: string; note: string | null; status: 'active' | 'disabled'; expiresAt: string | null }; exportHref: string }) {
  const { t } = useI18n();
  const d = t.redeemAdmin.detail;
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState(batch.name);
  const [note, setNote] = useState(batch.note ?? '');
  const [expiresAt, setExpiresAt] = useState(batch.expiresAt ? localTime(batch.expiresAt) : '');
  const [noExpiry, setNoExpiry] = useState(!batch.expiresAt);

  const patch = async (json: Record<string, unknown>, after: () => void) => {
    setBusy(true);
    setError('');
    try {
      const response = await api<{ error?: string }>(`/api/admin/redeem-batches/${batch.id}`, { method: 'PATCH', json });
      if (!response.ok) {
        setError(errorText(response.data.error));
        return;
      }
      after();
      toast(d.saved);
      router.refresh();
    } catch {
      setError(errorText());
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    const changes: Record<string, unknown> = { name, note };
    const original = batch.expiresAt ? localTime(batch.expiresAt) : '';
    if (noExpiry ? batch.expiresAt !== null : expiresAt !== original) changes.expiresAt = noExpiry ? null : utcTime(expiresAt);
    void patch(changes, () => setEditing(false));
  };
  const toggle = () => void patch({ status: batch.status === 'active' ? 'disabled' : 'active' }, () => setConfirming(false));
  const failed = error && <Note tone="err" role="alert" avatar={<CI name="alert" />}>{error}</Note>;

  return (
    <>
      {!editing && !confirming && failed}
      <TextAction title={t.console.list.exportHint} onClick={() => window.location.assign(exportHref)}>
        <CI name="upload" />
        {d.exportCodes}
      </TextAction>
      <TextAction
        disabled={busy}
        onClick={() => {
          /* Each opening starts from the saved batch: a cancelled draft (say, "no expiry" ticked) is not saved by the next one. */
          setError('');
          setName(batch.name);
          setNote(batch.note ?? '');
          setExpiresAt(batch.expiresAt ? localTime(batch.expiresAt) : '');
          setNoExpiry(!batch.expiresAt);
          setEditing(true);
        }}
      >
        {d.edit}
      </TextAction>
      <Button
        look={batch.status === 'active' ? 'danger' : 'primary'}
        small
        busy={busy && !editing && !confirming}
        disabled={busy}
        onClick={() => {
          setError('');
          if (batch.status === 'active') setConfirming(true);
          else toggle();
        }}
      >
        {batch.status === 'active' ? d.disable : d.enable}
      </Button>
      <EditBatchDialog
        open={editing}
        busy={busy}
        error={editing ? error : ''}
        values={{ name, note, expiresAt, noExpiry }}
        set={{ name: setName, note: setNote, expiresAt: setExpiresAt, noExpiry: setNoExpiry }}
        onClose={() => !busy && setEditing(false)}
        onSave={save}
      />
      <DisableBatchDialog open={confirming} busy={busy} error={confirming ? error : ''} onClose={() => !busy && setConfirming(false)} onConfirm={toggle} />
    </>
  );
}

/** 编辑批次: only the name, the note and the expiry. */
export function EditBatchDialog({ open, busy, error, values, set, onClose, onSave }: {
  open: boolean;
  busy: boolean;
  error: string;
  values: { name: string; note: string; expiresAt: string; noExpiry: boolean };
  set: { name: (value: string) => void; note: (value: string) => void; expiresAt: (value: string) => void; noExpiry: (value: boolean) => void };
  onClose: () => void;
  onSave: () => void;
}) {
  const { t } = useI18n();
  const d = t.redeemAdmin.detail;
  const f = t.redeemAdmin.form;
  return (
    <Modal
      footStart
      open={open}
      onClose={onClose}
      title={d.editTitle}
      subtitle={d.editHint}
      icon="pen"
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button look="primary" type="submit" form="redeem-edit-form" busy={busy}>
            {d.save}
          </Button>
        </>
      }
    >
      <form
        id="redeem-edit-form"
        className="cn-dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        {error && <Note tone="err" role="alert" avatar={<CI name="alert" />}>{error}</Note>}
        <Field id="redeem-edit-name" label={d.editName} note={f.nameNote}>
          <Input id="redeem-edit-name" required maxLength={80} value={values.name} onChange={(event) => set.name(event.target.value)} />
        </Field>
        <Field id="redeem-edit-note" label={d.editNote} note={d.noteLimit}>
          <Textarea id="redeem-edit-note" maxLength={500} rows={2} value={values.note} onChange={(event) => set.note(event.target.value)} />
        </Field>
        <Field id="redeem-edit-expires" label={d.expires} note={d.zone}>
          <Input id="redeem-edit-expires" type="datetime-local" required={!values.noExpiry} disabled={values.noExpiry} value={values.expiresAt} onChange={(event) => set.expiresAt(event.target.value)} />
          <Checkbox checked={values.noExpiry} onChange={(event) => set.noExpiry(event.target.checked)}>
            {f.noExpiry}
          </Checkbox>
        </Field>
      </form>
    </Modal>
  );
}

/** 停用这个批次？: what disabling does, 取消 and 停用批次. */
export function DisableBatchDialog({ open, busy, error, onClose, onConfirm }: { open: boolean; busy: boolean; error: string; onClose: () => void; onConfirm: () => void }) {
  const { t } = useI18n();
  const d = t.redeemAdmin.detail;
  return (
    <Modal
      footStart
      open={open}
      onClose={onClose}
      title={d.disableTitle}
      icon="ban"
      danger
      footer={
        <>
          <Button data-autofocus="" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button look="danger" busy={busy} onClick={onConfirm}>
            {d.disable}
          </Button>
        </>
      }
    >
      {error && <Note tone="err" role="alert" avatar={<CI name="alert" />}>{error}</Note>}
      <p>{d.disableBody}</p>
    </Modal>
  );
}

/* ---- A batch's codes: shown one at a time, on request ---- */

interface RevealState {
  /** The codes shown now, by id. */
  shown: (id: string, on: boolean) => void;
  failed: (message: string) => void;
}
const RevealContext = createContext<RevealState | null>(null);

/**
 * Around a batch's list of codes: says why a code could not be shown (over
 * the list), and that showing one is recorded (under it) while one is shown.
 */
export function RevealScope({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState('');
  const mark = useCallback((id: string, on: boolean) => {
    setShown((current) => {
      if (current.has(id) === on) return current;
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    if (on) setError('');
  }, []);
  const failed = useCallback((message: string) => setError(message), []);
  return (
    <RevealContext.Provider value={{ shown: mark, failed }}>
      {error && <Note tone="err" role="alert" avatar={<CI name="alert" />}>{error}</Note>}
      {children}
      {shown.size > 0 && <Note tone="warn" avatar={<CI name="eye" />}>{t.redeemAdmin.detail.revealHint}</Note>}
    </RevealContext.Provider>
  );
}

/** `····7KQ2` until "显示", which fetches the plaintext (and is audited). */
export function RevealCode({ id, last4 }: { id: string; last4: string }) {
  const { t } = useI18n();
  const d = t.redeemAdmin.detail;
  const errorText = useErrorText();
  const toast = useToast();
  const scope = useContext(RevealContext);
  const [revealed, setRevealed] = useState<Revealed>(null);
  const code = revealedFor(revealed, id);
  const setCode = (value: null) => setRevealed(value);
  const [busy, setBusy] = useState(false);
  const shown = scope?.shown;
  useEffect(() => {
    if (!code || !shown) return;
    shown(id, true);
    return () => shown(id, false);
  }, [code, id, shown]);
  const fail = (message: string) => (scope ? scope.failed(message) : toast(message));
  const reveal = async () => {
    setBusy(true);
    try {
      const response = await api<{ code?: string; error?: string }>(`/api/admin/redeem-codes/${id}/reveal`, { method: 'POST' });
      if (response.ok && response.data.code) setRevealed({ id, code: response.data.code });
      else fail(errorText(response.data.error));
    } catch {
      fail(errorText());
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="cn-settings-code">
      <span className="cn-mono">{code ?? `····${last4}`}</span>
      <button type="button" className="ui-link" disabled={busy} title={d.revealHint} onClick={() => (code ? setCode(null) : void reveal())}>
        {code ? d.hide : d.reveal}
      </button>
    </span>
  );
}

/** One code off or back on. */
export function CodeToggle({ id, status }: { id: string; status: 'active' | 'disabled' }) {
  const { t } = useI18n();
  const d = t.redeemAdmin.detail;
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      const response = await api<{ error?: string }>(`/api/admin/redeem-codes/${id}`, { method: 'PATCH', json: { status: status === 'active' ? 'disabled' : 'active' } });
      if (!response.ok) toast(errorText(response.data.error));
      else router.refresh();
    } catch {
      toast(errorText());
    } finally {
      setBusy(false);
    }
  };
  return (
    <TextAction disabled={busy} onClick={() => void toggle()}>
      {status === 'active' ? d.disableCode : d.enableCode}
    </TextAction>
  );
}
