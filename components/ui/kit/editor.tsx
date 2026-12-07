'use client';

import { useState, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { Icon, type IconName } from '@/components/ui/icons';
import './editor.css';

/*
 * The parts of a long form that edits one record (the mockup's 管理后台 ·
 * 悬赏 editor): two columns with a sticky side, fields side by side, tags
 * typed in one by one, a Markdown toolbar over a textarea, and lists of
 * short lines with an add row. Any page can use them; none of them reads
 * data. Their look is editor.css.
 */

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/* ---- Layout ---- */

/**
 * The form on the left, a narrower column on the right that stays in view
 * (the mockup's adm-ed): one column under 1100px. Set `--ui-ed-top` on an
 * ancestor to keep the side under a sticky bar.
 */
export function EditorColumns({ main, side, className }: { main: ReactNode; side: ReactNode; className?: string }) {
  return (
    <div className={cx('ui-ed', className)}>
      <div className="ui-ed-col">{main}</div>
      <aside className="ui-ed-col ui-ed-side">{side}</aside>
    </div>
  );
}

/** Two fields side by side (the mockup's adm-2); one above the other on a phone. */
export function FieldPair({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('ui-pair', className)}>{children}</div>;
}

/* ---- Tags typed in ---- */

/**
 * Short values as removable tags, and a field to type the next one (the
 * mockup's tagin): Enter adds it; each tag's × removes it. An IME's Enter only ends the composition. A `muted` tag is drawn
 * dashed and grey: one still waiting for something (a translation).
 */
export function TagInput({ values, onAdd, onRemove, placeholder, inputLabel, removeLabel, maxLength, disabled = false, full = false, id }: {
  values: readonly { text: string; muted?: boolean }[];
  onAdd: (value: string) => void;
  onRemove: (index: number) => void;
  placeholder: string;
  inputLabel: string;
  removeLabel: (value: string) => string;
  maxLength?: number;
  disabled?: boolean;
  /** No room for another: the field is hidden. */
  full?: boolean;
  id?: string;
}) {
  const [draft, setDraft] = useState('');
  return (
    <div className={cx('ui-tagin', disabled && 'is-off')}>
      {values.map((value, index) => (
        <span key={`${index}-${value.text}`} className={cx('ui-tag', value.muted && 'is-muted')}>
          {value.text}
          <button type="button" aria-label={removeLabel(value.text)} title={removeLabel(value.text)} disabled={disabled} onClick={() => onRemove(index)}>
            <Icon name="close" className="" />
          </button>
        </span>
      ))}
      {!full && (
        <input
          id={id}
          autoComplete="off"
          value={draft}
          maxLength={maxLength}
          placeholder={placeholder}
          aria-label={inputLabel}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              const value = draft.trim();
              if (value) onAdd(value);
              setDraft('');
            }
          }}
          onBlur={() => {
            const value = draft.trim();
            if (value) onAdd(value);
            setDraft('');
          }}
        />
      )}
    </div>
  );
}

/* ---- A Markdown toolbar ---- */

type Format = 'bold' | 'italic' | 'list' | 'link';

/** The textarea's text with the selection wrapped in a Markdown format, and where the selection goes after. */
export function applyFormat(text: string, start: number, end: number, format: Format): { text: string; start: number; end: number } {
  const picked = text.slice(start, end);
  if (format === 'list') {
    const from = text.lastIndexOf('\n', start - 1) + 1;
    const lines = text.slice(from, end).split('\n');
    const listed = lines.map((line) => (line.startsWith('- ') ? line : `- ${line}`)).join('\n');
    return { text: text.slice(0, from) + listed + text.slice(end), start: from, end: from + listed.length };
  }
  const [before, after] = format === 'bold' ? ['**', '**'] : format === 'italic' ? ['*', '*'] : ['[', '](https://)'];
  const inner = picked || (format === 'link' ? 'link' : 'text');
  const next = text.slice(0, start) + before + inner + after + text.slice(end);
  return { text: next, start: start + before.length, end: start + before.length + inner.length };
}

/**
 * Bold, italic, a list and a link over a Markdown textarea (the mockup's
 * edtb), with a note on the right. Each wraps the selection.
 */
export function FormatToolbar({ target, value, onChange, labels, note, disabled = false }: {
  target: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  labels: { toolbar: string; bold: string; italic: string; list: string; link: string };
  note?: ReactNode;
  disabled?: boolean;
}) {
  function format(kind: Format) {
    const area = target.current;
    if (!area) return;
    const next = applyFormat(value, area.selectionStart, area.selectionEnd, kind);
    onChange(next.text);
    requestAnimationFrame(() => {
      area.focus();
      area.setSelectionRange(next.start, next.end);
    });
  }
  const buttons: { kind: Format; label: string; glyph: ReactNode }[] = [
    { kind: 'bold', label: labels.bold, glyph: <b>B</b> },
    { kind: 'italic', label: labels.italic, glyph: <i>I</i> },
    { kind: 'list', label: labels.list, glyph: <Icon name="list" className="" /> },
    { kind: 'link', label: labels.link, glyph: <Icon name="link" className="" /> },
  ];
  return (
    <div className="ui-edtb" role="toolbar" aria-label={labels.toolbar}>
      {buttons.map((button) => (
        <button key={button.kind} type="button" aria-label={button.label} title={button.label} disabled={disabled} onClick={() => format(button.kind)}>
          {button.glyph}
        </button>
      ))}
      <span className="ui-edtb-sp" />
      {note && <span className="ui-fine">{note}</span>}
    </div>
  );
}

/* ---- Lists of short lines ---- */

/** Short lines one under the other, each with a glyph (the mockup's rub; `info` for its para). */
export function LineList({ tone = 'ok', label, children, className }: { tone?: 'ok' | 'info'; label?: string; children: ReactNode; className?: string }) {
  return (
    <ul className={cx('ui-lines', tone === 'info' && 'is-info', className)} aria-label={label}>
      {children}
    </ul>
  );
}

/** One line: its glyph, then what it says (often a LineInput), then a tag or an action. */
export function LineItem({ icon, children, className }: { icon: IconName; children: ReactNode; className?: string }) {
  return (
    <li className={className}>
      <Icon name={icon} className="" />
      {children}
    </li>
  );
}

/** A line's own text field: no border until it has the focus; a long line wraps, Enter adds no break. */
export function LineInput({ className, onKeyDown, ...rest }: ComponentProps<'textarea'>) {
  return (
    <textarea
      rows={1}
      autoComplete="off"
      className={cx('ui-line-input', className)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault();
        onKeyDown?.(event);
      }}
      {...rest}
    />
  );
}

/** The last line, in coral: 加一条. */
export function LineAdd({ children, onClick, disabled = false }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <li className="is-add">
      <button type="button" onClick={onClick} disabled={disabled}>
        <Icon name="plus" className="" />
        {children}
      </button>
    </li>
  );
}

/** A small grey label beside a title (the mockup's kind): 应该能答, 草稿. `negative` for the violet one: 不该答. */
export function KindTag({ negative = false, children, className }: { negative?: boolean; children: ReactNode; className?: string }) {
  return <span className={cx('ui-kind', negative && 'is-neg', className)}>{children}</span>;
}
