import type { ReactNode } from 'react';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';

/** Sends the messages ./error.tsx reads: a client file cannot send them itself (i18n/scope.tsx). */
export default async function MessagesLayout({ children }: { children: ReactNode }) {
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={['invites', 'account']}>
      {children}
    </I18nScope>
  );
}
