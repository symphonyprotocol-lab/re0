import type { ReactNode } from 'react';
import { SettingsPreviewButton } from '@/components/my-rees/preview-button';
import { ShareButton } from '@/components/content/share-button';
import { ReeStateBadge } from '@/components/my-rees/state-badge';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { BountyMark } from '@/components/ui/kit/bounty';
import { LinkTabs } from '@/components/ui/kit/choices';
import { buttonClass, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { serverMessages } from '@/i18n/server';
import { reeState } from '@/lib/domain/my-rees';
import { reeBounty, type ReeBounty } from '@/lib/services/my-bounties';
import './ree-header.css';

/**
 * The top of a Ree's own pages (mock-up v47 `reeMgmtHead`): the way back to
 * 我的 Ree, the Ree and who can see it, 预览, 分享 and its public page, and
 * the tabs 知识库 / 设置 / 统计 / 试问, each with its icon. The page's `h1`
 * is its own, so the Ree's name is not one. It needs a `.ui` root around it.
 */
export async function ReeHeader({ ree, active, actions, bounty }: {
  ree: { id: string; name: string; slug: string; avatarBlob: string | null; color: string; isPublic: boolean; isPublished: boolean; moderatedAt: Date | null };
  active: 'knowledge' | 'settings' | 'statistics' | 'chat';
  /** More buttons after the standard ones. */
  actions?: ReactNode;
  /** The bounty it is in or won, when the page already read it; read here otherwise. */
  bounty?: ReeBounty | null;
}) {
  const [{ t }, inBounty] = await Promise.all([serverMessages(), bounty === undefined ? reeBounty(ree.id) : bounty]);
  const state = reeState(ree);
  const mark = inBounty && (inBounty.kind === 'won' ? 'won' : 'entered');
  const base = `/rees/${ree.id}`;
  const tab = (icon: IconName, label: string) => (
    <>
      <Icon name={icon} className="" />
      {label}
    </>
  );
  return (
    <header className="rhead">
      <Link href="/rees" className="rhead-back">
        <Icon name="arrowLeft" className="" />
        {t.rees.title}
      </Link>
      <div className="rhead-id">
        <ReeMarkAvatar ree={{ id: ree.id, name: ree.name, avatar: ree.avatarBlob, color: ree.color }} size={34} />
        <div>
          <b>{ree.name}</b>
          <small>
            <ReeStateBadge state={state} t={t} />
            {mark && <BountyMark kind={mark}>{t.myBounties.mark[mark]}</BountyMark>}
          </small>
        </div>
        <span className="rhead-sp" />
        {active === 'settings' ? (
          <SettingsPreviewButton />
        ) : (
          <Link href={`${base}/preview`} className={buttonClass('secondary', { small: true })}>
            <Icon name="eye" className="" />
            {t.reeSetup.settings.preview}
          </Link>
        )}
        {/* The same window as the Ree page's 分享 (v48 draws its states on this header). */}
        <ShareButton ree={{ name: ree.name, slug: ree.slug }} state={state === 'published' ? 'public' : state} settingsHref={`${base}/settings`} look="secondary" />
        {state === 'published' && (
          <Link href={`/r/${ree.slug}`} className={buttonClass('secondary', { small: true })}>
            <Icon name="globe" className="" />
            {t.rees.publicPage}
          </Link>
        )}
        {actions}
      </div>
      <div className="rhead-tabs">
        <LinkTabs
          label={t.reeSetup.tabs.label}
          toTop
          items={[
            { href: `${base}/knowledge`, label: tab('notebook', t.myRees.tabs.knowledge), current: active === 'knowledge' },
            { href: `${base}/settings`, label: tab('pen', t.reeSetup.tabs.settings), current: active === 'settings' },
            { href: `${base}/statistics`, label: tab('barChart', t.myRees.tabs.stats), current: active === 'statistics' },
            { href: `${base}/chat`, label: tab('msg', t.reeSetup.tabs.chat), current: active === 'chat' },
          ]}
        />
      </div>
    </header>
  );
}
