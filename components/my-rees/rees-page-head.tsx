import { McpButton, type McpConnect } from '@/components/my-rees/mcp-dialog';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { LinkTabs } from '@/components/ui/kit/choices';
import { PageHead } from '@/components/ui/kit/page';
import { buttonClass } from '@/components/ui/kit/parts';
import type { Messages } from '@/i18n';
import { favoriteReesHref } from '@/lib/domain/my-rees';

/**
 * The title of 我的 Ree and its two ways to make one (mock-up `.mr-head`), on the kit's PageHead.
 */
export function ReesHead({ t, connect }: { t: Messages; connect: McpConnect | null }) {
  return (
    <PageHead
      title={t.rees.title}
      lede={t.myRees.lede}
      aside={
        <div className="myr-title-actions">
        <McpButton connect={connect} className={buttonClass('secondary', { small: true })}>
          <Icon name="term" className="" />
          {t.myRees.viaMcp}
        </McpButton>
        <Link href="/rees/new" className={buttonClass('primary', { small: true })}>
          <Icon name="plus" className="" />
          {t.rees.create}
        </Link>
        </div>
      }
    />
  );
}

/**
 * 我创建的 / 我的收藏 / 我的悬赏. Each is an address; 我的悬赏 is the bounties
 * page until the list of one's own bounties exists (bounties.md §7.2, phase 6).
 */
export function ReesTabs({ t, created, favorites, current }: { t: Messages; created?: number; favorites?: number; current: 'created' | 'favorites' }) {
  return (
    <LinkTabs
      label={t.rees.tabs.label}
      items={[
        { href: '/rees', label: t.rees.tabs.created, current: current === 'created', count: created },
        { href: favoriteReesHref(), label: t.rees.tabs.favorites, current: current === 'favorites', count: favorites },
        { href: '/bounties', label: t.myRees.bounties, current: false },
      ]}
    />
  );
}
