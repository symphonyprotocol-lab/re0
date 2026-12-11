'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { Messages } from './index';
import type { Locale } from './locale';

type Value = { locale: Locale; t: Messages; sent: Partial<Messages> };

const I18nContext = createContext<Value | null>(null);

/**
 * In development, reading a namespace the route did not send names the
 * namespace and where to add it, instead of failing on `undefined`.
 * tests/unit/i18n-scopes.test.ts checks the lists, so production needs no guard.
 */
function guarded(sent: Partial<Messages>): Messages {
  if (process.env.NODE_ENV === 'production') return sent as Messages;
  return new Proxy(sent, {
    get(target, key, receiver) {
      if (typeof key === 'string' && !(key in target) && /^[a-z][A-Za-z]*$/.test(key) && key !== 'then' && key !== 'toJSON') {
        throw new Error(`Messages "${key}" were not sent to this page: add '${key}' to the names of the route's <I18nScope> (i18n/scope.tsx).`);
      }
      return Reflect.get(target, key, receiver);
    },
  }) as Messages;
}

/**
 * The messages client components read, in the request's language. The
 * server sends only the namespaces a route's client code reads
 * (`<I18nScope>`, i18n/scope.tsx); a provider inside another adds its
 * namespaces to the outer one's, so a page's namespaces join its layouts'.
 */
export function I18nProvider({ locale, t, children }: { locale: Locale; t: Partial<Messages>; children: ReactNode }) {
  const outer = useContext(I18nContext);
  const value = useMemo(() => {
    const sent = outer ? { ...outer.sent, ...t } : t;
    return { locale, t: guarded(sent), sent };
  }, [outer, locale, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): { locale: Locale; t: Messages } {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n outside I18nProvider');
  return value;
}
