import type { ReactNode } from 'react';
import { SettingsPreviewButton } from '@/components/my-rees/preview-button';
import { ShareRee } from '@/components/my-rees/share-ree';
import { ReeStateBadge } from '@/components/my-rees/state-badge';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { LinkTabs } from '@/components/ui/kit/choices';
import { buttonClass, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { serverMessages } from '@/i18n/server';
import { reeState } from '@/lib/domain/my-rees';
import { reeSourceCount } from '@/lib/services/rees';
import './my-rees.css';

/**
 * The top of a Ree's own pages (v45 `reeMgmtHead`): the way back to 我的
 * Ree, the Ree and who can see it, 预览, 分享 and its public page, and the
 * tabs. 知识库 carries how many sources there are. The page's `h1` is its
 * own, so the Ree's name is not one. It needs a `.ui` root around it.
 */
export async function ReeHeader({ ree, active, actions }: {
  ree: { id: string; name: string; slug: string; avatarBlob: string | null; color: string; isPublic: boolean; isPublished: boolean; moderatedAt: Date | null };
  active: 'knowledge' | 'settings' | 'statistics' | 'chat';
  /** More buttons after the standard ones. */
  actions?: ReactNode;
}) {
  const [{ t }, sources] = await Promise.all([serverMessages(), reeSourceCount(ree.id)]);
  const state = reeState(ree);
  const base = `/rees/${ree.id}`;
  return (
    <header className="myr-head">
      <Link href="/rees" className="ui-link myr-head-back">
        <Icon name="arrowLeft" className="" />
        {t.rees.title}
      </Link>
      <div className="myr-head-row">
        <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} size={48} />
        <div className="myr-head-id">
          <p className="ui-h3">{ree.name}</p>
          <ReeStateBadge state={state} t={t} />
        </div>
        <div className="myr-head-actions">
          {active === 'settings' ? (
            <SettingsPreviewButton />
          ) : (
            <Link href={`${base}/preview`} className={buttonClass('white', { small: true })}>
              <Icon name="external" className="" />
              {t.reeSetup.settings.preview}
            </Link>
          )}
          <ShareRee ree={{ name: ree.name, slug: ree.slug }} state={state} settingsHref={`${base}/settings`} />
          {state === 'published' && (
            <Link href={`/r/${ree.slug}`} className={buttonClass('white', { small: true })}>
              <Icon name="globe" className="" />
              {t.rees.publicPage}
            </Link>
          )}
          {actions}
        </div>
      </div>
      <div className="myr-head-tabs">
        <LinkTabs
          label={t.reeSetup.tabs.label}
          toTop
          items={[
            { href: `${base}/knowledge`, label: t.myRees.tabs.knowledge, count: sources, current: active === 'knowledge' },
            { href: `${base}/settings`, label: t.reeSetup.tabs.settings, current: active === 'settings' },
            { href: `${base}/statistics`, label: t.myRees.tabs.stats, current: active === 'statistics' },
            { href: `${base}/chat`, label: t.reeSetup.tabs.chat, current: active === 'chat' },
          ]}
        />
      </div>
    </header>
  );
}
