'use client';

import { useState } from 'react';
import { ReeCover } from '@/components/content/ree-card';
import { rememberExploreReturn } from '@/components/discover/public-visit';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Pagination } from '@/components/ui/kit/choices';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import type { PublicList } from '@/lib/services/public-rees';
import './ree-page.css';

/**
 * 「X 的其他 Ree」 inside 关于作者, four at a time. The other pages are
 * fetched by buttons, never linked: as addresses (`?ap=`) they once gave a
 * crawler hundreds of copies of every Ree's page. Nothing when the creator
 * has no other public Ree.
 */
export function OtherRees({ reeId, ownerName, initial, from }: {
  reeId: string;
  ownerName: string;
  initial: PublicList;
  /** The Explore list this page was opened from: these Rees go back to it too. */
  from: string;
}) {
  const { t } = useI18n();
  const x = t.reePage;
  const toast = useToast();
  /* null: the first page, as the server has it now. */
  const [loaded, setLoaded] = useState<PublicList | null>(null);
  const [busy, setBusy] = useState(false);
  const list = loaded ?? initial;

  async function go(page: number) {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/rees/${reeId}/author-rees?page=${page}`, { headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(String(response.status));
      const { favoriteIds: _ids, ...next } = (await response.json()) as PublicList & { favoriteIds?: string[] };
      setLoaded(next);
    } catch {
      toast(t.common.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  if (list.total === 0) return null;
  return (
    <div className="reepg-others" aria-busy={busy}>
      <h2 id="reepg-others" className="reepg-sub">
        {fill(x.moreBy, { name: ownerName })}
      </h2>
      <ul aria-labelledby="reepg-others">
        {list.items.map((ree) => (
          <li key={ree.id}>
            <Link href={`/r/${ree.slug}`} className="reepg-mini" onClick={() => rememberExploreReturn(ree.slug, from)}>
              <span className="reepg-mini-cover">
                <ReeCover ree={ree} />
              </span>
              <span>
                <b>{ree.name}</b>
                <small>
                  {ree.ownerName}
                  {ree.role === 'official' && ` · ${x.official}`}
                </small>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <Pagination page={list.page} pages={list.pages} onPage={(page) => void go(page)} />
    </div>
  );
}
