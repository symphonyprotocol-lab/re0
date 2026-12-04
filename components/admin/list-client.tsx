'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import { CI, type ConsoleIconName } from '@/components/admin/console-icon';
import { Modal } from '@/components/admin/console-modal';
import { Button, Field, Textarea, fieldNote } from '@/components/ui/kit/parts';
import { FilterBar, FilterSelect, PillSelect, SearchField, TextAction, textActionClass } from '@/components/ui/kit/records';

/** The URL with `changes` applied: a default value drops its key, and any filter change goes back to page 1. */
function useNavigate(defaults: Record<string, string>) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (changes: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value === '' || value === defaults[key]) next.delete(key);
      else next.set(key, value);
    }
    if (Object.keys(changes).some((key) => key !== 'page')) next.delete('page');
    const query = next.toString();
    router.push(query ? `${pathname}?${query}` : pathname);
  };
}

export interface FilterSelect {
  name: string;
  label: string;
  /** The select's accessible name when it differs from the visible label. */
  aria?: string;
  value: string;
  options: [string, string][];
}

/**
 * A list's filters (the mockup's cl-f): the search box applies on submit
 * (Enter), every select as soon as it changes, then 重置 and 导出结果. The
 * state lives in the URL, so reload and back / forward restore it. A select
 * named `size` is not drawn here: 每页 sits under the list (`LinkPager`).
 */
