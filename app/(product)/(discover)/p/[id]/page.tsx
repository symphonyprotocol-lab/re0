import type { Metadata } from 'next';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { currentUser } from '@/lib/http/session';
import { getPost, postCover } from '@/lib/services/posts';
import { postMetadata } from '@/lib/og/post-meta';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { PostPageView } from '@/components/post-page/post-page';
import { PostJsonLd } from '@/components/site/structured-data';
import { UI_ROOT } from '@/components/ui/kit/root';

/** What this page's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'chat.drawer', 'chat.removedRee', 'content.source', 'postPage', 'posts.followupComposer',
  'posts.followups',
];

type Props = { params: Promise<{ id: string }> };

/** Read once for the request: the metadata and the page's JSON-LD agree on the canonical. */
const coverOf = cache(postCover);

/**
 * Per-language URLs like a public Ree's (`/zh/p/…`, `/en/p/…`: the page's
 * own words follow the reader, the post keeps its own), with the post's own
 * cover as its link preview (lib/og/post-meta.ts says when).
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [{ id }, { locale }] = await Promise.all([params, serverMessages()]);
  return postMetadata(id, await coverOf(id), locale);
}

/**
 * `/p/[id]`: a post's page. Only its author gets a private post from
 * `getPost`. An unknown or hidden post is a real 404: no loading.tsx
 * boundary wraps this page (GSC review 2026-11, A8).
 */
export default async function PostPage({ params }: Props) {
  const { id } = await params;
  const [user, { t, locale }] = await Promise.all([currentUser(), serverMessages()]);
  const post = await getPost(id, user?.id);
  if (!post) notFound();
  const cover = await coverOf(id);
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <main className={`${UI_ROOT} ui-page`}>
        <PostJsonLd post={post} locale={locale} primaryId={cover?.state === 'shown' ? cover.primaryId : null} />
        <div className="ui-page-in">
          <PostPageView post={post} viewerId={user?.id ?? null} t={t} locale={locale} />
        </div>
      </main>
    </I18nScope>
  );
}
