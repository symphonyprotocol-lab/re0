'use client';
import { useId } from 'react';
import type { ServicePricingInput } from '@/lib/domain/service-pricing';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { Checkbox, Field, Input, fieldNote } from '@/components/ui/kit/parts';
import './cn-platform.css';

export function emptyServicePricing(service: 'embedding' | 'transcription' | 'firecrawl'): ServicePricingInput {
  return { unit: service === 'embedding' ? 'million_tokens' : service === 'transcription' ? 'seconds' : 'firecrawl_credits', price: '', minimumUnits: 0, incrementUnits: 0, source: '' };
}

/** The rarer billing rules (minimum, increment, the rate's source), folded away under the price. */
function MoreRules({ id, value, patch }: { id: string; value: ServicePricingInput; patch: (next: Partial<ServicePricingInput>) => void }) {
  const { t } = useI18n();
  const p = t.servicePricing;
  return (
    <details className="cn-platform-fold">
      <summary>{p.advanced}</summary>
      <div>
        <Field id={`${id}-minimum`} label={p.minimum}>
          <Input id={`${id}-minimum`} type="number" min="0" max="1000000" step="any" value={value.minimumUnits} onChange={(event) => patch({ minimumUnits: Number(event.target.value) })} />
        </Field>
        <Field id={`${id}-increment`} label={p.increment} hint={value.unit === 'million_tokens' ? p.quantityNote : undefined}>
          <Input id={`${id}-increment`} type="number" min="0" max="1000000" step="any" aria-describedby={value.unit === 'million_tokens' ? fieldNote(`${id}-increment`) : undefined} value={value.incrementUnits} onChange={(event) => patch({ incrementUnits: Number(event.target.value) })} />
        </Field>
        <Field id={`${id}-source`} label={p.source}>
          <Input id={`${id}-source`} maxLength={500} value={value.source} onChange={(event) => patch({ source: event.target.value })} />
        </Field>
      </div>
    </details>
  );
}

/**
 * A service's unit cost, inside the service's own form (the same submit
 * saves credentials and price): a checkbox turns it on (`label`), then the
 * price and the rarer rules. `priceLabel` names the price field.
 */
export function ServiceCostFields({ service, value, onChange, defaultValue, label, note, priceLabel }: {
  service: 'embedding' | 'transcription' | 'firecrawl'; value: ServicePricingInput | null;
  onChange: (value: ServicePricingInput | null) => void; defaultValue?: ServicePricingInput | null; label?: string; note?: string; priceLabel?: string;
}) {
  const { t } = useI18n();
  const id = useId();
  const p = t.servicePricing;
  const patch = (next: Partial<ServicePricingInput>) => value && onChange({ ...value, ...next });
  return (
    <fieldset className="cn-platform-cost">
      <legend className="ui-sr">{p.title}</legend>
      <Checkbox checked={value !== null} note={note} onChange={(event) => onChange(event.target.checked ? (defaultValue ?? emptyServicePricing(service)) : null)}>
        {label ?? p.override}
      </Checkbox>
      {value && (
        <>
          {service === 'transcription' && (
            <Field id={`${id}-unit`} label={p.unit}>
              <select id={`${id}-unit`} className="ui-input" value={value.unit} onChange={(event) => patch({ unit: event.target.value as ServicePricingInput['unit'], price: '', outputPrice: undefined, audioPrice: undefined })}>
                <option value="seconds">{p.units.seconds}</option>
                <option value="million_tokens">{p.units.million_tokens}</option>
              </select>
            </Field>
          )}
          <Field id={`${id}-price`} label={priceLabel ?? fill(p.price, { unit: p.units[value.unit] })}>
            <Input id={`${id}-price`} type="number" inputMode="decimal" required min="0" max="99999999.999999999999" step={value.unit === 'million_tokens' ? '0.000001' : '0.000000000001'} value={value.price} onChange={(event) => patch({ price: event.target.value })} />
          </Field>
          {service === 'transcription' && value.unit === 'million_tokens' && (
            <>
              <Field id={`${id}-output`} label={p.outputPrice}>
                <Input id={`${id}-output`} type="number" min="0" step="0.000001" value={value.outputPrice ?? ''} onChange={(event) => patch({ outputPrice: event.target.value || undefined })} />
              </Field>
              <Field id={`${id}-audio`} label={p.audioPrice}>
                <Input id={`${id}-audio`} type="number" min="0" step="0.000001" value={value.audioPrice ?? ''} onChange={(event) => patch({ audioPrice: event.target.value || undefined })} />
              </Field>
            </>
          )}
          <MoreRules id={id} value={value} patch={patch} />
        </>
      )}
    </fieldset>
  );
}

/**
 * An optional cost as one field (the mockup's 单独成本（选填）): empty means
 * none of its own (null); a price starts from `defaultValue`'s rules, which
 * fold away under it.
 */
export function OptionalCostField({ service, value, onChange, defaultValue, label, note }: {
  service: 'embedding' | 'transcription' | 'firecrawl'; value: ServicePricingInput | null;
  onChange: (value: ServicePricingInput | null) => void; defaultValue?: ServicePricingInput | null; label: string; note?: string;
}) {
  const { t } = useI18n();
  const id = useId();
  const unit = value?.unit ?? defaultValue?.unit ?? emptyServicePricing(service).unit;
  const patch = (next: Partial<ServicePricingInput>) => value && onChange({ ...value, ...next });
  return (
    <>
      <Field id={`${id}-price`} label={label} note={`USD / ${t.servicePricing.units[unit]}`} hint={note}>
        <Input
          id={`${id}-price`}
          inputMode="decimal"
          autoComplete="off"
          pattern="[0-9]*[.]?[0-9]*"
          aria-describedby={note ? fieldNote(`${id}-price`) : undefined}
          value={value?.price ?? ''}
          onChange={(event) => {
            const price = event.target.value;
            if (!price) return onChange(null);
            onChange({ ...(value ?? defaultValue ?? emptyServicePricing(service)), price });
          }}
        />
      </Field>
      {value && <MoreRules id={id} value={value} patch={patch} />}
    </>
  );
}
