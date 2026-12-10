'use client';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useI18n } from '@/i18n/client';
import { formatUsd } from '@/i18n/format';
import type { PricingView, PriceView, CreditAmountView } from '@/lib/domain/pricing';
import type { InfraCostRatesView } from '@/lib/domain/infra-cost';
import type { EarnedSettingsView } from '@/lib/services/earned';
import { EARNED_BOUNDS } from '@/lib/constants';
import { CI } from '@/components/admin/console-icon';
import { Badge, Button, Checkbox, Field, Input, Note, Switch } from '@/components/ui/kit/parts';
import { Fine, InlineFields, MiniInput, PageHead, Panel } from '@/components/ui/kit/records';
import './cn-settings.css';

// datetime-local uses the explicitly labelled business timezone, regardless of the browser timezone.
const localTime = (iso: string) => new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 16);
const utcTime = (value: string) => (value ? new Date(`${value}:00+08:00`).toISOString() : '');

/** What a save said: done, or why not. */
type Said = { ok: boolean; text: string } | null;

/** The three settings sections the page's 保存 saves, each to its own endpoint against its own revision. */
const SETTINGS = ['pricing-welcome', 'pricing-earned', 'pricing-infra'] as const;
type SettingsForm = (typeof SETTINGS)[number];

function Said({ said }: { said: Said }) {
  if (!said) return null;
  return said.ok ? (
    <Note tone="ok" role="status">{said.text}</Note>
  ) : (
    <Note tone="err" role="alert" avatar={<CI name="alert" />}>{said.text}</Note>
  );
}

/** A setting's number with its unit after it (the mockup's fld + fee). */
function NumberField({ id, label, unit, title, children }: { id: string; label: ReactNode; unit?: ReactNode; title?: string; children: ReactNode }) {
  return (
    <Field id={id} label={<span title={title}>{label}</span>}>
      <InlineFields>
        {children}
        {unit}
      </InlineFields>
    </Field>
  );
}

/**
 * `/admin/pricing` (the mockup's 价格与促销): Plan and Pack with their
 * promotions, each saved on its own; then welcome credits, Earned and the
 * infrastructure rates, which the head's 保存 saves (each section that has
 * changes, to its own endpoint).
 */
export function PricingBoard({ initial, configured, welcome, infraCosts, earned }: {
  initial: PricingView;
  earned: EarnedSettingsView;
  configured: boolean;
  welcome: CreditAmountView;
  infraCosts: InfraCostRatesView;
}) {
  const { t } = useI18n();
  const p = t.pricingAdmin;
  const [dirty, setDirty] = useState<Record<SettingsForm, boolean>>({ 'pricing-welcome': false, 'pricing-earned': false, 'pricing-infra': false });
  const changed = (form: SettingsForm) => (value: boolean) => setDirty((current) => (current[form] === value ? current : { ...current, [form]: value }));
  /* Each changed section goes through its own form's submit, so the browser checks its fields first. */
  const saveAll = () => {
    for (const id of SETTINGS) if (dirty[id]) (document.getElementById(id) as HTMLFormElement | null)?.requestSubmit();
  };
  return (
    <>
      <PageHead
        title={p.title}
        lede={p.lede}
        actions={
          <Button look="primary" small disabled={!SETTINGS.some((id) => dirty[id])} onClick={saveAll}>
            {p.saveAll}
          </Button>
        }
      />
      <div className="cn-settings-2">
        {(['plan', 'pack'] as const).map((kind) => (
          <PriceForm key={kind} kind={kind} initial={initial[kind]} configured={configured} />
        ))}
        <Fine className="cn-settings-wide">{p.note}</Fine>
        <WelcomeCreditsForm initial={welcome} onDirty={changed('pricing-welcome')} />
        <EarnedForm initial={earned} onDirty={changed('pricing-earned')} />
        <InfraCostForm initial={infraCosts} onDirty={changed('pricing-infra')} />
      </div>
    </>
  );
}

