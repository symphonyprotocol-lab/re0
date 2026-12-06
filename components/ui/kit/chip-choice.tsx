'use client';

import type { KeyboardEvent } from 'react';
import './chip-choice.css';

/**
 * One choice out of many, as pill chips that wrap (mock-up `.cats.wrap` /
 * `.catc`, 新建 Ree's 分类). The chosen chip is coral. Arrow keys, Home and
 * End move the choice, as in a radio group; only the chosen chip (or the
 * first, before one is chosen) is a Tab stop.
 */
export function ChipChoice<K extends string>({ label, labelledBy, items, value, onChange, disabled = false }: {
  /** Its name, unless `labelledBy` points at a visible label. */
  label?: string;
  labelledBy?: string;
  items: readonly { key: K; label: string }[];
  value: K | '';
  onChange: (key: K) => void;
  disabled?: boolean;
}) {
  const stop = items.some((item) => item.key === value) ? value : items[0]?.key;
  function move(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (disabled || !items.length || (!step && event.key !== 'Home' && event.key !== 'End')) return;
    event.preventDefault();
    const at = items.findIndex((item) => item.key === value);
    const next = items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (Math.max(at, 0) + step + items.length) % items.length]!;
    event.currentTarget.querySelector<HTMLElement>(`[data-key="${next.key}"]`)?.focus();
    onChange(next.key);
  }
  return (
    <div className="ui-chipchoice" role="radiogroup" aria-label={labelledBy ? undefined : label} aria-labelledby={labelledBy} onKeyDown={move}>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="radio"
          data-key={item.key}
          className="ui-chip"
          aria-checked={item.key === value}
          tabIndex={item.key === stop ? 0 : -1}
          disabled={disabled}
          onClick={() => onChange(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
