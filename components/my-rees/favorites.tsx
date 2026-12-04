import { RemoveFavorite } from '@/components/my-rees/favorite-button';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Pagination } from '@/components/ui/kit/choices';
import { buttonClass, Card, ReeMarkAvatar, StateCard } from '@/components/ui/kit/parts';
import type { Messages } from '@/i18n';
import { fill } from '@/i18n/format';
import { favoriteReesHref } from '@/lib/domain/my-rees';
import type { listFavoriteRees } from '@/lib/services/ree-favorites';

/** 我的收藏: the Rees this account saved that are still open to it, the last saved first. */
export function FavoriteRees({ result, t }: { result: Awaited<ReturnType<typeof listFavoriteRees>>; t: Messages }) {
  const f = t.rees.favorite;
  const pages = Math.max(1, Math.ceil(result.total / result.size));
  if (!result.items.length) {
    return (
      <StateCard
        icon="bookmark"
        title={f.emptyTitle}
        body={f.emptyBody}
        actions={
          <Link href="/explore" className={buttonClass('primary')}>
            {t.discover.nav}
          </Link>
        }
      />
    );
  }
  return (
    <>
      <p className="ui-small">
        {f.lede} {f.newest}
      </p>
      <ul className="myr-favs" aria-label={t.rees.tabs.favorites}>
        {result.items.map((ree) => (
          <li key={ree.id}>
            <Card className="myr-favcard">
              <Link href={`/r/${ree.slug}`} className="myr-favlink">
                <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} size={48} />
                <span>
                  <b>{ree.name}</b>
                  <small>{fill(f.by, { name: ree.ownerName })}</small>
                  {ree.description && <span className="myr-clamp">{ree.description}</span>}
                </span>
              </Link>
              <RemoveFavorite ree={ree} returnTo={favoriteReesHref(result.page)} />
            </Card>
          </li>
        ))}
      </ul>
      <Pagination
        page={result.page}
        pages={pages}
        hrefs={{ previous: result.page > 1 ? favoriteReesHref(result.page - 1) : null, next: result.page < pages ? favoriteReesHref(result.page + 1) : null }}
      />
    </>
  );
}
