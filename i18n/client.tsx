'use client';

import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import type { Messages } from './index';
import type { Locale } from './locale';

/** Messages as a scope sends them: some namespaces, some of them only in part. */
export type SentMessages = { [K in keyof Messages]?: Partial<Messages[K]> };

type Value = { locale: Locale; t: Messages; sent: Record<string, Record<string, unknown>>; partial: ReadonlySet<string> };

const I18nContext = createContext<Value | null>(null);

/** A message name, as opposed to what React, promises and JSON look up on any object. */
const isName = (key: string | symbol): key is string => typeof key === 'string' && /^[a-z][A-Za-z0-9]*$/.test(key) && key !== 'then' && key !== 'toJSON';

/**
 * What a production page shows for messages it was not sent: nothing.
 * Any property of it, any call and any string conversion is blank again,
 * so `t.posts.ask.title`, `format(…)` and `` `${…}` `` all come out empty
 * instead of throwing and taking the page down.
 */
const blank: unknown = new Proxy(() => blank, {
  get(_, key) {
    if (key === Symbol.toPrimitive || key === 'toString' || key === 'valueOf') return () => '';
    if (key === Symbol.iterator) return function* () {};
    if (key === 'length') return 0;
    if (typeof key === 'symbol' || key === 'then' || key === 'toJSON' || key === '$$typeof') return undefined;
    return blank;
  },
  apply: () => blank,
  has: () => false,
  ownKeys: () => [],
});

const reported = new Set<string>();

/**
 * A read of messages that were not sent. In development and tests it
 * throws, naming what to add; in production it reports once and gives
 * `blank`.
 */
function missing(name: string): unknown {
  const message = `Messages "${name}" were not sent to this page: add '${name}' to the names of the route's <I18nScope> (i18n/scope.tsx).`;
  if (process.env.NODE_ENV !== 'production') throw new Error(message);
  if (!reported.has(name)) {
    reported.add(name);
    console.error(message);
  }
  return blank;
}

/** The messages a page was sent, read like the whole dictionary; reads of anything else go to `missing`. */
function guarded(sent: Record<string, Record<string, unknown>>, partial: ReadonlySet<string>): Messages {
  const parts = new Map<string, unknown>();
  const part = (name: string, entries: Record<string, unknown>) => {
    let found = parts.get(name);
    if (!found) {
      found = new Proxy(entries, {
        get(target, key, receiver) {
          if (isName(key) && !(key in target)) return missing(`${name}.${key}`);
          return Reflect.get(target, key, receiver);
        },
      });
      parts.set(name, found);
    }
    return found;
  };
  return new Proxy(sent, {
    get(target, key, receiver) {
      if (!isName(key)) return Reflect.get(target, key, receiver);
      if (!(key in target)) return missing(key);
      return partial.has(key) ? part(key, target[key]!) : Reflect.get(target, key, receiver);
    },
  }) as unknown as Messages;
}

const NONE: readonly string[] = [];
const RELOADED = 're0-i18n-reload';

/**
 * Whether to load `href` afresh because its messages came in two
 * languages, noting the time in `storage` if so: at most once in ten
 * seconds for an address, so a page that keeps disagreeing shows rather
 * than reloads without end. No storage: reload all the same.
 */
export function reloadForOneLanguage(storage: Pick<Storage, 'getItem' | 'setItem'> | null, href: string, now: number): boolean {
  try {
    const last = JSON.parse(storage?.getItem(RELOADED) ?? 'null') as { href: string; at: number } | null;
    if (last?.href === href && now - last.at < 10_000) return false;
    storage?.setItem(RELOADED, JSON.stringify({ href, at: now }));
  } catch {
    /* Storage refused: reload all the same. */
  }
  return true;
}

/**
 * Layouts stay as they are while the visitor moves under them, so after
 * the language changes elsewhere (another tab, the account) a new page
 * can arrive in a language its layouts' messages are not in. The page is
 * then loaded afresh, all in the one language, rather than shown mixed.
 */
function useOneLanguage(mixed: boolean) {
  useEffect(() => {
    if (!mixed) return;
    let storage: Storage | null = null;
    try {
      storage = sessionStorage;
    } catch {
      /* No session storage. */
    }
    if (reloadForOneLanguage(storage, location.href, Date.now())) location.reload();
  }, [mixed]);
}

/**
 * Gives client components the messages `I18nScope` (i18n/scope.tsx)
 * sends. Providers nest: each adds what it was sent to its outer ones',
 * entry by entry where a namespace was sent in part.
 */
export function I18nProvider({ locale, t, partial = NONE, children }: { locale: Locale; t: SentMessages; partial?: readonly string[]; children: ReactNode }) {
  const outer = useContext(I18nContext);
  useOneLanguage(!!outer && outer.locale !== locale);
  const value = useMemo(() => {
    const sent: Record<string, Record<string, unknown>> = { ...outer?.sent };
    const parts = new Set(outer?.partial);
    for (const [name, entries] of Object.entries(t) as [string, Record<string, unknown>][]) {
      if (partial.includes(name)) {
        if (!(name in sent)) parts.add(name);
        sent[name] = { ...sent[name], ...entries };
      } else {
        sent[name] = entries;
        parts.delete(name);
      }
    }
    return { locale, t: guarded(sent, parts), sent, partial: parts };
  }, [outer, locale, t, partial]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): { locale: Locale; t: Messages } {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n outside I18nProvider');
  return value;
}
