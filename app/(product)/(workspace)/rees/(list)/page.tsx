import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { FavoriteRees } from '@/components/my-rees/favorites';
import { MyRees } from '@/components/my-rees/rees-list';
import { ReesHead, ReesTabs } from '@/components/my-rees/rees-page-head';
import { UI_ROOT } from '@/components/ui/kit/root';
import { serverMessages } from '@/i18n/server';
import { param } from '@/lib/domain/list';
import { favoriteReesHref, myReesQuery } from '@/lib/domain/my-rees';
import { currentUser } from '@/lib/http/session';
import { myReeFigures } from '@/lib/services/my-rees';
import { listFavoriteRees } from '@/lib/services/ree-favorites';
import { getDraft, listRees, reeTotals } from '@/lib/services/rees';
import '@/components/my-rees/my-rees.css';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.rees.title };
}

type Search = Record<string, string | string[] | undefined>;

/** `/rees`: the owner's Rees (`lib/domain/my-rees.ts` reads the address), or `?tab=favorites`. */
export default async function ReesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [user, search, { t }] = await Promise.all([currentUser(), searchParams, serverMessages()]);
  if (!user) redirect('/login?returnTo=%2Frees');
  const query = myReesQuery(search);

  if (param(search, 'tab') === 'favorites') {
    const [result, totals] = await Promise.all([listFavoriteRees(user.id, query.page), reeTotals(user.id)]);
    if (result.page !== query.page) redirect(favoriteReesHref(result.page));
    return (
      <main className={`${UI_ROOT} ui-page`}>
        <div className="ui-page-in">
          <ReesHead t={t} lede={t.myRees.lede} />
          <ReesTabs t={t} created={totals.rees} favorites={result.total} current="favorites" />
          <FavoriteRees result={result} t={t} />
        </div>
      </main>
    );
  }

  const [result, totals, figures, draft] = await Promise.all([
    listRees(user.id, query),
    reeTotals(user.id),
    /* An official owner's income is only in the console (2.7). */
    myReeFigures(user.id, { withIncome: user.role !== 'official' }),
    getDraft(user.id),
  ]);
  return (
    <main className={`${UI_ROOT} ui-page`}>
      <div className="ui-page-in">
        <ReesHead t={t} lede={t.myRees.lede} />
        <MyRees result={JSON.parse(JSON.stringify(result))} totals={totals} figures={figures} query={query} draft={draft && { name: draft.name, step: draft.step }} />
      </div>
    </main>
  );
}