function PriceForm({ kind, initial, configured }: { kind: 'plan' | 'pack'; initial: PriceView; configured: boolean }) {
  const { t } = useI18n();
  const p = t.pricingAdmin;
  const [price, setPrice] = useState(initial);
  const [regular, setRegular] = useState((initial.priceMinor / 100).toFixed(2));
  const [credits, setCredits] = useState(String(initial.credits));
  const [enabled, setEnabled] = useState(Boolean(initial.promotion));
  const [promo, setPromo] = useState(initial.promotion ? (initial.promotion.priceMinor / 100).toFixed(2) : '');
  const [start, setStart] = useState(initial.promotion ? localTime(initial.promotion.startsAt) : '');
  const [end, setEnd] = useState(initial.promotion ? localTime(initial.promotion.endsAt) : '');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setSaid(null);
    try {
      const cents = (s: string) => (/^\d+(?:\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : NaN);
      const response = await fetch('/api/admin/pricing', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kind,
          revision: price.revision,
          priceMinor: cents(regular),
          credits: Number(credits),
          promotion: enabled ? { priceMinor: cents(promo), startsAt: utcTime(start), endsAt: utcTime(end) } : null,
        }),
      });
      const result = (await response.json()) as { price?: PriceView; error?: keyof typeof p.errors };
      if (!response.ok || !result.price) {
        setSaid({ ok: false, text: (result.error && p.errors[result.error]) || t.common.errors.generic });
        return;
      }
      setPrice(result.price);
      setSaid({ ok: true, text: p.saved });
    } catch {
      setSaid({ ok: false, text: t.common.errors.network });
    } finally {
      setBusy(false);
    }
  }
  const status = price.promotion
    ? price.promotional
      ? 'active'
      : Date.parse(price.promotion.endsAt) <= Date.now()
        ? 'ended'
        : 'scheduled'
    : null;
  const id = `pricing-${kind}`;
  return (
    <form className="cn-settings-form" onSubmit={save}>
      <Panel title={kind === 'plan' ? 'Plan' : 'Pack'}>
        {!configured && <Note tone="warn" role="status" avatar={<CI name="alert" />}>{p.unavailable}</Note>}
        <p className="cn-settings-current">
          {p.current}: <b>{formatUsd(price.effectivePriceMinor, 'en')}</b>
        </p>
        <fieldset disabled={busy || !configured} className="cn-settings-fields">
          <div className="cn-settings-2">
            <Field id={`${id}-regular`} label={p.regular}>
              <Input id={`${id}-regular`} type="number" inputMode="decimal" min="0.01" max="1000000" step="0.01" required value={regular} onChange={(e) => setRegular(e.target.value)} />
            </Field>
            <Field id={`${id}-credits`} label={kind === 'plan' ? p.planCredits : p.packCredits}>
              <Input id={`${id}-credits`} type="number" inputMode="numeric" min="1" max="100000000" step="1" required value={credits} onChange={(e) => setCredits(e.target.value)} />
            </Field>
          </div>
          <Checkbox className="cn-settings-check" checked={enabled} onChange={(e) => setEnabled(e.target.checked)}>
            {p.promotion}
          </Checkbox>
          {status && <Badge tone={status === 'active' ? 'ok' : status === 'scheduled' ? 'info' : undefined}>{p[status]}</Badge>}
          {enabled && (
            <div className="cn-settings-2">
              <Field id={`${id}-promo`} label={p.promotional}>
                <Input id={`${id}-promo`} type="number" inputMode="decimal" min="0.01" max="1000000" step="0.01" required value={promo} onChange={(e) => setPromo(e.target.value)} />
              </Field>
              <span />
              <Field id={`${id}-start`} label={p.startsAt}>
                <Input id={`${id}-start`} type="datetime-local" required value={start} onChange={(e) => setStart(e.target.value)} />
              </Field>
              <Field id={`${id}-end`} label={p.endsAt}>
                <Input id={`${id}-end`} type="datetime-local" required value={end} onChange={(e) => setEnd(e.target.value)} />
              </Field>
            </div>
          )}
          <Said said={said} />
          <div className="cn-acts">
            <Button look="primary" small type="submit" busy={busy} disabled={!configured}>
              {p.save}
            </Button>
          </div>
        </fieldset>
      </Panel>
    </form>
  );
}

/** Reports whether a section differs from what was saved, for the page's 保存. */
function useDirty(value: boolean, onDirty: (value: boolean) => void) {
  useEffect(() => onDirty(value), [value, onDirty]);
}

