import type { ReactNode } from 'react';
import { serverMessages } from './server';
import { I18nScope, type MessageEntry } from './scope';

/**
 * A layout that only sends messages: `export default messagesLayout([…])`
 * in a route folder's layout.tsx. Its messages stay on the client while
 * the visitor moves within the folder (i18n/scope.tsx).
 */
export function messagesLayout(names: readonly MessageEntry[]) {
  return async function MessagesLayout({ children }: { children: ReactNode }) {
    const { t, locale } = await serverMessages();
    return (
      <I18nScope t={t} locale={locale} names={names}>
        {children}
      </I18nScope>
    );
  };
}
