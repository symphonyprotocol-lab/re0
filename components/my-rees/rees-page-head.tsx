import type { ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { LinkTabs } from '@/components/ui/kit/choices';
import { buttonClass } from '@/components/ui/kit/parts';
import type { Messages } from '@/i18n';
import { favoriteReesHref } from '@/lib/domain/my-rees';

/** The title of 我的 Ree and its two ways to make one. */
export function ReesHead({ t, lede }: { t: Messages; lede: ReactNode }) {
  return (
    <header className="myr-title">
      <div>
        <h1 className="ui-h1">{t.rees.title}</h1>
        <p>{lede}</p>
      </div>
      <div className="myr-title-actions">
        {/* The API tab has the keys and how to connect Claude Code or Codex. */}
        <Link href="/settings?tab=api" className={buttonClass('white')}>
          <Icon name="code" className="" />
          {t.myRees.viaMcp}
        </Link>
        <Link href="/rees/new" className={buttonClass('primary')}>
          <Icon name="plus" className="" />
          {t.rees.create}
        </Link>
      </div>
    </header>
  );
}

/** 我创建的 / 我的收藏. Each is an address. */
export function ReesTabs({ t, created, favorites, current }: { t: Messages; created?: number; favorites?: number; current: 'created' | 'favorites' }) {
  return (
    <LinkTabs
      label={t.rees.tabs.label}
      items={[
        { href: '/rees', label: t.rees.tabs.created, current: current === 'created', count: created },
        { href: favoriteReesHref(), label: t.rees.tabs.favorites, current: current === 'favorites', count: favorites },
      ]}
    />
  );
}