function WelcomeCreditsForm({ initial, onDirty }: { initial: CreditAmountView; onDirty: (value: boolean) => void }) {
  const { t } = useI18n();
  const p = t.pricingAdmin;
  const labels = p.welcome;
  const [saved, setSaved] = useState(initial);
  const [amount, setAmount] = useState(String(initial.credits));
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  useDirty(amount !== String(saved.credits), onDirty);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setSaid(null);
    try {
      const credits = /^\d+$/.test(amount) ? Number(amount) : null;
      const response = await fetch('/api/admin/pricing', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'welcome', credits, revision: saved.revision }),
      });
      const result = (await response.json()) as { welcome?: CreditAmountView; error?: keyof typeof p.errors };
      const updated = result.welcome;
      if (!response.ok || !updated) {
        setSaid({ ok: false, text: (result.error && p.errors[result.error]) || t.common.errors.generic });
        return;
      }
      setSaved(updated);
      setSaid({ ok: true, text: labels.saved });
    } catch {
      setSaid({ ok: false, text: t.common.errors.network });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form id="pricing-welcome" className="cn-settings-form" onSubmit={save}>
      <Panel title={p.other}>
        <fieldset disabled={busy} className="cn-settings-fields">
          <NumberField id="pricing-welcome-amount" label={labels.label} unit={p.creditsUnit} title={labels.note}>
            <MiniInput id="pricing-welcome-amount" className="cn-settings-num" type="number" inputMode="numeric" required min={0} max="100000000" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </NumberField>
          <Said said={said} />
        </fieldset>
      </Panel>
    </form>
  );
}

const infraFields = [
  { key: 'transferPerGb', step: '0.000000000001', min: '0.000000000001' },
  { key: 'blobStoragePerGbMonth', step: '0.000000000001', min: '0.000000000001' },
  { key: 'databaseStoragePerGbMonth', step: '0.000000000001', min: '0.000000000001' },
  { key: 'databaseIndexFactor', step: '0.0001', min: '1' },
  { key: 'chunkRowBytes', step: '1', min: '1' },
] as const;
type InfraValues = Record<(typeof infraFields)[number]['key'], string>;
const infraValues = (rates: InfraCostRatesView): InfraValues => ({
  transferPerGb: rates.transferPerGb,
  blobStoragePerGbMonth: rates.blobStoragePerGbMonth,
  databaseStoragePerGbMonth: rates.databaseStoragePerGbMonth,
  databaseIndexFactor: rates.databaseIndexFactor,
  chunkRowBytes: String(rates.chunkRowBytes),
});

/** Our infrastructure rates: transfer, Blob and database storage (docs/audit/credit-import-audit.md P4). */
function InfraCostForm({ initial, onDirty }: { initial: InfraCostRatesView; onDirty: (value: boolean) => void }) {
  const { t } = useI18n();
  const p = t.pricingAdmin;
  const labels = p.infraCosts;
  const [saved, setSaved] = useState(initial);
  const [values, setValues] = useState<InfraValues>(() => infraValues(initial));
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  const before = infraValues(saved);
  useDirty(infraFields.some(({ key }) => values[key] !== before[key]), onDirty);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setSaid(null);
    try {
      const response = await fetch('/api/admin/pricing', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kind: 'infra_costs',
          revision: saved.revision,
          transferPerGb: values.transferPerGb.trim(),
          blobStoragePerGbMonth: values.blobStoragePerGbMonth.trim(),
          databaseStoragePerGbMonth: values.databaseStoragePerGbMonth.trim(),
          databaseIndexFactor: values.databaseIndexFactor.trim(),
          chunkRowBytes: /^\d+$/.test(values.chunkRowBytes.trim()) ? Number(values.chunkRowBytes.trim()) : null,
        }),
      });
      const result = (await response.json()) as { infraCosts?: InfraCostRatesView; error?: keyof typeof p.errors };
      if (!response.ok || !result.infraCosts) {
        setSaid({ ok: false, text: (result.error && p.errors[result.error]) || t.common.errors.generic });
        return;
      }
      setSaved(result.infraCosts);
      setValues(infraValues(result.infraCosts));
      setSaid({ ok: true, text: labels.saved });
    } catch {
      setSaid({ ok: false, text: t.common.errors.network });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form id="pricing-infra" className="cn-settings-form" onSubmit={save}>
      <Panel title={labels.title}>
        <fieldset disabled={busy} className="cn-settings-fields" title={labels.note}>
          {infraFields.map((field) => (
            <NumberField key={field.key} id={`pricing-infra-${field.key}`} label={labels.fields[field.key]} unit={labels.units[field.key] || undefined} title={labels.about[field.key]}>
              <MiniInput
                className="cn-settings-num"
                id={`pricing-infra-${field.key}`}
                type="number"
                inputMode="decimal"
                required
                min={field.min}
                step={field.step}
                value={values[field.key]}
                onChange={(e) => setValues({ ...values, [field.key]: e.target.value })}
              />
            </NumberField>
          ))}
          <Said said={said} />
        </fieldset>
      </Panel>
    </form>
  );
}

