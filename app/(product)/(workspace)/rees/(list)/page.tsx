import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { FavoriteRees } from '@/components/my-rees/favorites';
import { MyBountiesView } from '@/components/my-rees/my-bounties';
import type { McpConnect } from '@/components/my-rees/mcp-dialog';
import { MyRees } from '@/components/my-rees/rees-list';
import { ReesHead, ReesTabs } from '@/components/my-rees/rees-page-head';
import { UI_ROOT } from '@/components/ui/kit/root';
import { serverMessages } from '@/i18n/server';
import { I18nScope } from '@/i18n/scope';
import { appBaseUrl } from '@/lib/http/cookies';
import { param } from '@/lib/domain/list';
import { favoriteReesHref, myReesQuery } from '@/lib/domain/my-rees';
import { currentUser } from '@/lib/http/session';
import { listApiKeys } from '@/lib/services/api-keys';
import { myReeFigures } from '@/lib/services/my-rees';
import { myBounties, myBountyCount } from '@/lib/services/my-bounties';
import { listFavoriteRees } from '@/lib/services/ree-favorites';
import { getDraft, listRees, reeTotals } from '@/lib/services/rees';
import '@/components/my-rees/my-rees.css';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.rees.title };
}

type Search = Record<string, string | string[] | undefined>;

/** What 用 Claude / Codex 创建 shows: the MCP address and the keys that still work. */
async function mcpConnect(userId: string): Promise<McpConnect> {
  const now = Date.now();
  const keys = (await listApiKeys(userId)).filter((key) => !key.revokedAt && (!key.expiresAt || key.expiresAt.getTime() > now));
  return {
    url: `${appBaseUrl()}/api/mcp`,
    keys: keys.map((key) => ({ id: key.id, name: key.name, tail: key.tail, lastUsedAt: key.lastUsedAt?.toISOString() ?? null })),
  };
}

/** `/rees`: the owner's Rees (`lib/domain/my-rees.ts` reads the address), or `?tab=favorites`, or `?tab=bounties` (我的悬赏). */
export default async function ReesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [user, search, { t, locale }] = await Promise.all([currentUser(), searchParams, serverMessages()]);
  if (!user) redirect('/login?returnTo=%2Frees');
  const query = myReesQuery(search);

  if (param(search, 'tab') === 'favorites') {
    const [result, totals, connect, bounties] = await Promise.all([listFavoriteRees(user.id, query.page), reeTotals(user.id), mcpConnect(user.id), myBountyCount(user.id)]);
    if (result.page !== query.page) redirect(favoriteReesHref(result.page));
    return (
      <I18nScope t={t} locale={locale} names={['knowledge', 'myBounties', 'reeCreate', 'keepPublic', 'reeSetup']}>
        <main className={`${UI_ROOT} ui-page is-glow`}>
          <div className="ui-page-in">
            <ReesHead t={t} connect={connect} />
            <ReesTabs t={t} created={totals.rees} favorites={result.total} bounties={bounties} current="favorites" />
            <FavoriteRees result={result} t={t} />
          </div>
        </main>
      </I18nScope>
    );
  }

  if (param(search, 'tab') === 'bounties') {
    const [mine, totals, favorites, connect] = await Promise.all([myBounties(user.id), reeTotals(user.id), listFavoriteRees(user.id, 1), mcpConnect(user.id)]);
    return (
      <I18nScope t={t} locale={locale} names={['knowledge', 'myBounties', 'reeCreate', 'keepPublic', 'reeSetup']}>
        <main className={`${UI_ROOT} ui-page is-glow`}>
          <div className="ui-page-in">
            <ReesHead t={t} connect={connect} />
            {/* v47: with no toolbar under them, the tabs sit on a rule (`.ptabs.left`). */}
            <div className="myr-tabs-rule">
              <ReesTabs t={t} created={totals.rees} favorites={favorites.total} bounties={mine.entries.length} current="bounties" />
            </div>
            <MyBountiesView data={mine} t={t} locale={locale} now={Date.now()} />
          </div>
        </main>
      </I18nScope>
    );
  }

  const [result, totals, figures, draft, favorites, connect, bounties] = await Promise.all([
    listRees(user.id, query),
    reeTotals(user.id),
    /* An official owner's income is only in the console (2.7). */
    myReeFigures(user.id, { withIncome: user.role !== 'official' }),
    getDraft(user.id),
    listFavoriteRees(user.id, 1),
    mcpConnect(user.id),
    myBountyCount(user.id),
  ]);
  return (
    <I18nScope t={t} locale={locale} names={['knowledge', 'myBounties', 'reeCreate', 'keepPublic', 'reeSetup']}>
      <main className={`${UI_ROOT} ui-page is-glow`}>
        <div className="ui-page-in">
          <ReesHead t={t} connect={connect} />
          <MyRees
            result={JSON.parse(JSON.stringify(result))}
            totals={totals}
            figures={figures}
            query={query}
            draft={draft && { name: draft.name, step: draft.step }}
            favorites={favorites.total}
            bounties={bounties}
            connect={connect}
          />
        </div>
      </main>
    </I18nScope>
  );
}
