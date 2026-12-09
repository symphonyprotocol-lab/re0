/**
 * Pressing a sign-in button (components/login/leaving.ts): one press at a
 * time while the browser goes to Google or GitHub, and never stuck when it
 * does not get there. The page's events are real ones; only time is faked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLeaving, RETRY_AFTER_MS } from '@/components/login/leaving';
import type { IdentityProvider } from '@/lib/domain/auth';

function page() {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  const listening = new Map<string, number>();
  for (const target of [window, document]) {
    const { addEventListener, removeEventListener } = target;
    target.addEventListener = (type, ...rest) => void (listening.set(type, (listening.get(type) ?? 0) + 1), addEventListener.call(target, type, ...rest));
    target.removeEventListener = (type, ...rest) => void (listening.set(type, (listening.get(type) ?? 0) - 1), removeEventListener.call(target, type, ...rest));
  }
  const seen: (IdentityProvider | null)[] = [];
  const leaving = createLeaving({ window, document }, (going) => seen.push(going));
  return {
    ...leaving,
    seen,
    listening,
    shown: () => seen.at(-1) ?? null,
    hide: () => (document.visibilityState = 'hidden') && document.dispatchEvent(new Event('visibilitychange')),
    show: () => (document.visibilityState = 'visible') && document.dispatchEvent(new Event('visibilitychange')),
    leave: () => window.dispatchEvent(new Event('pagehide')),
    back: (persisted: boolean) => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted })),
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('leaving to sign in', () => {
  it('lets one press through at a time, at once: a double press, or both buttons together, is one sign-in', () => {
    const p = page();
    expect([p.press('google'), p.press('google'), p.press('github')]).toEqual([true, false, false]);
    expect(p.seen).toEqual(['google']);
  });

  it('can be tried again a moment after the browser was stopped, with the same provider or the other', () => {
    for (const next of ['google', 'github'] as const) {
      const p = page();
      p.press('google');
      vi.advanceTimersByTime(RETRY_AFTER_MS);
      expect(p.shown()).toBeNull();
      /* One at a time again. */
      expect([p.press(next), p.press('google')]).toEqual([true, false]);
      expect(p.shown()).toBe(next);
      p.dispose();
    }
  });

  it('keeps waiting through a slow redirect until then, and for good once the page is left', () => {
    const p = page();
    p.press('google');
    vi.advanceTimersByTime(RETRY_AFTER_MS - 1);
    expect(p.press('github')).toBe(false);
    p.leave();
    vi.advanceTimersByTime(10 * RETRY_AFTER_MS);
    expect(p.press('github')).toBe(false);
    expect(p.seen).toEqual(['google']);
  });

  it('gives a second press its own time, not what is left of the first one’s', () => {
    const p = page();
    p.press('google');
    vi.advanceTimersByTime(RETRY_AFTER_MS - 10);
    p.hide();
    p.show();
    expect(p.press('github')).toBe(true);
    vi.advanceTimersByTime(RETRY_AFTER_MS - 1);
    expect(p.shown()).toBe('github');
    vi.advanceTimersByTime(1);
    expect(p.shown()).toBeNull();
  });

  it('starts over when the page is seen again or comes back with Back, and not for the page’s first showing', () => {
    const p = page();
    p.press('google');
    p.back(false);
    p.hide();
    expect(p.press('github')).toBe(false);
    p.show();
    expect(p.shown()).toBeNull();
    expect(p.press('github')).toBe(true);
    p.leave();
    p.back(true);
    expect(p.shown()).toBeNull();
    expect(p.press('google')).toBe(true);
  });

  it('says nothing when nothing was pressed, and leaves no timer or listener behind', () => {
    const p = page();
    p.hide();
    p.show();
    p.back(true);
    expect(p.seen).toEqual([]);
    p.press('google');
    expect(vi.getTimerCount()).toBe(1);
    expect([...p.listening.values()].some((count) => count > 0)).toBe(true);
    p.dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect([...p.listening.values()].every((count) => count === 0)).toBe(true);
    vi.advanceTimersByTime(10 * RETRY_AFTER_MS);
    p.show();
    p.back(true);
    expect(p.seen).toEqual(['google']);
  });
});
