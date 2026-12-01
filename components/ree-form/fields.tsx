'use client';

import { useState, type ReactNode } from 'react';
import { Icon } from '@/components/ui/icons';
import { Button, Checkbox, Field, fieldNote, Input, Note, ReeMarkAvatar, Select, Textarea } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import { isEnterKey } from '@/lib/client/ime';
import { QUERY_FEE, REE_CATEGORIES, REE_COLORS, REE_LIMITS, type ReeCategory, type ReeColor } from '@/lib/constants';
import { CATEGORY_TAGS, charLength, normalizedTag } from '@/lib/domain/ree';
import type { ProductSheet, ShareStyle } from '@/lib/domain/share-style';
import './ree-form.css';

/** What 新建 and 设置 edit. */
export interface ReeFormState {
  name: string;
  description: string;
  avatarBlob: string | null;
  color: ReeColor;
  category: ReeCategory | '';
  tags: string[];
  systemPrompt: string;
  /** One question per line. */
  sampleQuestions: string;
  isPublic: boolean;
  /** NaN while the field is empty. */
  queryFee: number;
  /** The rest are only in 设置. Past public Q&A on the Ree's page. */
  publicQaEnabled?: boolean;
  /** Answer public posts; null follows the default (free Rees answer, paid ones do not). */
  answersPosts?: boolean | null;
  visitorAskSettings?: { enabled: boolean; perVisitor: number; perDay: number | null };
  shareStyle?: ShareStyle;
  productSheet?: ProductSheet;
}

export type ReeFormChange = (patch: Partial<ReeFormState>) => void;
type Props = { value: ReeFormState; onChange: ReeFormChange };

/** "12 / 40" beside a label, counted as the server counts. */
export function Counter({ text, max }: { text: string; max: number }) {
  const { t, locale } = useI18n();
  return <>{fill(t.reeSetup.fields.counter, { count: formatNumber(charLength(text), locale), max: formatNumber(max, locale) })}</>;
}

export function NameFields(props: Props) {
  return (
    <>
      <NameField {...props} />
      <DescriptionField {...props} />
    </>
  );
}

export function NameField({ value, onChange }: Props) {
  const { t } = useI18n();
  const f = t.reeSetup.fields;
  return (
    <Field id="ree-name" label={f.name} note={<Counter text={value.name} max={REE_LIMITS.name} />}>
      <Input id="ree-name" name="name" required autoComplete="off" maxLength={REE_LIMITS.name} value={value.name} placeholder={f.namePlaceholder} onChange={(event) => onChange({ name: event.target.value })} />
    </Field>
  );
}

export function DescriptionField({ value, onChange }: Props) {
  const { t } = useI18n();
  const f = t.reeSetup.fields;
  return (
    <Field id="ree-description" label={f.description} note={<Counter text={value.description} max={REE_LIMITS.description} />}>
      <Textarea id="ree-description" name="description" rows={3} maxLength={REE_LIMITS.description} value={value.description} placeholder={f.descriptionPlaceholder} onChange={(event) => onChange({ description: event.target.value })} />
    </Field>
  );
}

/** The colour a Ree without a picture is drawn in. Each choice shows the avatar it gives. */
export function ColorField({ value, onChange, id }: Props & { id: string }) {
  const { t } = useI18n();
  return (
    <fieldset className="rform-colors">
      <legend className="ui-field-label">{t.reeSetup.fields.color}</legend>
      {REE_COLORS.map((color) => (
        <label key={color} title={t.common.colors[color]}>
          <input type="radio" name="color" value={color} aria-label={t.common.colors[color]} checked={value.color === color} onChange={() => onChange({ color })} />
          <ReeMarkAvatar ree={{ id, name: value.name, color }} size={34} />
        </label>
      ))}
    </fieldset>
  );
}

export function CategoryFields(props: Props) {
  return (
    <>
      <CategoryField {...props} />
      <TagsField {...props} />
    </>
  );
}

