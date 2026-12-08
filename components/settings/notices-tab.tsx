'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/client/upload';
import { formatCentsUsd, formatCreditsUsd } from '@/lib/domain/payouts';
import type { Messages } from '@/i18n';
import { useI18n } from '@/i18n/client';
import { fill, formatDateTime, formatNumber, formatRelative, formatShortDate, plural } from '@/i18n/format';
import { momentWords } from '@/components/bounties/words';
import type { Locale } from '@/i18n/locale';
import { NOTICE_PAGE_SIZES } from '@/lib/constants';
import { groupOfNotice, NOTICE_GROUPS, noticesHref, type NoticeGroup } from '@/lib/domain/notice-groups';
import { Icon, type IconName } from '@/components/ui/icons';
import { ListPager } from '@/components/ui/kit/list-pager';
import { Button, buttonClass, StateCard } from '@/components/ui/kit/parts';

export interface NoticeItem {
  id: string;
  kind: string;
  text: string;
  params: Record<string, string | number | null>;
  refId: string | null;
  readAt: string | null;
  createdAt: string;
}

/** The icon's tint by group (v47 `.g-money .ni`, `.g-bounty .ni`); the rest stay grey. */
const TINT: Partial<Record<NoticeGroup, string>> = { money: ' is-done', bounty: ' is-warn' };

const ROLES = ['normal', 'verified', 'official'] as const;
const roleName = (t: Messages, value: unknown) => ((ROLES as readonly unknown[]).includes(value) ? t.roles.roles[value as (typeof ROLES)[number]] : String(value ?? ''));

