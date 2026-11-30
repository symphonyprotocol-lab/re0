import type { ReactNode } from 'react';
import type { SessionUser } from '@/lib/services/auth';
import { shellBilling } from '@/lib/services/billing';
import { unreadNotices } from '@/lib/services/notices';
import { reeCount } from '@/lib/services/rees';
import { activitiesIndicator } from '@/lib/services/task-rewards';
import { SiteFrame } from '@/components/shell/site-frame';

/** The site's frame for a signed-in user, with what its header shows; it stays mounted from page to page. */
export async function WorkspaceFrame({ user, children }: { user: SessionUser; children: ReactNode }) {
  const [billing, count, unread, activities] = await Promise.all([
    shellBilling(user.id),
    reeCount(user.id),
    unreadNotices(user.id),
    /* One indexed query, in parallel with the others: whether 活动 shows, and its dot. */
    activitiesIndicator(user.id),
  ]);
  return (
    <SiteFrame
      user={{ id: user.id, name: user.name, avatar: user.avatarBlob, balance: billing.balance, welcome: billing.welcome, debt: billing.debt, plan: billing.plan, reeCount: count, unreadNotices: unread, activities }}
    >
      {children}
    </SiteFrame>
  );
}
