'use client';

import type { ReactNode } from 'react';
import type { ReeFormChange } from '@/components/ree-form/fields';
import { Icon } from '@/components/ui/icons';
import { Button, Checkbox, Field, fieldNote, IconButton, Input, Textarea } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { QUERY_BASE_FEE } from '@/lib/constants';
import { PRODUCT_SHEET_LIMITS, SHARE_STYLES, type ProductSheet, type ShareStyle } from '@/lib/domain/share-style';
import { VISITOR_ASK_PER_DAY, VISITOR_ASK_PER_VISITOR } from '@/lib/domain/visitor-ask';
import './ree-form.css';

/** How the share page is laid out, and the product style's sheet, which is shown there as typed. */
export function ShareStyleFields({ style, sheet, onChange, shareHref }: {
  style: ShareStyle;
  sheet: ProductSheet;
  onChange: ReeFormChange;
  /** The share page, while it can be opened. */
  shareHref: string | null;
}) {
  const { t } = useI18n();
  const v = t.reeSetup.shareStyle;
  const p = v.product;
  const L = PRODUCT_SHEET_LIMITS;
  const set = (patch: Partial<ProductSheet>) => onChange({ productSheet: { ...sheet, ...patch } });
  const at = <T,>(rows: T[], index: number, patch: Partial<T>) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row));
  const remove = (index: number, onClick: () => void) => <IconButton flat icon="trash" label={`${p.remove} ${index + 1}`} onClick={onClick} />;

  const rows = (title: string, hint: string, items: ReactNode[], add: ReactNode) => (
    <fieldset className="rform-rows">
      <legend className="ui-field-label">{title}</legend>
      <p className="ui-field-hint">{hint}</p>
      {items.length > 0 && <ol>{items}</ol>}
      {add}
    </fieldset>
  );

  return (
    <>
      <p className="ui-small">{v.lede}</p>
      <div className="rform-choices" role="radiogroup" aria-label={v.title}>
        {SHARE_STYLES.map((option) => (
          <label key={option} className="rform-choice">
            <input type="radio" name="shareStyle" value={option} checked={style === option} onChange={() => onChange({ shareStyle: option })} />
            <span>
              <b>
                <Icon name={option === 'product' ? 'image' : 'chat'} className="" />
                {v.styles[option].name}
              </b>
              <small>{v.styles[option].body}</small>
            </span>
          </label>
        ))}
      </div>
      {shareHref && (
        <a href={shareHref} target="_blank" rel="noopener noreferrer" className="ui-link">
          <Icon name="external" className="" />
          {v.open}
        </a>
      )}
      {style === 'product' && (
        <div className="rform-product">
          <h3 className="ui-h3">{p.heading}</h3>
          <p className="ui-small">{p.hint}</p>
          <div className="rform-two">
            <Field id="ree-product-name" label={p.name} hint={p.nameHint}>
              <Input id="ree-product-name" name="productName" maxLength={L.product} value={sheet.product} aria-describedby={fieldNote('ree-product-name')} onChange={(event) => set({ product: event.target.value })} />
            </Field>
            <Field id="ree-product-line" label={p.line}>
              <Input id="ree-product-line" name="productLine" maxLength={L.line} placeholder={p.linePlaceholder} value={sheet.line} onChange={(event) => set({ line: event.target.value })} />
            </Field>
            <Field id="ree-product-maker" label={p.maker}>
              <Input id="ree-product-maker" name="productMaker" maxLength={L.maker} value={sheet.maker} onChange={(event) => set({ maker: event.target.value })} />
            </Field>
            <Field id="ree-product-link" label={p.link} hint={p.linkHint}>
              <Input id="ree-product-link" name="productLink" type="url" inputMode="url" maxLength={L.link} placeholder="https://" value={sheet.link} aria-describedby={fieldNote('ree-product-link')} onChange={(event) => set({ link: event.target.value })} />
            </Field>
          </div>
          {rows(
            p.features,
            p.featuresHint,
            sheet.features.map((feature, index) => (
              <li key={index}>
                <div>
                  <Input aria-label={fill(p.featureTitle, { n: index + 1 })} placeholder={fill(p.featureTitle, { n: index + 1 })} maxLength={L.featureTitle} value={feature.title} onChange={(event) => set({ features: at(sheet.features, index, { title: event.target.value }) })} />
                  <Textarea aria-label={fill(p.featureBody, { n: index + 1 })} placeholder={fill(p.featureBody, { n: index + 1 })} maxLength={L.featureBody} rows={2} value={feature.body} onChange={(event) => set({ features: at(sheet.features, index, { body: event.target.value }) })} />
                </div>
                {remove(index, () => set({ features: sheet.features.filter((_, i) => i !== index) }))}
              </li>
            )),
            sheet.features.length < L.features && (
              <Button small icon="plus" onClick={() => set({ features: [...sheet.features, { title: '', body: '' }] })}>
                {p.addFeature}
              </Button>
            ),
          )}
          {rows(
            p.specs,
            p.specsHint,
            sheet.specs.map((spec, index) => (
              <li key={index}>
                <div className="rform-two">
                  <Input aria-label={fill(p.specLabel, { n: index + 1 })} placeholder={fill(p.specLabel, { n: index + 1 })} maxLength={L.specLabel} value={spec.label} onChange={(event) => set({ specs: at(sheet.specs, index, { label: event.target.value }) })} />
                  <Input aria-label={fill(p.specValue, { n: index + 1 })} placeholder={fill(p.specValue, { n: index + 1 })} maxLength={L.specValue} value={spec.value} onChange={(event) => set({ specs: at(sheet.specs, index, { value: event.target.value }) })} />
                </div>
                {remove(index, () => set({ specs: sheet.specs.filter((_, i) => i !== index) }))}
              </li>
            )),
            sheet.specs.length < L.specs && (
              <Button small icon="plus" onClick={() => set({ specs: [...sheet.specs, { label: '', value: '' }] })}>
                {p.addSpec}
              </Button>
            ),
          )}
        </div>
      )}
    </>
  );
}

