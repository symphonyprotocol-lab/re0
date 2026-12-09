import type { IdentityProvider } from '@/lib/domain/auth';

/**
 * How long a press waits before it can be tried again: longer than a normal
 * redirect takes, so it only runs out when the browser was stopped or the
 * connection is very slow. Nothing tells a page its navigation was stopped.
 * Pressing then is the visitor's choice, and is still one sign-in: a new
 * navigation replaces the one under way.
 */
export const RETRY_AFTER_MS = 6_000;

interface Page {
  window: EventTarget;
  document: EventTarget & { readonly visibilityState: DocumentVisibilityState };
}

/**
 * One sign-in at a time. `press` answers at once whether it may go, so a
 * double press is one; `onChange` is told where the page is going, or null
 * when it can be tried again: after `RETRY_AFTER_MS`, when the page is seen
 * again, or when Back brings it back as it was left.
 */
export function createLeaving(page: Page, onChange: (going: IdentityProvider | null) => void) {
  let going: IdentityProvider | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reset = () => {
    clearTimeout(timer);
    if (going === null) return;
    going = null;
    onChange(null);
  };
  /* It is leaving after all: nothing to try again until it is back. */
  const left = () => clearTimeout(timer);
  const seen = () => {
    if (page.document.visibilityState === 'visible') reset();
  };
  /* Not the first showing, which may come after a quick press. */
  const back = (event: Event) => {
    if ((event as PageTransitionEvent).persisted) reset();
  };
  page.document.addEventListener('visibilitychange', seen);
  page.window.addEventListener('pagehide', left);
  page.window.addEventListener('pageshow', back);
  return {
    press(provider: IdentityProvider): boolean {
      if (going !== null) return false;
      going = provider;
      timer = setTimeout(reset, RETRY_AFTER_MS);
      onChange(provider);
      return true;
    },
    dispose() {
      clearTimeout(timer);
      page.document.removeEventListener('visibilitychange', seen);
      page.window.removeEventListener('pagehide', left);
      page.window.removeEventListener('pageshow', back);
    },
  };
}
