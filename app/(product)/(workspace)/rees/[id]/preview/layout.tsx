import type { ReactNode } from 'react';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';

/** Sends the messages ./error.tsx and ./loading.tsx (and the page, which shares their module) read: client files cannot send them themselves (i18n/scope.tsx). */
export default async function MessagesLayout({ children }: { children: ReactNode }) {
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={['rees', 'reeSetup', 'chat', 'discover', 'share', 'account', 'content', 'explore', 'postPage', 'reePage']}>
      {children}
    </I18nScope>
  );
}
