import type { NoticeKind } from '@/db/schema';
import { NOTICE_PAGE_SIZE, NOTICE_PAGE_SIZES } from '@/lib/constants';

/** The notifications page's filter (v45). `all` has no list of its own: it also holds any kind added later. */
export const NOTICE_GROUPS = ['all', 'posts', 'bounty', 'money', 'account'] as const;
export type NoticeGroup = (typeof NOTICE_GROUPS)[number];

/** Every kind is in exactly one group; a new kind does not compile until it is given one. */
const GROUP_OF: Record<NoticeKind, Exclude<NoticeGroup, 'all'>> = {
  post_answered: 'posts',
  post_quoted: 'posts',
  post_paid_requests: 'posts',
  post_followup: 'posts',
  followup_answered: 'posts',
  post_ai_answer: 'posts',
  post_follow_answered: 'posts',
  post_ree_offer: 'posts',
  chats_removal: 'posts',
  bounty_run_passed: 'bounty',
  bounty_run_failed: 'bounty',
  bounty_run_error: 'bounty',
  bounty_awarded: 'bounty',
  bounty_rejected: 'bounty',
  bounty_appeal_decided: 'bounty',
  bounty_cooldown_over: 'bounty',
  credits_adjust: 'money',
  payout: 'money',
  payout_destination: 'money',
  visitor_ask_paused: 'money',
  kyc: 'account',
  role: 'account',
  verification: 'account',
  takedown: 'account',
  restore: 'account',
};

/** `?type=`; anything else is all of them. */
export function noticeGroup(value: unknown): NoticeGroup {
  return (NOTICE_GROUPS as readonly unknown[]).includes(value) ? (value as NoticeGroup) : 'all';
}

/** 每页 from the address (`?size=`): one of the sizes offered, else 20. */
export function noticePageSize(value: unknown): number {
  const size = Number(value);
  return (NOTICE_PAGE_SIZES as readonly number[]).includes(size) ? size : NOTICE_PAGE_SIZE;
}

export function kindsIn(group: Exclude<NoticeGroup, 'all'>): NoticeKind[] {
  return (Object.keys(GROUP_OF) as NoticeKind[]).filter((kind) => GROUP_OF[kind] === group);
}

/** The group a stored kind is in; null for one this version does not know. */
export function groupOf(kind: string): Exclude<NoticeGroup, 'all'> | null {
  return Object.hasOwn(GROUP_OF, kind) ? GROUP_OF[kind as NoticeKind] : null;
}

/** A takedown that took a bounty reward back (§10.1, O16) is about the bounty: v47 lists it under 悬赏, not 账号. */
export function isBountyTakedown(notice: { kind: string; params: unknown }): boolean {
  const params = notice.params as Record<string, unknown> | null;
  return notice.kind === 'takedown' && typeof params === 'object' && params !== null && params.bountyClawback !== undefined && params.bountyClawback !== null;
}

/** The group a stored notice is in: its kind's, except a bounty takedown's. */
export function groupOfNotice(notice: { kind: string; params: unknown }): Exclude<NoticeGroup, 'all'> | null {
  return isBountyTakedown(notice) ? 'bounty' : groupOf(notice.kind);
}

/** The page's address: the first page of everything, 20 a page, is plain `/notifications`. */
export function noticesHref(group: NoticeGroup, page = 1, size: number = NOTICE_PAGE_SIZE): string {
  const query = new URLSearchParams();
  if (group !== 'all') query.set('type', group);
  if (page > 1) query.set('page', String(page));
  if (size !== NOTICE_PAGE_SIZE) query.set('size', String(size));
  return query.size ? `/notifications?${query}` : '/notifications';
}
