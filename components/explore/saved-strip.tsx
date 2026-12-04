'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import './explore.css';

export interface ChipRee {
  id: string;
  slug: string;
  name: string;
  avatarBlob: string | null;
  color: string;
}

/** 你收藏的: the Rees the viewer saved, each a link to its page, then all of them. */
export function SavedStrip({ rees }: { rees: readonly ChipRee[] }) {
  const { t } = useI18n();
  const x = t.explore;
  if (rees.length === 0) return null;
  return (
    <nav className="xpl-saved" aria-label={x.saved}>
      <span className="xpl-sv-l">
        <Icon name="bookmark" className="" />
        {x.saved}
      </span>
      {rees.map((ree) => (
        <Link key={ree.id} href={`/r/${ree.slug}`} className="xpl-sv" title={ree.name}>
          <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} size={26} />
          <span>{ree.name}</span>
        </Link>
      ))}
      <Link href="/saved" className="xpl-sv is-more">
        {x.savedAll}
        <Icon name="arrow" className="" />
      </Link>
    </nav>
  );
}
