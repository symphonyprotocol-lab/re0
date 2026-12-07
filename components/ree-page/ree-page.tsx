import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { reeAnsweredPosts } from '@/lib/services/posts';
import { authorOthers, relatedFor, type PublicRee } from '@/lib/services/public-rees';
import { listReeComments } from '@/lib/services/ree-comments';
import { favoriteReeIds } from '@/lib/services/ree-favorites';
import { reePageFigures } from '@/lib/services/ree-page';
import { reeSourceMix } from '@/lib/services/share-landing';
import { ReeView } from '@/components/ree-page/ree-view';
import { reeTabOf } from '@/components/ree-page/rules';

type Search = Record<string, string | string[] | undefined>;

/** Reads what a public Ree's page shows, for this viewer. `query.ap` has been checked by the page. */
export async function ReePage({ ree, query, viewerId, examples }: { ree: PublicRee; query: Search; viewerId?: string; examples?: ReactNode }) {
  const [related, author, comments, posts, mix, figures] = await Promise.all([
    relatedFor(ree, 1),
    authorOthers(ree, Number(Array.isArray(query.ap) ? query.ap[0] : query.ap) || 1),
    listReeComments(ree.id, undefined, viewerId),
    reeAnsweredPosts(ree.id, { viewerId }),
    reeSourceMix(ree.id),
    /* The detail behind 知识已就绪 is the owner's alone. */
    reePageFigures(ree, { knowledge: Boolean(viewerId) && viewerId === ree.ownerId }),
  ]);
  /* It stopped being public since the page found it. */
  if (!comments) notFound();
  const favoriteIds = viewerId ? await favoriteReeIds(viewerId, [ree.id]) : undefined;
  return <ReeView ree={ree} tab={reeTabOf(query)} viewerId={viewerId} now={Date.now()} related={related} author={author} comments={comments} posts={posts} mix={mix} figures={figures} examples={examples} favoriteIds={favoriteIds} />;
}
