'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { PostView } from '@/lib/domain/post';
import { PUBLIC_QA_ASK_ANCHOR } from '@/lib/domain/public-qa';
import { PostCard } from '@/components/content/post-card';
import { ReeCard, type ReeCardData } from '@/components/content/ree-card';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { Pagination } from '@/components/ui/kit/choices';
import { buttonClass, Note, StateCard } from '@/components/ui/kit/parts';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatRelative, plural } from '@/i18n/format';

type Pages = { page: number; pages: number; hrefs: { previous: string | null; next: string | null } };

/**
 * 收藏's Rees (v47): each card as Rees shows it, with 问它, and under it
 * what is new -- its last answer, its public answers, its sources -- and
 * 复制分享链接. Taking one out of 收藏 takes its card away and says so above
 * the grid, as a failure does (v48 saved-removed, saved-fail).
 */
export function SavedRees({ rees, viewerId, now, page, pages, hrefs }: { rees: (ReeCardData & { question?: string })[]; viewerId: string; now: number } & Pages) {
  const { t, locale } = useI18n();
  const c = t.discover.card;
  const s = t.posts.saved;
  const f = t.rees.favorite;
  const toast = useToast();
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const shown = rees.filter((ree) => !gone.has(ree.id));
  const n = (value: number) => formatNumber(value, locale);
  const ago = (value: Date | string) => formatRelative(value, now, locale, t.discover.public.qa.justNow);
  const router = useRouter();
  /* Every card on this page taken out while others are saved on other pages: go back a page, or reload this one to bring the next ones up. */
  const emptied = shown.length === 0 && rees.length > 0 && pages > 1;
  useEffect(() => {
    if (!emptied) return;
    if (hrefs.previous) router.replace(hrefs.previous);
    else router.refresh();
  }, [emptied, hrefs.previous, router]);
  if (emptied) {
    return said ? (
      <Note tone={said.ok ? 'ok' : 'err'} role={said.ok ? 'status' : 'alert'}>
        {said.text}
      </Note>
    ) : null;
  }
  if (shown.length === 0) {
    return (
      <>
        {said && (
          <Note tone={said.ok ? 'ok' : 'err'} role={said.ok ? 'status' : 'alert'}>
            {said.text}
          </Note>
        )}
        <StateCard
          icon="bookmark"
          title={f.emptyTitle}
          body={f.emptyBody}
          actions={
            <Link href="/rees" className={buttonClass('primary', { small: true })}>
              {s.browse}
            </Link>
          }
        />
      </>
    );
  }
  return (
    <>
      {said && (
        <Note tone={said.ok ? 'ok' : 'err'} role={said.ok ? 'status' : 'alert'}>
          {said.text}
        </Note>
      )}
      <div className="rcard-grid">
        {shown.map((ree) => {
          const href = `/r/${ree.slug}`;
          const when = ree.lastAnsweredAt ? fill(c.answeredAgo, { time: ago(ree.lastAnsweredAt) }) : ree.createdAt ? fill(c.listedAgo, { time: ago(ree.createdAt) }) : null;
          return (
            <div key={ree.id} className="acct-saved-ree">
              <ReeCard
                ree={{ ...ree, sources: undefined, publicQa: undefined, lastAnsweredAt: null, createdAt: undefined }}
                returnTo="/saved"
                favorite
                viewerId={viewerId}
                now={now}
                question={ree.question}
                onFavorite={(favorite) => !favorite && setGone((ids) => new Set(ids).add(ree.id))}
                onFavoriteSay={setSaid}
                actions={
                  <Link href={`${href}#${PUBLIC_QA_ASK_ANCHOR}`} className={buttonClass('primary', { small: true })} aria-label={fill(c.askItTitle, { name: ree.name })}>
                    <Icon name="chat" className="" />
                    {s.ask}
                  </Link>
                }
              />
              <div className="acct-saved-x">
                {when && <span>{when}</span>}
                {ree.publicQa !== undefined && <span>{ree.publicQa > 0 ? fill(plural(ree.publicQa, c.publicQa), { n: n(ree.publicQa) }) : c.noPublicQa}</span>}
                {ree.sources !== undefined && <span>{fill(plural(ree.sources, c.sources), { n: n(ree.sources) })}</span>}
                <button
                  type="button"
                  className="ui-link"
                  onClick={() => void navigator.clipboard.writeText(`${window.location.origin}/s/${ree.slug}`).then(() => toast(c.shareCopied), () => toast(t.common.errors.generic))}
                >
                  {s.copyShare}
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <Pagination look="text" page={page} pages={pages} hrefs={hrefs} label={f.pagination} />
    </>
  );
}

/** 收藏's posts (v47): their cards as everyone sees them; 收藏 on a card takes it out, and the card stays until the page is opened again. */
export function SavedPosts({ posts, now, page, pages, hrefs }: { posts: PostView[]; now: number } & Pages) {
  const { t } = useI18n();
  if (posts.length === 0) return <StateCard icon="bookmark" title={t.posts.saved.emptyPosts} />;

  return (
    <>
      <div className="acct-list is-centered">
        {posts.map((post) => (
          <PostCard key={post.id} post={post} now={now} signedIn />
        ))}
      </div>
      <Pagination look="text" page={page} pages={pages} hrefs={hrefs} label={t.common.nav.saved} />
    </>
  );
}