/** One notice in the reader's language, from its kind and params; the administrator's words follow it. */
function describe(t: Messages, locale: Locale, notice: NoticeItem, identityClosed: boolean, now: number): { line: string; icon: IconName; href: string | null; action: string | null; reason: string | null; more?: { href: string; action: string } } {
  const l = t.notices.lines;
  const o = t.notices.open;
  const p = notice.params;
  const reason = notice.text || null;
  const reeId = typeof p.reeId === 'string' ? p.reeId : notice.refId;
  switch (notice.kind) {
    case 'takedown':
      /* A bounty winner taken down for a violation: what of the reward was taken back (§10.1, O16). */
      if (p.bountyClawback !== undefined && p.bountyClawback !== null) {
        const bounty = String((locale === 'zh' ? p.titleZh : p.titleEn) ?? p.titleZh ?? '');
        const amount = Number(p.bountyClawback) || 0;
        const why = (reason ?? '').trim().replace(/[。．.!！]+$/u, '');
        const line = [
          fill(l.takedownViolation, { ree: String(p.ree ?? ''), reason: why }),
          amount > 0 ? fill(l.takedownClawback, { bounty, amount: formatNumber(amount, locale) }) : fill(l.takedownNothing, { bounty }),
          l.takedownBanned,
          Number(p.payoutRejected) === 1 ? l.takedownPayout : '',
        ].filter(Boolean).join(locale === 'zh' ? '' : ' ');
        /* v47: to the balance the reward left, and to the terms that say why. */
        return { line, icon: 'lock', href: '/settings?tab=balance', action: o.billing, reason: null, more: { href: '/legal/bounties', action: o.bountyTerms } };
      }
    // falls through
    case 'restore':
      return {
        line: fill(notice.kind === 'takedown' ? l.takedown : l.restore, { ree: String(p.ree ?? '') }),
        icon: notice.kind === 'takedown' ? 'lock' : 'globe',
        href: reeId ? `/rees/${reeId}/settings` : null,
        action: o.ree,
        reason,
      };
    case 'credits_adjust': {
      const delta = Number(p.delta) || 0;
      const bucket = p.bucket === 'plan' ? t.notices.buckets.plan : t.notices.buckets.pack;
      return {
        line: fill(delta >= 0 ? l.creditsAdd : l.creditsDeduct, { n: formatNumber(Math.abs(delta), locale), bucket }),
        icon: 'layers',
        href: '/settings?tab=balance',
        action: o.billing,
        reason,
      };
    }
    case 'verification': {
      const approved = p.decision === 'approved';
      return {
        line: approved ? l.approved : l.rejected,
        icon: 'shield',
        href: '/settings?tab=role',
        action: o.role,
        reason: notice.text || null,
      };
    }
    case 'role':
      return { line: fill(l.role, { from: roleName(t, p.from), to: roleName(t, p.to) }), icon: 'shield', href: '/settings?tab=role', action: o.role, reason };
    case 'kyc': {
      /* Step 6: an identity decision or a re-verification request. */
      const k = t.payouts.notices;
      const line = p.decision === 'verified' ? k.verified : p.decision === 'rejected' ? (identityClosed ? k.rejectedClosed : k.rejected) : p.decision === 'reset' ? (identityClosed ? k.resetClosed : k.reset) : l.kyc;
      return { line, icon: 'shield', href: p.decision === 'verified' ? '/settings?tab=payouts' : '/settings/identity', action: p.decision === 'verified' ? o.billing : k.identity, reason };
    }
    case 'payout': {
      /* Step 6: a payout approved, rejected, paid or failed. */
      const k = t.payouts.notices;
      const usd = formatCreditsUsd(Number(p.credits) || 0);
      const paid = formatCentsUsd(Number(p.paidCents) || 0);
      const line =
        p.status === 'approved'
          ? fill(k.approved, { usd })
          : p.status === 'rejected'
            ? fill(p.bountyBanned ? k.payoutBanned : k.payoutRejected, { usd })
            : p.status === 'paid'
              ? fill(k.paid, { paid })
              : p.status === 'failed'
                ? fill(p.bountyBanned ? k.failedBanned : p.rewardClawedBack ? k.failedClawedBack : k.failed, { usd })
                : l.payout;
      return { line, icon: 'wallet', href: '/settings?tab=payouts', action: o.billing, reason };
    }
    case 'post_answered':
      /* v5: Rees answered one of the reader's public posts. */
      return {
        line: fill(plural(Number(p.answers) || 0, l.postAnswered), { question: String(p.question ?? ''), n: formatNumber(Number(p.answers) || 0, locale) }),
        icon: 'chat',
        href: notice.refId ? `/p/${notice.refId}` : null,
        action: o.post,
        reason: null,
      };
    case 'post_quoted':
      /* Someone quoted one of the reader's public posts in a post of their own ("引用提问"). */
      return { line: Number(p.count) > 1 ? fill(l.postQuotedMany, { question: String(p.question ?? ''), n: formatNumber(Number(p.count), locale) }) : fill(l.postQuoted, { question: String(p.question ?? '') }), icon: 'chat', href: notice.refId ? `/p/${notice.refId}` : null, action: o.post, reason: null };
    case 'post_paid_requests':
      /* Paid Rees wait for the reader to agree before answering their post (2026-11-19), or their follow-up (追问, `followup` set). */
      return {
        line: fill(plural(Number(p.n) || 0, p.followup ? l.followupPaidRequests : l.postPaidRequests), { question: String(p.question ?? ''), n: formatNumber(Number(p.n) || 0, locale) }),
        icon: 'chat',
        href: notice.refId ? `/p/${notice.refId}${p.followup ? `#f-${String(p.followup)}` : ''}` : null,
        action: o.post,
        reason: null,
      };
    case 'post_followup':
      /* Someone asked on under the reader's post (追问); folded per post within the hour. */
      return {
        line: Number(p.count) > 1 ? fill(l.postFollowupMany, { question: String(p.question ?? ''), n: formatNumber(Number(p.count), locale) }) : fill(l.postFollowup, { question: String(p.question ?? '') }),
        icon: 'chat',
        href: notice.refId ? `/p/${notice.refId}${p.followup ? `#f-${String(p.followup)}` : ''}` : null,
        action: o.post,
        reason: null,
      };
    case 'followup_answered':
      /* Rees answered the reader's follow-up. */
      return {
        line: fill(plural(Number(p.answers) || 0, l.followupAnswered), { question: String(p.question ?? ''), n: formatNumber(Number(p.answers) || 0, locale) }),
        icon: 'chat',
        href: notice.refId ? `/p/${notice.refId}${p.followup ? `#f-${String(p.followup)}` : ''}` : null,
        action: o.post,
        reason: null,
      };
    case 'post_ai_answer':
      /* No Ree answered the reader's post (or their follow-up, `followup` set): the AI gave them a general answer only they see. */
      return {
        line: fill(p.followup ? l.followupAiAnswer : l.postAiAnswer, { question: String(p.question ?? '') }),
        icon: 'sparkle',
        href: notice.refId ? `/p/${notice.refId}${p.followup ? `#f-${String(p.followup)}` : '#ai-answer'}` : null,
        action: o.post,
        reason: null,
      };
    case 'post_ree_offer':
      /* Another Ree's owner offered it to answer the reader's post (我的 Ree 能答): nothing is charged until they agree. */
      return { line: fill(l.postReeOffer, { question: String(p.question ?? ''), ree: String(p.ree ?? '') }), icon: 'chat', href: notice.refId ? `/p/${notice.refId}` : null, action: o.post, reason: null };
    case 'post_follow_answered':
      /* The first Ree answer to a post the reader followed ("有答案时通知我"); once per post. */
      return { line: fill(l.postFollowAnswered, { question: String(p.question ?? ''), ree: String(p.ree ?? '') }), icon: 'bell', href: notice.refId ? `/p/${notice.refId}#answers` : null, action: o.post, reason: null };
    case 'visitor_ask_paused':
      /* Visitors could not ask the reader's Ree on its share page today: the balance cannot cover one answer's base fee (once a day per Ree). */
      return {
        line: fill(l.visitorAskPaused, { ree: String(p.ree ?? ''), fee: formatNumber(Number(p.fee) || 0, locale) }),
        icon: 'layers',
        href: '/settings?tab=balance',
        action: o.topUp,
        reason: null,
        more: reeId ? { href: `/rees/${reeId}/settings#visitor-asks`, action: o.visitorAsks } : undefined,
      };
    case 'bounty_awarded':
    case 'bounty_rejected': {
      /* Bounties (docs/design/bounties.md §10.1): `bounty` is the bounty's id; its page redirects to the slug. */
      const bounty = String((locale === 'zh' ? p.titleZh : p.titleEn) ?? p.titleZh ?? '');
      const href = typeof p.bounty === 'string' ? `/bounties/${p.bounty}` : null;
      if (notice.kind === 'bounty_awarded') {
        return { line: fill(l.bountyAwarded, { bounty, reward: formatNumber(Number(p.reward) || 0, locale), minimum: formatNumber(Number(p.minimum) || 0, locale) }), icon: 'trophy', href, action: o.bounty, reason: null, more: { href: '/settings?tab=balance', action: o.billing } };
      }
      const key = String(p.reason ?? 'review') as keyof typeof l.bountyRejectedWhy;
      /* An admin's rejection gives their words; one re0 applied names the rule. */
      const why = key === 'review' && reason ? reason.trim().replace(/[。．.!！]+$/u, '') : (l.bountyRejectedWhy[key] ?? l.bountyRejectedWhy.review);
      return { line: fill(l.bountyRejected, { ree: String(p.ree ?? ''), bounty, reason: why }), icon: 'trophy', href, action: o.bounty, reason: null };
    }
    case 'bounty_run_passed':
    case 'bounty_run_failed':
    case 'bounty_run_error':
    case 'bounty_appeal_decided':
    case 'bounty_cooldown_over': {
      const bounty = String((locale === 'zh' ? p.titleZh : p.titleEn) ?? p.titleZh ?? '');
      const href = typeof p.bounty === 'string' ? `/bounties/${p.bounty}` : null;
      const n = (value: unknown) => formatNumber(Number(value) || 0, locale);
      const ree = String(p.ree ?? '');
      /* Icons and links as v47's notices: a pass wears the trophy; a failure with runs left asks to try again; a cooldown over sends back to the bounty. */
      const base = { icon: 'trophy' as IconName, href, action: o.viewBounty, reason: null };
      switch (notice.kind) {
        case 'bounty_run_passed':
          return { ...base, line: Number(p.public) === 1 || typeof p.until !== 'string' ? fill(l.bountyRunPassed, { ree, bounty }) : fill(l.bountyRunPassedPrivate, { ree, bounty, date: formatShortDate(p.until, now, locale) }) };
        case 'bounty_run_failed': {
          const left = Number(p.left) || 0;
          const counts = { ree, bounty, score: n(p.score), n: n(p.passed), total: n(p.total), left: n(left) };
          const line = left === 0 ? fill(l.bountyRunFailedLast, counts) : typeof p.after === 'string' ? fill(plural(left, l.bountyRunFailed), { ...counts, time: momentWords(p.after, now, locale) }) : fill(plural(left, l.bountyRunFailedNow), counts);
          return { ...base, icon: 'close', line, action: left > 0 ? o.retry : o.viewBounty };
        }
        case 'bounty_run_error':
          return { ...base, icon: 'alert', line: fill(l.bountyRunError, { fee: n(p.fee) }) };
        case 'bounty_appeal_decided': {
          const outcome = l.bountyAppealOutcome[String(p.outcome) as keyof typeof l.bountyAppealOutcome] ?? l.bountyAppealOutcome.upheld;
          /* v47: the admin's note reads on in the line itself (「撤销驳回。核对后，……」). */
          const note = (reason ?? '').trim();
          const line = fill(l.bountyAppealDecided, { bounty, outcome });
          return { ...base, icon: p.outcome === 'upheld' ? 'info' : 'check', line: note ? `${line}${locale === 'zh' ? '' : ' '}${note}` : line };
        }
        default:
          return { ...base, icon: 'clock', line: fill(l.bountyCooldownOver, { bounty, ree, left: n(p.left), fee: n(p.fee) }), action: o.goBounty };
      }
    }
    case 'chats_removal':
      /* Once, by migration 0067: private conversations became private posts, and the old ones go a week later. */
      return { line: l.chatsRemoval, icon: 'info', href: '/me/posts?tab=private', action: o.privatePosts, reason: null };
    default:
      return { line: l.other, icon: 'info', href: null, action: null, reason };
  }
}

