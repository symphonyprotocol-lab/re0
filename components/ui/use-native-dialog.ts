'use client';

import { useEffect, useRef, type MouseEvent, type RefObject, type SyntheticEvent } from 'react';

/**
 * What every dialog on the native `<dialog>` shares (the old `Modal`, the new
 * `Dialog`): the browser moves focus in, keeps it there and gives it back;
 * Escape and a click on the backdrop close it, unless `dismissible` is false
 * (content shown once: its own buttons still close it).
 */
export function useNativeDialog(open: boolean, onClose: () => void, dismissible = true): {
  ref: RefObject<HTMLDialogElement | null>;
  onClose: () => void;
  onCancel: (event: SyntheticEvent) => void;
  onClick: (event: MouseEvent) => void;
} {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return {
    ref,
    onClose,
    onCancel: (event) => {
      event.preventDefault();
      if (dismissible) onClose();
    },
    onClick: (event) => {
      if (dismissible && event.target === ref.current) onClose();
    },
  };
}