export function CategoryField({ value, onChange }: Props) {
  const { t } = useI18n();
  const f = t.reeSetup.fields;
  return (
    <div className="ui-field">
      <span className="ui-field-label" id="ree-category-label">
        {f.category}
      </span>
      <Select
        className="rform-select"
        name="category"
        required
        aria-labelledby="ree-category-label"
        aria-describedby="ree-category-hint"
        value={value.category}
        onChange={(event) => onChange({ category: event.target.value as ReeCategory })}
      >
        <option value="" disabled>
          {f.categoryPlaceholder}
        </option>
        {REE_CATEGORIES.map((id) => (
          <option key={id} value={id}>
            {t.common.categories[id]}
          </option>
        ))}
      </Select>
      <p id="ree-category-hint" className="ui-field-hint">
        {f.categoryHint}
      </p>
    </div>
  );
}

/** Up to three tags: suggested ones for the category, or the owner's own. */
export function TagsField({ value, onChange }: Props) {
  const { t, locale } = useI18n();
  const f = t.reeSetup.fields;
  const { category, tags } = value;
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  /* An empty list of suggestions is explained only once the category or the search has changed. */
  const [touched, setTouched] = useState(false);
  const [seen, setSeen] = useState(category);
  if (seen !== category) {
    setSeen(category);
    setTouched(true);
    setError('');
  }
  const full = tags.length >= REE_LIMITS.tags;
  const has = (tag: string) => tags.some((existing) => existing.toLocaleLowerCase() === tag.toLocaleLowerCase());

  function add(raw: string) {
    const tag = normalizedTag(raw);
    if (!tag) return;
    if (charLength(tag) > REE_LIMITS.tag) return setError(f.tagTooLong);
    if (has(tag)) return setError(f.tagDuplicate);
    if (full) return setError(f.tagFull);
    setError('');
    setInput('');
    onChange({ tags: [...tags, tag] });
  }

  const query = normalizedTag(input).toLocaleLowerCase();
  const pool = query ? REE_CATEGORIES.flatMap((id) => CATEGORY_TAGS[id][locale]) : category ? CATEGORY_TAGS[category][locale] : [];
  const suggestions = [...new Set(pool)].filter((tag) => (!query || tag.toLocaleLowerCase().includes(query)) && !has(tag)).slice(0, 8);

  return (
    <Field id="ree-tags" label={f.tags} note={fill(f.counter, { count: tags.length, max: REE_LIMITS.tags })} hint={f.tagsHint} error={error || undefined}>
      {tags.length > 0 && (
        <ul className="rform-tags">
          {tags.map((tag) => (
            <li key={tag}>
              <button
                type="button"
                className="ui-chip"
                aria-label={fill(f.tagRemove, { tag })}
                onClick={() => {
                  setError('');
                  onChange({ tags: tags.filter((existing) => existing !== tag) });
                }}
              >
                <span>{tag}</span>
                <Icon name="close" className="" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="rform-row">
        <Input
          id="ree-tags"
          type="search"
          autoComplete="off"
          placeholder={f.tagInput}
          maxLength={100}
          value={input}
          aria-describedby={fieldNote('ree-tags')}
          aria-invalid={Boolean(error)}
          onChange={(event) => {
            setTouched(true);
            setInput(event.target.value);
          }}
          onKeyDown={(event) => {
            /* Enter adds the tag and never saves the form; the Enter that ends an input method's word does neither. */
            if (event.key !== 'Enter') return;
            event.preventDefault();
            if (isEnterKey(event)) add(input);
          }}
        />
        <Button disabled={!query || full} onClick={() => add(input)}>
          {f.tagAdd}
        </Button>
      </div>
      <div className="rform-tags">
        {suggestions.map((tag) => (
          <button key={tag} type="button" className="ui-chip" disabled={full} onClick={() => add(tag)}>
            <Icon name="plus" className="" />
            <span>{tag}</span>
          </button>
        ))}
        {!suggestions.length && touched && <p className="ui-small">{query ? f.tagNoMatch : f.tagNoCategory}</p>}
      </div>
    </Field>
  );
}

/** How it answers, and the questions its page suggests. */
export function AnswerFields({ children, ...props }: Props & { children?: ReactNode }) {
  return (
    <>
      <PromptField {...props} />
      <SamplesField {...props} />
      {children}
    </>
  );
}

export function PromptField({ value, onChange }: Props) {
  const { t } = useI18n();
  const f = t.reeSetup.fields;
  return (
    <Field id="ree-prompt" label={f.prompt} note={<Counter text={value.systemPrompt} max={REE_LIMITS.systemPrompt} />} hint={f.promptHint}>
      <Textarea id="ree-prompt" name="prompt" rows={5} maxLength={REE_LIMITS.systemPrompt} value={value.systemPrompt} placeholder={f.promptPlaceholder} aria-describedby={fieldNote('ree-prompt')} onChange={(event) => onChange({ systemPrompt: event.target.value })} />
    </Field>
  );
}

export function SamplesField({ value, onChange, hint, optional = false }: Props & { hint?: ReactNode; optional?: boolean }) {
  const { t } = useI18n();
  const f = t.reeSetup.fields;
  return (
    <Field id="ree-samples" label={f.samples} note={optional ? t.reeCreate.optional : undefined} hint={hint ?? f.samplesHint}>
      <Textarea id="ree-samples" name="samples" rows={4} value={value.sampleQuestions} placeholder={f.samplesPlaceholder} aria-describedby={fieldNote('ree-samples')} onChange={(event) => onChange({ sampleQuestions: event.target.value })} />
    </Field>
  );
}

/** Who can see it. One taken down cannot be made public by its owner. */
export function VisibilityField({ value, onChange, moderated = false }: Props & { moderated?: boolean }) {
  const { t } = useI18n();
  const f = t.reeSetup.fields;
  return (
    <>
      <div className="rform-choices" role="radiogroup" aria-label={t.rees.filters.label}>
        {([false, true] as const).map((isPublic) => (
          <label key={String(isPublic)} className="rform-choice">
            <input type="radio" name="visibility" value={isPublic ? 'public' : 'private'} checked={value.isPublic === isPublic} disabled={moderated && isPublic} onChange={() => onChange({ isPublic })} />
            <span>
              <b>
                <Icon name={isPublic ? 'globe' : 'lock'} className="" />
                {isPublic ? f.public : f.private}
              </b>
              <small>{isPublic ? f.publicHint : f.privateHint}</small>
            </span>
          </label>
        ))}
      </div>
      {moderated && (
        <Note tone="err" icon="shield">
          {t.reeSetup.settings.moderatedHint}
        </Note>
      )}
    </>
  );
}

export function FeeField({ value, onChange }: Props) {
  const { t } = useI18n();
  const f = t.reeSetup.fields;
  return (
    <Field id="ree-fee" label={f.fee} hint={f.feeHint}>
      <Input
        id="ree-fee"
        name="fee"
        type="number"
        inputMode="numeric"
        className="rform-number"
        min={QUERY_FEE.min}
        max={QUERY_FEE.max}
        step={1}
        required
        value={Number.isFinite(value.queryFee) ? value.queryFee : ''}
        aria-describedby={fieldNote('ree-fee')}
        onChange={(event) => onChange({ queryFee: event.target.value === '' ? Number.NaN : Number(event.target.value) })}
      />
    </Field>
  );
}

/** 设置 only: past public Q&A, and whether it answers public posts. */
export function PostFields({ value, onChange }: Props) {
  const { t } = useI18n();
  const f = t.reeSetup.fields;
  return (
    <>
      {value.publicQaEnabled !== undefined && (
        <Checkbox name="publicQa" checked={value.publicQaEnabled} note={f.publicQaHint} onChange={(event) => onChange({ publicQaEnabled: event.target.checked })}>
          {f.publicQa}
        </Checkbox>
      )}
      {value.answersPosts !== undefined && (
        /* Never chosen, it follows the fee: a free Ree answers, a paid one does not. */
        <Checkbox name="answersPosts" checked={value.answersPosts ?? value.queryFee === 0} note={f.answersPostsHint} onChange={(event) => onChange({ answersPosts: event.target.checked })}>
          {f.answersPosts}
        </Checkbox>
      )}
    </>
  );
}
