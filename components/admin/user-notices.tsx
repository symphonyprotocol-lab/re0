/**
 * 最近通知 on the console's user page: the in-app notices this user was
 * sent, newest first, worded as the user reads them (a server-side twin of
 * the settings notices tab's lines, without its links).
 */
import { formatCentsUsd, formatCreditsUsd } from '@/lib/domain/payouts';
import type { NoticeRow } from '@/lib/services/notices';
import type { Locale, Messages } from '@/i18n';
import { fill, formatNumber } from '@/i18n/format';
import { shortTime } from '@/components/admin/payout-kit';
import { describeNotice, type NoticeItem } from '@/components/settings/notice-lines';
import { Badge } from '@/components/ui/kit/parts';
import { DataTable, Panel, RowTitle } from '@/components/ui/kit/records';

const ROLES = ['normal', 'verified', 'official'] as const;

function roleName(t: Messages, value: unknown): string {
  return (ROLES as readonly unknown[]).includes(value) ? t.roles.roles[value as (typeof ROLES)[number]] : String(value ?? '');
}

function noticeLine(t: Messages, locale: Locale, notice: NoticeRow): { line: string; reason: string | null } {
  const l = t.notices.lines;
  const p = notice.params;
  const reason = notice.text ? fill(t.notices.reason, { text: notice.text }) : null;
  switch (notice.kind) {
    case 'takedown':
    case 'restore':
      return { line: fill(notice.kind === 'takedown' ? l.takedown : l.restore, { ree: String(p.ree ?? '') }), reason };
    case 'credits_adjust': {
      const delta = Number(p.delta) || 0;
      const bucket = p.bucket === 'plan' ? t.notices.buckets.plan : t.notices.buckets.pack;
      return { line: fill(delta >= 0 ? l.creditsAdd : l.creditsDeduct, { n: formatNumber(Math.abs(delta), locale), bucket }), reason };
    }
    case 'verification': {
      const approved = p.decision === 'approved';
      return { line: approved ? l.approved : l.rejected, reason: notice.text ? fill(approved ? t.notices.note : t.notices.reason, { text: notice.text }) : null };
    }
    case 'role':
      return { line: fill(l.role, { from: roleName(t, p.from), to: roleName(t, p.to) }), reason };
    case 'kyc': {
      const k = t.payouts.notices;
      return { line: p.decision === 'verified' ? k.verified : p.decision === 'rejected' ? k.rejected : p.decision === 'reset' ? k.reset : l.kyc, reason };
    }
    case 'payout': {
      const k = t.payouts.notices;
      const usd = formatCreditsUsd(Number(p.credits) || 0);
      const line =
        p.status === 'approved'
          ? fill(k.approved, { usd })
          : p.status === 'rejected'
            ? fill(k.payoutRejected, { usd })
            : p.status === 'paid'
              ? fill(k.paid, { paid: formatCentsUsd(Number(p.paidCents) || 0) })
              : p.status === 'failed'
                ? fill(k.failed, { usd })
                : l.payout;
      return { line, reason };
    }
    default:
      // Every other kind reads exactly as the user's own notices list words it.
      return { line: describeNotice(t, locale, { ...notice, params: notice.params as NoticeItem['params'], readAt: notice.readAt?.toISOString() ?? null, createdAt: notice.createdAt.toISOString() }, false, Date.now()).line, reason };
  }
}

/** 最近通知 (the mockup's user state): each notice as the user reads it, with its reason, day and whether it was read. */
export function UserNotices({ t, locale, items, total }: { t: Messages; locale: Locale; items: NoticeRow[]; total: number }) {
  const s = t.consoleUsers.detail.summary;
  if (!items.length) return null;
  return (
    <Panel title={s.notices}>
      <DataTable
        label={s.notices}
        columns={[{ label: s.noticeColumns.notice, width: 2 }, { label: s.noticeColumns.time, width: 0.7 }, { label: s.noticeColumns.status, width: 0.7 }]}
        rows={items.map((notice) => {
          const { line, reason } = noticeLine(t, locale, notice);
          return [<RowTitle key="line" sub={reason ?? undefined}>{line}</RowTitle>, shortTime(notice.createdAt).slice(0, -6), <Badge key="read" tone={notice.readAt ? undefined : 'info'}>{notice.readAt ? s.read : s.unread}</Badge>];
        })}
        more={total > items.length ? fill(s.noticesMore, { total: formatNumber(total, locale), n: formatNumber(items.length, locale) }) : undefined}
      />
    </Panel>
  );
}
