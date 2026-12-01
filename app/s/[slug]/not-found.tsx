import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { currentUser } from '@/lib/http/session';
import { serverMessages } from '@/i18n/server';
import { ShareShell } from '@/components/share/share-shell';
import { NotFoundCard } from '@/components/site/not-found-card';
import { Icon } from '@/components/ui/icons';
import { buttonClass } from '@/components/ui/kit/parts';

/** `/s/[slug]` for a slug that is unknown, private or taken down: one card and the way to explore. */
export default async function ShareNotFound() {
  const [user, { t }] = await Promise.all([currentUser(), serverMessages()]);
  const p = t.share.page.notFound;
  return (
    <ShareShell signedIn={Boolean(user)} powered={t.publicPages.share.powered}>
      <NotFoundCard title={p.title} body={p.body}>
        <Link href="/explore" className={buttonClass('primary')}>
          {p.back}
          <Icon name="arrow" className="" />
        </Link>
      </NotFoundCard>
    </ShareShell>
  );
}
