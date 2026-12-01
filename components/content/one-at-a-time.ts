import { useRef, useState } from 'react';

/**
 * Runs one action at a time: another press while it runs does nothing. It
 * is decided at the press itself, not once the button has been drawn again
 * as disabled, which a quick second press comes before.
 */
export function oneAtATime(onBusy: (busy: boolean) => void = () => {}) {
  let running = false;
  return async function run(action: () => Promise<unknown>): Promise<boolean> {
    if (running) return false;
    running = true;
    onBusy(true);
    try {
      await action();
    } finally {
      running = false;
      onBusy(false);
    }
    return true;
  };
}

/** `oneAtATime` for a component: `busy` is for how it looks. */
export function useOneAtATime() {
  const [busy, setBusy] = useState(false);
  const run = useRef<ReturnType<typeof oneAtATime>>(null);
  run.current ??= oneAtATime(setBusy);
  return { busy, run: run.current };
}
