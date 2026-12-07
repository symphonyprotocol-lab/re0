import type { Messages } from '@/i18n';
import { formatShortDate } from '@/i18n/format';
import { ConsoleTabs } from '@/components/admin/console-topbar';
import type { BountyStatus, RunStatus } from '@/lib/domain/bounty';
import './cn-bounties.css';

/** The badge of each bounty status (the mockup's admin-list). */
export const BOUNTY_STATUS_TONES: Record<BountyStatus, 'ok' | 'warn' | 'mute' | 'err'> = {
  draft: 'mute',
  live: 'ok',
  paused: 'warn',
  full: 'warn',
  ended: 'mute',
  cancelled: 'mute',
};

/** The badge of each blind-test status. */
export const RUN_STATUS_TONES: Record<RunStatus, 'ok' | 'warn' | 'mute' | 'err' | 'info'> = {
  queued: 'mute',
  running: 'info',
  grading: 'info',
  passed: 'ok',
  failed: 'warn',
  error: 'err',
  cancelled: 'mute',
};

/**
 * A deadline day (`YYYY-MM-DD`, UTC+8) as the mockup writes it: 「1 月 15 日」/
 * "15 Jan". A deadline is near, so the year shows only when the day is more
 * than about ten months away (or as long ago).
 */
export function deadlineLabel(day: string, locale: 'zh' | 'en', now = Date.now()): string {
  const at = new Date(`${day}T12:00:00+08:00`);
  return formatShortDate(at, Math.abs(at.getTime() - now) < 300 * 86_400_000 ? at.getTime() : now, locale);
}

/**
 * The tabs over the console's 悬赏 pages (the mockup's adm-tabs): the list,
 * 盲测审核, 申诉 and 奖励发放, the last three with how many wait there when
 * the page passes `counts`.
 */
export function BountyTabs({ t, active = 'list', counts }: { t: Messages; active?: 'list' | 'review' | 'appeals' | 'payouts'; counts?: { review: number; appeals: number; payouts: number } }) {
  const b = t.consoleBounties;
  return (
    <ConsoleTabs
      label={b.tabsLabel}
      tabs={[
        { href: '/admin/bounties', label: b.tabs.list, active: active === 'list' },
        { href: '/admin/bounties/review', label: b.tabs.review, active: active === 'review', count: counts?.review },
        { href: '/admin/bounties/appeals', label: b.tabs.appeals, active: active === 'appeals', count: counts?.appeals },
        { href: '/admin/bounties/payouts', label: b.tabs.payouts, active: active === 'payouts', count: counts?.payouts },
      ]}
    />
  );
}

/** A bounty's title in this language, else the other one. */
export function bountyTitle(title: { zh: string; en: string }, locale: 'zh' | 'en'): string {
  return title[locale] || title[locale === 'zh' ? 'en' : 'zh'];
}
