'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

const ITEMS = '[role^="menuitem"]:not(:disabled)';

/**
 * A button and the menu under it. The items are yours: a link or a button,
 * each with `role="menuitem"` (or `menuitemradio`) and
 * `className="ui-menu-item"`. They stay in the HTML while the menu is
 * closed (hidden), so its links can be crawled. Enter, Space or ArrowDown
 * opens it on the chosen item, or the first; the arrows, Home and End move;
 * Escape closes it and goes back to the button; Tab, a click elsewhere and
 * choosing an item close it.
 */
export function Menu({ label, menuLabel = label, trigger, triggerClassName, busy = false, className = '', children }: {
  /** The button's name. */
  label: string;
  /** The menu's, when it differs (a button that shows its current choice). */
  menuLabel?: string;
  trigger: ReactNode;
  triggerClassName: string;
  /** Its last choice is still being applied: it does not open. */
  busy?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const items = panel.current;
    (items?.querySelector<HTMLElement>('[aria-checked="true"]') ?? items?.querySelector<HTMLElement>(ITEMS))?.focus({ preventScroll: true });
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  function onKeyDown(event: KeyboardEvent) {
    if (!open) {
      if (event.key === 'ArrowDown' && !busy) {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (event.key === 'Tab') return setOpen(false);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(panel.current?.querySelectorAll<HTMLElement>(ITEMS) ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : at < 0 ? 0 : (at + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
    items[next]?.focus();
  }

  return (
    <div
      ref={root}
      className={`ui-menu ${className}`.trim()}
      onKeyDown={onKeyDown}
      /* Focus went somewhere else on the page. With no new place (a click on plain text) the pointer handler decides. */
      onBlur={(event) => event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && setOpen(false)}
    >
      <button
        ref={button}
        type="button"
        className={triggerClassName}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        aria-busy={busy || undefined}
        onClick={() => !busy && setOpen((value) => !value)}
      >
        {trigger}
      </button>
      <div
        ref={panel}
        id={id}
        role="menu"
        aria-label={menuLabel}
        className="ui-menu-panel"
        hidden={!open}
        onClick={(event) => {
          if (!(event.target as Element).closest(ITEMS)) return;
          /* The item that had the focus is about to be hidden: a menu that stays on the page gets it back on its button. */
          button.current?.focus({ preventScroll: true });
          setOpen(false);
        }}
      >
        {children}
      </div>
    </div>
  );
}
