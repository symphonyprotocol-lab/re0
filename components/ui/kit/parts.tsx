import type { ComponentProps, CSSProperties, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';
import { Icon, type IconName } from '@/components/ui/icons';
import { AvatarPicture } from '@/components/ui/kit/avatar-picture';
import { imageUrl } from '@/components/ui/ree-avatar';
import { avatarColor, reeInitials } from '@/lib/domain/ree-mark';

/*
 * The parts that need no state, so a server component can render them as
 * they are. The ones that do are beside this file: dialog.tsx, menu.tsx,
 * choices.tsx. Their look is kit.css.
 */

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/* ---- Buttons ---- */

export type ButtonLook = 'primary' | 'secondary' | 'white' | 'dark' | 'danger';

/** The classes of a button, for a link that looks like one: `<Link className={buttonClass('primary')}>`. At most one primary on a screen. */
export function buttonClass(look: ButtonLook = 'secondary', { small = false, className }: { small?: boolean; className?: string } = {}): string {
  return cx('ui-btn', `is-${look}`, small && 'is-sm', className);
}

export function Button({ look = 'secondary', small = false, icon, busy = false, className, disabled, children, type = 'button', ...rest }: ComponentProps<'button'> & {
  look?: ButtonLook;
  small?: boolean;
  icon?: IconName;
  /** Working: a spinner takes the icon's place and the button cannot be pressed again. */
  busy?: boolean;
}) {
  return (
    <button type={type} className={buttonClass(look, { small, className })} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <i className="ui-spinner" aria-hidden="true" /> : icon && <Icon name={icon} className="" />}
      {children}
    </button>
  );
}

/** A button that is only an icon. `label` is its name and its tooltip. */
export function IconButton({ icon, label, flat = false, className, children, type = 'button', ...rest }: ComponentProps<'button'> & { icon: IconName; label: string; flat?: boolean }) {
  return (
    <button type={type} className={cx('ui-icon-btn', flat && 'is-flat', className)} aria-label={label} title={label} {...rest}>
      <Icon name={icon} className="" />
      {children}
    </button>
  );
}

/* ---- Fields ---- */

/**
 * A label, its field, and a hint or an error. `id` is the field's own id;
 * give the field `aria-describedby={fieldNote(id)}` (and `aria-invalid`
 * with an error) so it is read with it.
 */
