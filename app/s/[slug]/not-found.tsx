import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { currentUser } from '@/lib/http/session';
import { serverMessages } from '@/i18n/server';
import { Icon } from '@/components/ui/icons';
import { buttonClass } from '@/components/ui/kit/parts';
import { NotFoundCard } from '@/components/site/not-found-card';
import { ShareFrame } from '@/components/share/share-frame';

/** `/s/[slug]` for a slug that is unknown, private or taken down: the site's not-found card in the share page's frame, and the way to Explore. */
export default async function ShareNotFound() {
  const [user, { t }] = await Promise.all([currentUser(), serverMessages()]);
  const p = t.share.page.notFound;
  return (
    <ShareFrame powered={t.share.page.powered} signedIn={Boolean(user)}>
      <NotFoundCard title={p.title} body={p.body}>
        <Link href="/explore" className={buttonClass('primary')}>
          {p.back}
          <Icon name="arrow" className="" />
        </Link>
      </NotFoundCard>
    </ShareFrame>
  );
}
