import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { currentUser } from '@/lib/http/session';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { WorkspaceFrame } from '@/components/shell/workspace-frame';
import { VisitorShell } from '@/components/shell/visitor-shell';
import { NotFoundCard } from '@/components/site/not-found-card';
import { PublicPage } from '@/components/site/public-page';
import { Icon } from '@/components/ui/icons';
import { buttonClass } from '@/components/ui/kit/parts';

/** What this file's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'common.account', 'common.actions', 'common.language', 'common.pager', 'common.units', 'posts.ai',
  'posts.ask', 'posts.composer', 'posts.images', 'posts.quote', 'publicPages.loading', 'ui',
];

/** Any address with no page: in the site's frame like every page, one card and the way home. */
export default async function NotFound() {
  const [user, { t, locale }] = await Promise.all([currentUser(), serverMessages()]);
  const n = t.common.notFound;
  const page = (
    <PublicPage>
      <NotFoundCard title={n.title} body={n.body}>
        <Link href="/" className={buttonClass('primary')}>
          {n.back}
          <Icon name="arrow" className="" />
        </Link>
      </NotFoundCard>
    </PublicPage>
  );
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      {user ? <WorkspaceFrame user={user}>{page}</WorkspaceFrame> : <VisitorShell>{page}</VisitorShell>}
    </I18nScope>
  );
}
