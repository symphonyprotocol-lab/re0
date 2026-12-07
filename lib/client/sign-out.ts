'use client';

const listeners = new Set<() => void>();
let listening = false;

/**
 * Runs `forget` each time someone signs out. Signing out is a form post
 * that leaves the page, and a browser may keep that page, memory and all,
 * for its back button. The same function added twice runs once.
 */
export function onSignOut(forget: () => void): void {
  listeners.add(forget);
  if (listening || typeof document === 'undefined') return;
  listening = true;
  document.addEventListener(
    'submit',
    (event) => {
      const form = event.target as HTMLFormElement;
      if (form.getAttribute?.('action') === '/api/auth/logout') for (const listener of listeners) listener();
    },
    true,
  );
}
