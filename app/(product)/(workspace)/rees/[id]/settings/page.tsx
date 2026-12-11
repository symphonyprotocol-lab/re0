import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { currentUser } from '@/lib/http/session';
import { db } from '@/lib/infra/db';
import { ownedRee, reeSourceCount } from '@/lib/services/rees';
import { visitorAsksToday } from '@/lib/services/visitor-asks';
import { reeBounty } from '@/lib/services/my-bounties';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { ReeHeader } from '@/components/my-rees/ree-header';
import { ReeSettings } from '@/components/ree-form/ree-settings';
import { UI_ROOT } from '@/components/ui/kit/root';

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
    <I18nScope t={t} locale={locale} names={['myBounties', 'reeCreate', 'knowledge', 'keepPublic', 'bounties', 'rees', 'reeSetup', 'discover', 'share', 'content', 'myRees']}>
      <main className={`${UI_ROOT} ui-page is-glow`}>
        <div className="ui-page-in">
          <ReeSettings ree={JSON.parse(JSON.stringify(ree))} sources={sources} visitorAsksToday={visitorAsks} bounty={bounty} header={<ReeHeader ree={ree} active="settings" bounty={bounty} />} />
        </div>
      </main>
    </I18nScope>
  );
}
