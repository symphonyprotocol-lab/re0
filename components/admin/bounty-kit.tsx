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
 * The tabs over the console's 悬赏 pages (the mockup's adm-tabs). Only the
 * list is built; 盲测审核, 申诉 and 奖励发放 come in later phases and show
 * greyed until then.
 */
export function BountyTabs({ t }: { t: Messages }) {
  const b = t.consoleBounties;
  return (
    <ConsoleTabs
      label={b.tabsLabel}
      tabs={[
        { href: '/admin/bounties', label: b.tabs.list, active: true },
        { href: '/admin/bounties/review', label: b.tabs.review, active: false, disabled: true, title: b.tabSoon },
        { href: '/admin/bounties/appeals', label: b.tabs.appeals, active: false, disabled: true, title: b.tabSoon },
        { href: '/admin/bounties/payouts', label: b.tabs.payouts, active: false, disabled: true, title: b.tabSoon },
      ]}
    />
  );
}