/** Earned conversion and deductions (docs/design/earned-credits.md): `/api/admin/earned-settings`, against the revision loaded. */
function EarnedForm({ initial, onDirty }: { initial: EarnedSettingsView; onDirty: (value: boolean) => void }) {
  const { t } = useI18n();
  const p = t.pricingAdmin;
  const labels = p.earned;
  const [saved, setSaved] = useState(initial);
  const [convertEnabled, setConvertEnabled] = useState(initial.convertEnabled);
  const [deductEnabled, setDeductEnabled] = useState(initial.deductEnabled);
  const valuesOf = (settings: EarnedSettingsView) => ({
    convertRate: String(settings.convertRateBp / 10_000),
    convertMin: String(settings.convertMinCredits),
    deductPerCent: String(settings.deductCreditsPerCent),
    deductMax: String(settings.deductMaxPercent),
    deductMinCharge: String(settings.deductMinChargeMinor),
  });
  const [values, setValues] = useState(() => valuesOf(initial));
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  const before = valuesOf(saved);
  useDirty(convertEnabled !== saved.convertEnabled || deductEnabled !== saved.deductEnabled || (Object.keys(values) as (keyof typeof values)[]).some((key) => values[key] !== before[key]), onDirty);
  const whole = (value: string) => (/^\d+$/.test(value.trim()) ? Number(value.trim()) : null);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setSaid(null);
    try {
      const rate = Number(values.convertRate.trim());
      const response = await fetch('/api/admin/earned-settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          revision: saved.revision,
          convertEnabled,
          deductEnabled,
          convertRateBp: Number.isFinite(rate) ? Math.round(rate * 10_000) : null,
          convertMinCredits: whole(values.convertMin),
          deductCreditsPerCent: whole(values.deductPerCent),
          deductMaxPercent: whole(values.deductMax),
          deductMinChargeMinor: whole(values.deductMinCharge),
        }),
      });
      const result = (await response.json()) as { settings?: EarnedSettingsView; error?: keyof typeof p.errors };
      if (!response.ok || !result.settings) {
        setSaid({ ok: false, text: (result.error && p.errors[result.error]) || t.common.errors.generic });
        return;
      }
      setSaved(result.settings);
      setValues(valuesOf(result.settings));
      setConvertEnabled(result.settings.convertEnabled);
      setDeductEnabled(result.settings.deductEnabled);
      setSaid({ ok: true, text: labels.saved });
    } catch {
      setSaid({ ok: false, text: t.common.errors.network });
    } finally {
      setBusy(false);
    }
  }
  /* The server's bounds (EARNED_BOUNDS), so the form refuses what the save would. */
  const field = (key: keyof typeof values, bounds: { step: string; min: number; max: number }, unit?: string) => (
    <NumberField id={`earned-${key}`} label={labels[key]} unit={unit} title={labels.about[key]}>
      <MiniInput
                className="cn-settings-num"
        id={`earned-${key}`}
        type="number"
        inputMode="decimal"
        required
        min={bounds.min}
        max={bounds.max}
        step={bounds.step}
        value={values[key]}
        onChange={(e) => setValues({ ...values, [key]: e.target.value })}
      />
    </NumberField>
  );
  return (
    <form id="pricing-earned" className="cn-settings-form" onSubmit={save}>
      <Panel title={labels.title}>
        <fieldset disabled={busy} className="cn-settings-fields" title={labels.note}>
          <Switch className="cn-settings-switch" id="earned-convert-enabled" checked={convertEnabled} onChange={(e) => setConvertEnabled(e.target.checked)}>
            {labels.convertEnabled}
          </Switch>
          {field('convertRate', { step: '0.0001', min: EARNED_BOUNDS.convertRateBp.min / 10_000, max: EARNED_BOUNDS.convertRateBp.max / 10_000 })}
          {field('convertMin', { step: '1', ...EARNED_BOUNDS.convertMinCredits })}
          <Switch className="cn-settings-switch" id="earned-deduct-enabled" checked={deductEnabled} onChange={(e) => setDeductEnabled(e.target.checked)}>
            {labels.deductEnabled}
          </Switch>
          {field('deductPerCent', { step: '1', ...EARNED_BOUNDS.deductCreditsPerCent })}
          {field('deductMax', { step: '1', ...EARNED_BOUNDS.deductMaxPercent }, '%')}
          {field('deductMinCharge', { step: '1', ...EARNED_BOUNDS.deductMinChargeMinor }, '¢')}
          <Said said={said} />
        </fieldset>
      </Panel>
    </form>
  );
}