/** 分享页免登录提问: on or off, how many questions, and what they can cost a day. A number that is not one yet is NaN; an empty daily total is null. */
export function VisitorAskFields({ value, onChange, today }: {
  value: { enabled: boolean; perVisitor: number; perDay: number | null };
  onChange: (next: { enabled: boolean; perVisitor: number; perDay: number | null }) => void;
  today: number;
}) {
  const { t, locale } = useI18n();
  const v = t.reeSetup.visitorAsks;
  const n = (number: number) => formatNumber(number, locale);
  const fee = n(QUERY_BASE_FEE);
  const read = (raw: string) => (raw.trim() === '' ? Number.NaN : Number(raw));
  const perDay = value.perDay !== null && Number.isFinite(value.perDay) ? value.perDay : null;
  return (
    <>
      <Checkbox name="visitorAsks" checked={value.enabled} note={fill(v.hint, { fee })} onChange={(event) => onChange({ ...value, enabled: event.target.checked })}>
        {v.enable}
      </Checkbox>
      {value.enabled && (
        <>
          <div className="rform-two">
            <Field id="ree-visitor-each" label={v.perVisitor} hint={v.perVisitorHint}>
              <Input id="ree-visitor-each" name="visitorAsksPerVisitor" type="number" inputMode="numeric" className="rform-number" min={VISITOR_ASK_PER_VISITOR.min} max={VISITOR_ASK_PER_VISITOR.max} step={1} required value={Number.isFinite(value.perVisitor) ? value.perVisitor : ''} aria-describedby={fieldNote('ree-visitor-each')} onChange={(event) => onChange({ ...value, perVisitor: read(event.target.value) })} />
            </Field>
            <Field id="ree-visitor-day" label={v.perDay} hint={fill(v.perDayHint, { fee })}>
              <Input id="ree-visitor-day" name="visitorAsksPerDay" type="number" inputMode="numeric" className="rform-number" min={VISITOR_ASK_PER_DAY.min} max={VISITOR_ASK_PER_DAY.max} step={1} value={perDay ?? ''} aria-describedby={fieldNote('ree-visitor-day')} onChange={(event) => onChange({ ...value, perDay: event.target.value.trim() === '' ? null : read(event.target.value) })} />
            </Field>
          </div>
          <p className="ui-small">{[fill(v.today, { n: n(today) }), perDay !== null && fill(v.cost, { n: n(perDay * QUERY_BASE_FEE) })].filter(Boolean).join(' · ')}</p>
        </>
      )}
    </>
  );
}
