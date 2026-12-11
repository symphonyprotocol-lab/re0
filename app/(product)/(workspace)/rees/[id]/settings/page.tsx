import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { currentUser } from '@/lib/http/session';
import { db } from '@/lib/infra/db';
import { ownedRee, reeSourceCount } from '@/lib/services/rees';
import { visitorAsksToday } from '@/lib/services/visitor-asks';
import { reeBounty } from '@/lib/services/my-bounties';
import { serverMessages } from '@/i18n/server';
import { I18nScope, type MessageEntry } from '@/i18n/scope';
import { ReeHeader } from '@/components/my-rees/ree-header';
import { ReeSettings } from '@/components/ree-form/ree-settings';
import { UI_ROOT } from '@/components/ui/kit/root';

/** What this page's client code reads (i18n/scope.tsx). */
const MESSAGES: readonly MessageEntry[] = [
  'bounties.subjects', 'common.colors', 'discover.settings', 'keepPublic', 'myBounties.badge',
  'myBounties.browse', 'myBounties.empty', 'myBounties.failedLeft', 'myBounties.foot',
  'myBounties.noSnap', 'myBounties.result', 'myBounties.runs', 'myBounties.snap',
  'myBounties.stats', 'myRees.settings', 'reeCreate.after', 'reeCreate.check', 'reeCreate.optional',
  'reeCreate.wizard', 'reeSetup.page', 'reeSetup.shareStyle', 'reeSetup.visitorAsks',
  'rees.filters', 'rees.publication', 'rees.status',
];

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.reeSetup.tabs.settings };
}

export default async function ReeSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const user = (await currentUser())!;
  const ree = await ownedRee(db(), user.id, (await params).id);
  if (!ree) notFound();
  const [sources, visitorAsks, bounty] = await Promise.all([reeSourceCount(ree.id), visitorAsksToday(ree.id), reeBounty(ree.id)]);
  const { t, locale } = await serverMessages();
  return (
    <I18nScope t={t} locale={locale} names={MESSAGES}>
      <main className={`${UI_ROOT} ui-page is-glow`}>
        <div className="ui-page-in">
          <ReeSettings ree={JSON.parse(JSON.stringify(ree))} sources={sources} visitorAsksToday={visitorAsks} bounty={bounty} header={<ReeHeader ree={ree} active="settings" bounty={bounty} />} />
        </div>
      </main>
    </I18nScope>
  );
}