export function ListFilters({
  q,
  placeholder,
  selects,
  defaults,
  resetHref,
  queryName = 'q',
  formId = 'admin-record-filter',
  searchLabel,
  exportHref,
  children,
}: {
  q: string;
  placeholder: string;
  selects: FilterSelect[];
  defaults: Record<string, string>;
  resetHref: string;
  /** Kept for callers; 重置 is always shown, as in the mockup. */
  filtered?: boolean;
  queryName?: string;
  variant?: 'records' | 'users';
  formId?: string;
  className?: string;
  sizeClassName?: string;
  resetClassName?: string;
  /** The search box's accessible name, when it differs from the list's default. */
  searchLabel?: string;
  /** The CSV of every match. */
  exportHref?: string;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const l = t.console.list;
  const navigate = useNavigate(defaults);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    navigate({ [queryName]: String(new FormData(event.currentTarget).get(queryName) ?? '').trim() });
  };
  return (
    <FilterBar as="form" id={formId} role="search" onSubmit={onSubmit}>
      <SearchField key={q} name={queryName} defaultValue={q} maxLength={400} aria-label={searchLabel ?? placeholder ?? l.searchLabel} placeholder={placeholder} enterKeyHint="search" />
      {selects
        .filter((item) => item.name !== 'size')
        .map((item) => (
          <FilterSelect key={item.name} label={item.label} name={item.name} value={item.value} aria-label={item.aria ?? item.label} onChange={(event) => navigate({ [item.name]: event.target.value })}>
            {item.options.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </FilterSelect>
        ))}
      {children}
      {/* Always there, as in the mockup; with nothing to clear it is the same list. */}
      <Link className={textActionClass()} href={resetHref}>
        {l.reset}
      </Link>
      {exportHref && <ExportButton href={exportHref} />}
    </FilterBar>
  );
}

/** 每页 under a list: changing it goes back to the first page. */
export function PerPage({ value, sizes, name = 'size' }: { value: number; sizes: number[]; name?: string }) {
  const { t } = useI18n();
  const navigate = useNavigate({ [name]: String(sizes[0] ?? 20) });
  return (
    <PillSelect label={t.console.list.perPage} name={name} value={String(value)} aria-label={t.console.list.perPage} onChange={(event) => navigate({ [name]: event.target.value })}>
      {sizes.map((size) => (
        <option key={size} value={size}>
          {size}
        </option>
      ))}
    </PillSelect>
  );
}

/** "跳至 [n]": an out-of-range number is pulled back by the list itself. */
export function PageJump({ page, pages, name = 'page', formId = 'admin-record-jump' }: { page: number; pages: number; name?: string; formId?: string }) {
  const { t } = useI18n();
  const l = t.console.list;
  const navigate = useNavigate({});
  const inputId = `${formId}-${name}`;
  if (pages <= 1) return null;
  return (
    <form
      id={formId}
      className="cn-jump"
      onSubmit={(event) => {
        event.preventDefault();
        const value = Number(new FormData(event.currentTarget).get('page'));
        if (Number.isInteger(value) && value >= 1) navigate({ [name]: String(Math.min(value, pages)) });
      }}
    >
      <label htmlFor={inputId}>{l.goTo}</label>
      <input id={inputId} key={page} className="ui-input" name="page" type="number" min={1} max={pages} defaultValue={page} aria-label={l.pageNumber} required />
      <TextAction type="submit">{l.go}</TextAction>
    </form>
  );
}

/** 导出结果: downloads the CSV of every row that matches the filters. */
export function ExportButton({ href }: { href: string }) {
  const { t } = useI18n();
  return (
    <TextAction title={t.console.list.exportHint} onClick={() => window.location.assign(href)}>
      <CI name="upload" />
      {t.console.list.export}
    </TextAction>
  );
}

/**
 * A button that opens a dialog asking for a reason (and whatever extra
 * fields the action takes), posts it, and refreshes the page. Error codes
 * from the endpoint are shown through `errors`, falling back to the
 * console's shared messages.
 */
export function ReasonAction({
  endpoint,
  method = 'POST',
  label,
  title,
  subtitle,
  body,
  confirmLabel,
  reason = { min: 3, max: 300, required: true },
  payload = {},
  errors = {},
  danger = false,
  look = 'secondary',
  icon,
  dialogIcon,
  triggerDanger = danger,
  onDone,
  children,
}: {
  endpoint: string;
  method?: 'POST' | 'PUT';
  label: ReactNode;
  title: string;
  subtitle?: string;
  body?: ReactNode;
  confirmLabel: string;
  reason?: { min: number; max: number; required: boolean; label?: string };
  payload?: Record<string, unknown>;
  errors?: Record<string, string>;
  danger?: boolean;
  /** How the button that opens it looks: a small button, or a text action in a row. */
  look?: 'secondary' | 'danger' | 'primary' | 'text';
  icon?: ConsoleIconName;
  /** The dialog's own glyph, when it differs from the button's (设为官方: a check). */
  dialogIcon?: ConsoleIconName;
  /** A red text action; by default as `danger`. The mockup keeps some undoable steps quiet in the row. */
  triggerDanger?: boolean;
  onDone?: (data: unknown) => void;
  /** Extra form fields, read with FormData and sent along. */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const c = t.console;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const formId = `reason-${endpoint.replace(/\W+/g, '-')}`;
  return (
    <>
      {look === 'text' ? (
        <TextAction danger={triggerDanger} onClick={() => (setError(''), setOpen(true))}>
          {icon && <CI name={icon} />}
          {label}
        </TextAction>
      ) : (
        <Button look={look} small onClick={() => (setError(''), setOpen(true))}>
          {icon && <CI name={icon} />}
          {label}
        </Button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        subtitle={subtitle}
        icon={dialogIcon ?? icon ?? (danger ? 'alert' : undefined)}
        danger={danger}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t.common.actions.cancel}</Button>
            <Button type="submit" form={formId} look={danger ? 'danger' : 'primary'} className={danger ? 'is-solid' : undefined} busy={busy}>
              {confirmLabel}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          className="cn-dialog-form"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const text = String(form.get('reason') ?? '').trim();
            const length = Array.from(text).length;
            if ((reason.required || text) && (length < reason.min || length > reason.max)) {
              setError(fill(c.reason.invalid, { min: reason.min, max: reason.max }));
              return;
            }
            const extra: Record<string, unknown> = {};
            for (const [key, value] of form.entries()) if (key !== 'reason') extra[key] = value;
            setBusy(true);
            setError('');
            const result = await api<{ error?: string }>(endpoint, { method, json: { ...payload, ...extra, reason: text } });
            setBusy(false);
            if (!result.ok) {
              const code = result.data.error ?? '';
              setError(errors[code] ?? (c.errors as Record<string, string>)[code] ?? c.errors.generic);
              return;
            }
            setOpen(false);
            onDone?.(result.data);
            router.refresh();
          }}
        >
          {body && <p>{body}</p>}
          {children}
          <Field id={`${formId}-reason`} label={reason.label ?? c.reason.required} hint={fill(c.reason.hint, { min: reason.min, max: reason.max })} error={error || undefined}>
            <Textarea id={`${formId}-reason`} name="reason" rows={3} minLength={reason.required ? reason.min : undefined} maxLength={reason.max} required={reason.required} aria-invalid={error ? true : undefined} aria-describedby={fieldNote(`${formId}-reason`)} />
          </Field>
        </form>
      </Modal>
    </>
  );
}
