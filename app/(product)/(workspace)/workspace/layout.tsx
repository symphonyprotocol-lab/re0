import type { ReactNode } from 'react';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';

/** Sends the messages ./answers/error.tsx and ./sources/error.tsx read: client files cannot send them themselves (i18n/scope.tsx). */
export default async function MessagesLayout({ children }: { children: ReactNode }) {
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={['rees', 'statistics', 'account']}>
      {children}
    </I18nScope>
  );
}
