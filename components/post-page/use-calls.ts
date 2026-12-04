'use client';

import { useRef, useState } from 'react';

/**
 * One call at a time for each thing it is about (`key`: an answer, a
 * request, the summary). A press while that one runs does nothing, however
 * soon it comes; what is about something else goes on. `busy` is for how it
 * looks.
 */
export function useCalls() {
  const running = useRef(new Set<string>());
  const [keys, setKeys] = useState<ReadonlySet<string>>(() => new Set());
  async function run(key: string, call: () => Promise<unknown>): Promise<void> {
    if (running.current.has(key)) return;
    running.current.add(key);
    setKeys(new Set(running.current));
    try {
      await call();
    } finally {
      running.current.delete(key);
      setKeys(new Set(running.current));
    }
  }
  return { busy: (key: string) => keys.has(key), run };
}
