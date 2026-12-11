import type { ReactNode } from 'react';
import { I18nProvider } from './client';
import type { Messages } from './index';
import type { Locale } from './locale';

export type MessageName = keyof Messages;

/** The given namespaces of the messages, and nothing else. */
export function pickMessages(t: Messages, names: readonly MessageName[]): Partial<Messages> {
  return Object.fromEntries(names.map((name) => [name, t[name]])) as Partial<Messages>;
}

/**
 * Sends the client the message namespaces that the client components
 * under it read, and no others: every namespace sent is serialized into
 * the page's HTML, and the whole dictionary is several hundred KB.
 * Server components read `serverMessages()` and need none of this; `t`
 * and `locale` are what the layout or page got from it.
 *
 * Each layout and page lists what its own client code reads; a scope adds
 * to its layouts' (i18n/client.tsx). A client `error.tsx` or `loading.tsx`
 * cannot hold a scope, so the innermost layout around it lists what it
 * reads, adding a layout for it where there is none.
 * tests/unit/i18n-scopes.test.ts works out what each route's client code
 * reads from its imports, and fails when a list misses a namespace or
 * holds one nothing under it reads.
 */
export function I18nScope({ t, locale, names, children }: { t: Messages; locale: Locale; names: readonly MessageName[]; children: ReactNode }) {
  return (
    <I18nProvider locale={locale} t={pickMessages(t, names)}>
      {children}
    </I18nProvider>
  );
}