/**
 * `/notifications` (8.2 "通知"; a settings tab until v5): newest first, 20 a page. Opening the
 * page marks everything read, whichever group is shown, and refreshes it so the bell's count
 * clears; the dots of this visit stay on the rows that were new.
 * `identityClosed`: the reader would have to submit identity details but
 * submissions are closed, so those notices do not ask them to.
 */
export function NoticesTab({ items, total, page, size, unread, group = 'all', identityClosed = false, now }: { items: NoticeItem[]; total: number; page: number; size: number; unread: number; group?: NoticeGroup; identityClosed?: boolean; now: number }) {
  const { t, locale } = useI18n();
  const nt = t.notices;
  const words = t.account.notices;
  const router = useRouter();
  const [fresh, setFresh] = useState(() => new Set(items.filter((item) => !item.readAt).map((item) => item.id)));
  const [busy, setBusy] = useState(false);
  const marked = useRef(false);

  const markAll = async () => {
    setBusy(true);
    const result = await api('/api/account/notices', { method: 'POST', json: { all: true } }).catch(() => null);
    setBusy(false);
    if (result?.ok) router.refresh();
  };

  useEffect(() => {
    /* Once per visit: the refresh that follows brings `unread` down to 0. */
    if (marked.current || unread === 0) return;
    marked.current = true;
    api('/api/account/notices', { method: 'POST', json: { all: true } })
      .then((result) => result.ok && router.refresh())
      .catch(() => undefined);
  }, [unread, router]);

  useEffect(() => {
    /* A new page of the list: its unread rows are this visit's new ones. */
    setFresh((current) => {
      const next = new Set(current);
      for (const item of items) if (!item.readAt) next.add(item.id);
      return next;
    });
  }, [items]);

  return (
    <>
      <div className="acct-notice-bar">
        <nav className="acct-chips" aria-label={words.filter}>
          {NOTICE_GROUPS.map((key) => (
            <Link key={key} href={noticesHref(key, 1, size)} className="ui-chip" aria-current={key === group ? 'page' : undefined} scroll={false}>
              {words.groups[key]}
            </Link>
          ))}
        </nav>
        <Button
          small
          icon="check"
          busy={busy}
          disabled={unread === 0 && fresh.size === 0}
          onClick={() => {
            setFresh(new Set());
            void markAll();
          }}
        >
          {nt.markAll}
        </Button>
      </div>
      {items.length === 0 ? (
        group === 'all' ? (
          <StateCard icon="bell" title={nt.empty} body={nt.emptyBody} />
        ) : (
          <StateCard icon="bell" title={words.emptyGroup} body={words.emptyGroupBody} actions={<Link href={noticesHref('all')} className={buttonClass('secondary')}>{words.showAll}</Link>} />
        )
      ) : (
        <ul className="acct-notices">
          {items.map((item) => {
            const notice = describe(t, locale, item, identityClosed, now);
            const isNew = fresh.has(item.id);
            return (
              <li key={item.id} className={isNew ? 'is-new' : undefined}>
                <span className={`acct-row-icon${TINT[groupOfNotice(item) ?? 'all'] ?? ''}`}>
                  <Icon name={notice.icon} className="" />
                </span>
                <div className="acct-row-text">
                  <p className="acct-notice-line">
                    {isNew && <span className="ui-sr">{nt.unread} </span>}
                    {notice.line}
                  </p>
                  {notice.reason && (
                    <p className="acct-notice-note acct-pre">
                      <b>{nt.noteLabel}</b> {notice.reason}
                    </p>
                  )}
                  <div className="acct-notice-meta">
                    <time dateTime={item.createdAt} title={formatDateTime(item.createdAt, locale)}>
                      {formatRelative(item.createdAt, now, locale, t.discover.public.qa.justNow)}
                    </time>
                    {notice.href && notice.action && (
                      <Link href={notice.href} className="ui-link">
                        {notice.action}
                      </Link>
                    )}
                    {notice.more && (
                      <Link href={notice.more.href} className="ui-link">
                        {notice.more.action}
                      </Link>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {items.length > 0 && (
        <ListPager
          page={page}
          size={size}
          total={total}
          sizes={NOTICE_PAGE_SIZES}
          sizeLabel={`${t.common.nav.notifications} · ${t.common.pager.perPage}`}
          pageHref={(value) => noticesHref(group, value, size)}
          onSize={(value) => router.push(noticesHref(group, 1, value), { scroll: false })}
        />
      )}
    </>
  );
}
