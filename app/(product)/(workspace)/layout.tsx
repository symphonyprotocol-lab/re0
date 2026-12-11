import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { PATH_HEADER } from '@/lib/http/cookies';
import { currentUser } from '@/lib/http/session';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { PRIVATE_ROBOTS } from '@/lib/seo';

/** What the client code of most signed-in pages reads, sent once for all of them (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'account.failed', 'account.title', 'common.categories', 'common.errors', 'common.kinds', 'common.nav',
  'discover.public', 'invites.activities', 'invites.panel', 'reeSetup.settings', 'statistics.detail',
];

/** Never in search results, whatever links to it. */
export const metadata: Metadata = { robots: PRIVATE_ROBOTS };

/** Every signed-in page: the session is checked here against the database, not by the middleware's cookie test. */
export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const [user, { t, locale }] = await Promise.all([currentUser(), serverMessages()]);
  if (!user) {
    /* The cookie outlived its session: come back here after signing in, as the middleware does. */
    const returnTo = (await headers()).get(PATH_HEADER);
    redirect(returnTo ? `/login?returnTo=${encodeURIComponent(returnTo)}` : '/login');
  }
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      {children}
    </I18nScope>
  );
}
