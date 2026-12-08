'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ReesHead, ReesTabs } from '@/components/my-rees/rees-page-head';
import { ReesTools } from '@/components/my-rees/rees-tools';
import { useNavigationRouter, useRouteLoading } from '@/components/shell/navigation-provider';
import { Icon } from '@/components/ui/icons';
import { TileGrid, TileSkeleton } from '@/components/ui/kit/discover';
import { Button, StateCard } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import { StatSkeleton, StatTiles } from '@/components/ui/kit/stat-tiles';
import { useI18n } from '@/i18n/client';
import { myReesHref, myReesQuery, type MyReesQuery } from '@/lib/domain/my-rees';
import '@/components/my-rees/my-rees.css';

/**
 * The head, the figures, the tabs and the filter bar above what is loading or failed, as the
 * mock-up's `mine-mload` / `mine-merr` keep them. The figures have no values yet: a shimmer while
 * loading, a dash when the page failed. The bar works: a filter asks for the page again.
 */
function Frame({ figure, children }: { figure: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  const my = t.myRees;
  const router = useNavigationRouter();
  /* Read from the address after the first paint: useSearchParams here would drop this fallback for an outer one. */
  const [query, setQuery] = useState(() => myReesQuery({}));
  useEffect(() => setQuery(myReesQuery(Object.fromEntries(new URLSearchParams(window.location.search)))), []);
  const go = (changes: Partial<MyReesQuery>) => router.push(myReesHref({ ...query, ...changes }), { scroll: false });
  const stats = [my.figures.published, my.figures.week, my.figures.income, my.figures.sources].map((label) => ({ value: figure, label }));
  return (
    <main className={`${UI_ROOT} ui-page is-glow`}>
      <div className="ui-page-in">
        <ReesHead t={t} connect={null} />
        <StatTiles label={my.figures.label} items={stats} />
        <section className="ui-sticky myr-bar" aria-label={t.rees.toolbar}>
          <div className="myr-bar-tabs">
            <ReesTabs t={t} current="created" />
          </div>
          <ReesTools query={query} go={go} />
        </section>
        {children}
      </div>
    </main>
  );
}

/** `/rees` while it loads: three tiles' shapes (mock-up `mine-mload`). */
export function ReesListLoading() {
  useRouteLoading();
  const { t } = useI18n();
  return (
    <Frame figure={<StatSkeleton />}>
      <span className="ui-sr" role="status">
        {t.common.actions.loading}
      </span>
      <TileGrid busy>
        <TileSkeleton />
        <TileSkeleton />
        <TileSkeleton />
      </TileGrid>
    </Frame>
  );
}

/** `/rees` could not be read (mock-up `mine-merr`): 重试 asks the server again. */
export function ReesListError({ reset }: { reset: () => void }) {
  const { t } = useI18n();
  const f = t.myRees.loadFailed;
  return (
    <Frame figure="—">
      <StateCard
        error
        icon="alert"
        title={f.title}
        body={f.body}
        actions={
          <Button look="primary" small onClick={reset}>
            <Icon name="refresh" className="" />
            {f.retry}
          </Button>
        }
      />
    </Frame>
  );
}
