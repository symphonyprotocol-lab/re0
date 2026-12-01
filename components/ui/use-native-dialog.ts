'use client';

import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type RefObject, type SyntheticEvent } from 'react';
import { isImeKey } from '@/lib/client/ime';

/** Fields whose own Escape does something first: closes their list or picker, or clears a search. */
const OWN_ESCAPE = 'select, input:is([type="search"], [type="date"], [type="time"], [type="datetime-local"], [type="month"], [type="week"], [type="color"])';

interface NativeDialog {
  onClose: (event: SyntheticEvent) => void;
  onCancel: (event: SyntheticEvent) => void;
  onClick: (event: MouseEvent) => void;
  onKeyDown: (event: KeyboardEvent) => void;
}

/**
 * Opens it and, when something in it is marked `data-autofocus`, gives that
 * the focus: the first one that can take it, and not one in a dialog inside
 * this one. Otherwise the browser picks, usually the close button. React's
 * `autoFocus` does not work here: it runs while the dialog is still closed.
 */
export function showDialog(dialog: HTMLDialogElement): void {
  dialog.showModal();
  const marked = Array.from(dialog.querySelectorAll<HTMLElement>('[data-autofocus]'));
  marked.find((element) => element.closest('dialog') === dialog && !element.matches(':disabled') && element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible')?.focus();
}

/**
 * What the dialog does with its own events. One that is not `dismissible`
 * leaves only by its own buttons, which set `open` to false. Cancelling a
 * close request is not enough for that: the browser lets a page cancel
 * only one until the user does something else, so a second Escape in a row
 * would close it. Escape is stopped at the key press instead; a close that
 * comes any other way (Android's back gesture) is undone once it has
 * happened.
 */
export function dialogEvents(current: () => HTMLDialogElement | null, { open, onClose, dismissible }: { open: boolean; onClose: () => void; dismissible: boolean }): NativeDialog {
  return {
    onClose: (event) => {
      const dialog = current();
      if (dismissible || !open) return onClose();
      /* Still wanted. Not another element's close, nor a dialog that has left the page (it cannot be shown) or is open again already. */
      if (dialog && event.target === dialog && dialog.isConnected && !dialog.open) showDialog(dialog);
    },
    onCancel: (event) => {
      event.preventDefault();
      if (dismissible) onClose();
    },
    onClick: (event) => {
      if (dismissible && event.target === current()) onClose();
    },
    onKeyDown: (event) => {
      if (dismissible || event.key !== 'Escape' || event.defaultPrevented || isImeKey(event)) return;
      const target = event.target as Element;
      /* Not a dialog inside this one, nor a field that uses Escape itself. */
      if (target.closest('dialog') === current() && !target.matches(OWN_ESCAPE)) event.preventDefault();
    },
  };
}

/**
 * What every dialog on the native `<dialog>` shares (the old `Modal`, the new
 * `Dialog`): the browser moves focus in, keeps it there and gives it back;
 * Escape and a click on the backdrop close it, unless `dismissible` is false
 * (content shown once: its own buttons still close it). What is marked
 * `data-autofocus` has the first focus.
 */
export function useNativeDialog(open: boolean, onClose: () => void, dismissible = true): NativeDialog & { ref: RefObject<HTMLDialogElement | null> } {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) showDialog(dialog);
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return { ref, ...dialogEvents(() => ref.current, { open, onClose, dismissible }) };
}