export function Field({ id, label, note, hint, error, children }: { id: string; label: ReactNode; note?: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode }) {
  return (
    <div className="ui-field">
      <label className="ui-field-label" htmlFor={id}>
        {label}
        {note && <small>{note}</small>}
      </label>
      {children}
      {error ? (
        <p id={fieldNote(id)} className="ui-field-error" role="alert">
          {error}
        </p>
      ) : (
        hint && (
          <p id={fieldNote(id)} className="ui-field-hint">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

export const fieldNote = (id: string) => `${id}-note`;

export function Input({ round = false, className, ...rest }: ComponentProps<'input'> & { round?: boolean }) {
  return <input className={cx('ui-input', round && 'is-round', className)} {...rest} />;
}

export function Textarea({ className, ...rest }: ComponentProps<'textarea'>) {
  return <textarea className={cx('ui-input', className)} {...rest} />;
}

/** A pill with the browser's own list. `label` shows before the value; without it pass `aria-label`. */
export function Select({ label, className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label?: string }) {
  return (
    <label className={cx('ui-select', className)}>
      {label && <span>{label}</span>}
      <select {...rest}>{children}</select>
      <Icon name="chevronDown" className="" />
    </label>
  );
}

export function Checkbox({ children, note, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { note?: ReactNode }) {
  return (
    <label className={cx('ui-check', className)}>
      <input type="checkbox" {...rest} />
      <span>
        {children}
        {note && <small>{note}</small>}
      </span>
    </label>
  );
}

/** On or off, at once. For a choice that is saved later with a form, use a Checkbox. */
export function Switch({ children, className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={cx('ui-switch', className)}>
      <input type="checkbox" role="switch" {...rest} />
      <i aria-hidden="true" />
      <span>{children}</span>
    </label>
  );
}

/* ---- Badges, notes, cards ---- */

export type Tone = 'ok' | 'warn' | 'err' | 'info';

/** `mute`: a quieter grey (已归档); `private`: only its owner can see it (私密 · 仅你可见). */
export function Badge({ tone, icon, children }: { tone?: Tone | 'mute' | 'private'; icon?: IconName; children: ReactNode }) {
  return (
    <span className={cx('ui-badge', tone && `is-${tone}`)}>
      {icon && <Icon name={icon} className="" />}
      {children}
    </span>
  );
}

const NOTE_ICON: Record<Tone, IconName> = { ok: 'check', warn: 'alert', err: 'alert', info: 'info' };

/**
 * The one-line message (`.note` in the mockup): an icon or an avatar, then a
 * sentence. Pass `role="alert"` for an error that has just happened, or
 * `role="status"` for a change that can wait; none for text that was there
 * from the start.
 */
/** `action`: a button or link after the text, inside the note (the mockup's acNote extra). */
export function Note({ tone = 'info', icon, avatar, role, action, children }: { tone?: Tone; icon?: IconName; avatar?: ReactNode; role?: 'alert' | 'status'; action?: ReactNode; children: ReactNode }) {
  return (
    <div className={`ui-note is-${tone}`} role={role}>
      {avatar ?? <Icon name={icon ?? NOTE_ICON[tone]} className="" />}
      <span>{children}</span>
      {action}
    </div>
  );
}

export function Card({ raised = false, className, children }: { raised?: boolean; className?: string; children: ReactNode }) {
  return <div className={cx('ui-card', raised && 'is-raised', className)}>{children}</div>;
}

/* ---- A Ree, its bubbles and its sources ---- */

export interface ReeMark {
  id: string;
  name: string;
  avatar?: string | null;
  /** The owner's colour for it (`ree.color`): pass it wherever it is at hand. */
  color?: string | null;
}

/** `--c`, the Ree's own colour, for what is drawn in it. */
const reeColor = (ree: ReeMark) => ({ '--c': `var(--color-re-${avatarColor(ree)})` }) as CSSProperties;

/** A Ree's picture, else two letters of its name on its colour (`avatarColor`). Beside the name, so hidden from screen readers. Sizes in the spec: 26, 34, 48, 64. */
export function ReeMarkAvatar({ ree, size = 34 }: { ree: ReeMark; size?: number }) {
  const src = imageUrl(ree.avatar);
  return (
    <span className="ui-avatar" style={{ '--avatar': `${size}px`, ...reeColor(ree) } as CSSProperties} aria-hidden="true">
      {src ? <AvatarPicture src={src}>{reeInitials(ree.name)}</AvatarPicture> : reeInitials(ree.name)}
    </span>
  );
}

/** One source of an answer. `title` may be cut; the whole of it is the tooltip. */
export function Citation({ index, title }: { index: number; title: string }) {
  return (
    <span className="ui-cite" title={title}>
      <span>
        [{index}] {title}
      </span>
    </span>
  );
}

/** What someone asked: dark, its tail on the right (on the left with `start`, when it opens a card). */
export function QuestionBubble({ start = false, children }: { start?: boolean; children: ReactNode }) {
  return <div className={cx('ui-bubble-q', start && 'is-start')}>{children}</div>;
}

/** A Ree's short answer: white, its name on top, its sources (`<Citation>`) underneath. A long answer, or one with headings or lists, is an article instead. */
export function AnswerBubble({ ree, sources, size = 34, children }: { ree: ReeMark; sources?: ReactNode; size?: number; children: ReactNode }) {
  return (
    <div className="ui-bubble-a" style={reeColor(ree)}>
      <ReeMarkAvatar ree={ree} size={size} />
      <div>
        <b className="ui-bubble-name">{ree.name}</b>
        {children}
        {sources && <div>{sources}</div>}
      </div>
    </div>
  );
}

/* ---- Loading, empty, failed ---- */

export function Loading({ children }: { children: ReactNode }) {
  return (
    <p className="ui-loading" role="status">
      <i className="ui-spinner" aria-hidden="true" />
      {children}
    </p>
  );
}

/** The shape of a card while it loads. Purely visual: say it is loading once for the whole list (`<Loading>`, `aria-busy`). */
/** A card while it loads. `post`: a post's shape (meta, question, answer); `person`: a round picture and two lines first, as on a Ree's card. */
export function SkeletonCard({ kind }: { kind?: 'post' | 'person' } = {}) {
  if (kind === 'post') {
    return (
      <div className="ui-card ui-skeleton is-post" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
    );
  }
  if (kind === 'person') {
    return (
      <div className="ui-card ui-skeleton is-person" aria-hidden="true">
        <div>
          <b />
          <span>
            <i />
            <i />
          </span>
        </div>
        <i />
        <i />
        <i />
      </div>
    );
  }
  return (
    <div className="ui-card ui-skeleton" aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </div>
  );
}

/** A row of a list while it loads: a round picture and two lines, as a Ree in a list. Purely visual, like `SkeletonCard`. */
export function SkeletonRow() {
  return (
    <div className="ui-skeleton is-person is-row" aria-hidden="true">
      <div>
        <b />
        <span>
          <i />
          <i />
        </span>
      </div>
    </div>
  );
}

/** Nothing here, or it could not be loaded (`error`). Always say what to do next in `actions`: a link, or 重试. */
export function StateCard({ icon = 'search', title, body, error = false, actions }: { icon?: IconName; title: ReactNode; body?: ReactNode; error?: boolean; actions?: ReactNode }) {
  return (
    <section className={cx('ui-card ui-state', error && 'is-error')} role={error ? 'alert' : undefined}>
      <span className="ui-state-icon">
        <Icon name={icon} className="" />
      </span>
      <h2>{title}</h2>
      {body && <p>{body}</p>}
      {actions && <div className="ui-state-actions">{actions}</div>}
    </section>
  );
}
