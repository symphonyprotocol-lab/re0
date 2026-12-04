'use client';

import { useCallback, useRef, useState } from 'react';
import { useLoadOnScroll } from '@/components/ui/use-load-on-scroll';

/** A list that came with its first page, and where the next one starts. */
export interface Paged<T> {
  items: T[];
  next: string | null;
}

/**
 * A page added to what is already shown. It only goes after the page it was
 * asked for, so a late answer to a list that has moved on changes nothing;
 * an entry that moved between pages meanwhile is there once.
 */
export function withMore<T>(current: Paged<T>, cursor: string, more: Paged<T>, keyOf: (item: T) => string): Paged<T> {
  if (current.next !== cursor) return current;
  const seen = new Set(current.items.map(keyOf));
  return { items: [...current.items, ...more.items.filter((item) => !seen.has(keyOf(item)))], next: more.next };
}

/**
 * Loads a list's next pages as it scrolls. `fetchPage` gets the cursor and
 * gives the page, or throws; after a failure nothing loads until `more` is
 * called (重试). For another list, give the component a new `key`.
 */
export function useMore<T>(initial: Paged<T>, fetchPage: (cursor: string) => Promise<Paged<T>>, keyOf: (item: T) => string, enabled = true) {
  const [page, setPage] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);
  const latest = useRef({ fetchPage, keyOf });
  latest.current = { fetchPage, keyOf };
  const cursor = page.next;

  const more = useCallback(async () => {
    if (!cursor || inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setFailed(false);
    try {
      const next = await latest.current.fetchPage(cursor);
      setPage((current) => withMore(current, cursor, next, latest.current.keyOf));
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [cursor]);
  const { sentinel, observing } = useLoadOnScroll<HTMLDivElement>(more, enabled && Boolean(cursor) && !loading && !failed);
  return { page, setPage, foot: { sentinel, observing, more: Boolean(cursor), loading, failed, onMore: () => void more(), grew: page.items.length > initial.items.length } };
}
