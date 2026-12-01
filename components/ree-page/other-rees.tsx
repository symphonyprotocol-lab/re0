'use client';

import { useState } from 'react';
import { RoleTag } from '@/components/content/bits';
import { FavoriteButton } from '@/components/content/favorite-button';
import { ReeCover } from '@/components/content/ree-card';
import { rememberExploreReturn } from '@/components/discover/public-visit';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Pagination } from '@/components/ui/kit/choices';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber } from '@/i18n/format';
import type { PublicList } from '@/lib/services/public-rees';
import './ree-page.css';

/**
 * The creator's other Rees, four at a time. The other pages are fetched by
 * buttons, never linked: as addresses (`?ap=`) they once gave a crawler
 * hundreds of copies of every Ree's page.
 */
export function OtherRees({ reeId, ownerName, initial, favoriteIds, from, returnTo, viewerId }: {
  reeId: string;
  ownerName: string;
  initial: PublicList;
  favoriteIds?: string[];
  /** The Explore list this page was opened from: these Rees go back to it too. */
  from: string;
  returnTo: string;
  viewerId?: string;
}) {
  const { t, locale } = useI18n();
  const p = t.discover.public;
  const toast = useToast();
  const n = (value: number) => formatNumber(value, locale);
  /* null: the first page, as the server has it now. */
  const [loaded, setLoaded] = useState<{ list: PublicList; favoriteIds?: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const { list, favoriteIds: saved } = loaded ?? { list: initial, favoriteIds };

  async function go(page: number) {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/rees/${reeId}/author-rees?page=${page}`, { headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(String(response.status));
      const { favoriteIds: ids, ...next } = (await response.json()) as PublicList & { favoriteIds?: string[] };
      setLoaded({ list: next, favoriteIds: ids });
    } catch {
      toast(t.common.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ui-card reepg-section" aria-labelledby="reepg-others" aria-busy={busy}>
      <h2 id="reepg-others" className="ui-h3">
        {p.author}
      </h2>
      <p className="ui-small">
        {fill(p.authorBody, { name: ownerName })} · {fill(p.count, { n: n(list.total) })}
      </p>
      {list.total === 0 ? (
        <p className="ui-small">{p.authorEmpty}</p>
      ) : (
        <ul className="reepg-others">
          {list.items.map((ree) => (
            <li key={ree.id} className="reepg-mini">
              <Link href={`/r/${ree.slug}`} onClick={() => rememberExploreReturn(ree.slug, from)}>
                <span className="reepg-mini-cover">
                  <ReeCover ree={ree} />
                </span>
                <span>
                  <b>{ree.name}</b>
                  <small>{ree.description}</small>
                  <small>
                    {ree.ownerName} <RoleTag role={ree.role} /> · {fill(p.successfulAnswers, { n: n(ree.answers) })} · {ree.positiveRate === null ? p.noRating : fill(p.positive, { n: ree.positiveRate })}
                  </small>
                </span>
              </Link>
              {ree.ownerId !== viewerId && (
                <FavoriteButton
                  ree={ree}
                  favorite={saved && saved.includes(ree.id)}
                  returnTo={returnTo}
                  onChange={(on) => setLoaded((before) => before && { ...before, favoriteIds: on ? [...(before.favoriteIds ?? []), ree.id] : before.favoriteIds?.filter((id) => id !== ree.id) })}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      <Pagination page={list.page} pages={list.pages} onPage={(page) => void go(page)} />
    </section>
  );
}
