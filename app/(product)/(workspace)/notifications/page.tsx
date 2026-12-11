import type { Metadata } from 'next';
import { submissionClosed } from '@/lib/domain/kyc';
import { noticeGroup, noticePageSize } from '@/lib/domain/notice-groups';
import { currentUser } from '@/lib/http/session';
import { kycOverview } from '@/lib/services/kyc';
import { listNoticesIn } from '@/lib/services/notices';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { AccountPage } from '@/components/account/parts';
import { NoticesTab } from '@/components/settings/notices-tab';

/** What this page's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'account.notices', 'bounties.feeValue', 'bounties.gap', 'bounties.gapAdj', 'bounties.placesLeft',
  'notices', 'payouts.notices', 'roles.roles',
];

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.common.nav.notifications };
}

/** `/notifications` -- 通知 (v5): the in-app notices, newest first, 20 or 50 a page (`?size=`), all or one group (`?type=posts|money|account`); once a settings tab (`/settings?tab=notices` redirects here). */
export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [user, { t, locale }, query] = await Promise.all([currentUser(), serverMessages(), searchParams]);
  const group = noticeGroup(query.type);
  const asked = Number(query.page);
  const page = Number.isInteger(asked) && asked >= 1 ? asked : 1;
  const [list, identity] = await Promise.all([listNoticesIn(user!.id, group, page, noticePageSize(query.size)), kycOverview(user!.id)]);
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <AccountPage title={t.common.nav.notifications} lede={t.account.notices.lede} width="list">
        <NoticesTab
          items={list.items.map((item) => ({ ...item, readAt: item.readAt?.toISOString() ?? null, createdAt: item.createdAt.toISOString() }))}
          total={list.total}
          page={list.page}
          size={list.size}
          unread={list.unread}
          group={group}
          identityClosed={submissionClosed(identity)}
          now={Date.now()}
        />
      </AccountPage>
    </I18nScope>
  );
}
