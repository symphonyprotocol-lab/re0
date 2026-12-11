import type { ReactNode } from 'react';
import { I18nProvider, type SentMessages } from './client';
import type { Messages } from './index';
import type { Locale } from './locale';

export type MessageName = keyof Messages;
/** One entry of a namespace: `posts.ask`. */
export type MessageSlice = { [K in MessageName]: `${K}.${Extract<keyof Messages[K], string>}` }[MessageName];
/** What a scope sends: a whole namespace, or one entry of one. */
export type MessageEntry = MessageName | MessageSlice;

/**
 * The given namespaces and entries of the messages, and nothing else;
 * `partial` names the namespaces sent only in part.
 */
export function pickMessages(t: Messages, names: readonly MessageEntry[]): { t: SentMessages; partial: MessageName[] } {
  const all = t as unknown as Record<string, Record<string, unknown>>;
  const whole = new Set<string>(names.filter((name) => !name.includes('.')));
  const sent: Record<string, Record<string, unknown>> = {};
  for (const name of whole) sent[name] = all[name]!;
  for (const name of names) {
    const dot = name.indexOf('.');
    if (dot < 0) continue;
    const namespace = name.slice(0, dot);
    if (whole.has(namespace)) continue;
    (sent[namespace] ??= {})[name.slice(dot + 1)] = all[namespace]![name.slice(dot + 1)];
  }
  return { t: sent as SentMessages, partial: Object.keys(sent).filter((name) => !whole.has(name)) as MessageName[] };
}

/**
 * Sends the client the messages that the client components under it
 * read, and no others: everything sent is serialized into the page's
 * payload, and the whole dictionary is several hundred KB. An entry is a
 * namespace, `'posts'`, or one entry of it, `'posts.ask'`. Server
 * components read `serverMessages()` and need none of this; `t` and
 * `locale` are what the layout or page got from it.
 *
 * A scope adds to its layouts' (i18n/client.tsx). Layouts persist across
 * navigation within them, so what sibling pages share goes in the layout
 * over them, and a page that changes with its search parameters (tabs,
 * filters, pages) keeps its messages in a layout of its own folder;
 * `messagesLayout` (i18n/messages-layout.tsx) makes one. A client
 * `error.tsx` or `loading.tsx` cannot hold a scope, so a layout around it
 * sends what it reads.
 * tests/unit/i18n-scopes.test.ts works out what each route's client code
 * reads from its imports, and fails when a list misses something or holds
 * something nothing under it reads.
 */
export function I18nScope({ t, locale, names, children }: { t: Messages; locale: Locale; names: readonly MessageEntry[]; children: ReactNode }) {
  const picked = pickMessages(t, names);
  return (
    <I18nProvider locale={locale} t={picked.t} partial={picked.partial}>
      {children}
    </I18nProvider>
  );
}
