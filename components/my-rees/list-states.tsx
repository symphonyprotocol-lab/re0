'use client';

import type { ReactNode } from 'react';
import { ReesHead, ReesTabs } from '@/components/my-rees/rees-page-head';
import { useRouteLoading } from '@/components/shell/navigation-provider';
import { Icon } from '@/components/ui/icons';
import { Button, SkeletonCard, StateCard } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useI18n } from '@/i18n/client';
import '@/components/my-rees/my-rees.css';

/** The head and the tabs, which need no data, above what is loading or failed. */
function Frame({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <main className={`${UI_ROOT} ui-page`}>
      <div className="ui-page-in">
        <ReesHead t={t} connect={null} />
        <div className="myr-bar">
          <ReesTabs t={t} current="created" />
        </div>
        {children}
      </div>
    </main>
  );
}

/** `/rees` while it loads: three cards' shapes (mock-up `mine-mload`). TODO: Explore's TileSkeleton. */
export function ReesListLoading() {
  useRouteLoading();
  const { t } = useI18n();
  return (
    <Frame>
      <div className="myr-grid" aria-busy="true">
        <span className="ui-sr" role="status">
          {t.common.actions.loading}
        </span>
        <SkeletonCard />
        <SkeletonCard />
        <SkeletonCard />
      </div>
    </Frame>
  );
}

/** `/rees` could not be read (mock-up `mine-merr`): 重试 asks the server again. */
export function ReesListError({ reset }: { reset: () => void }) {
  const { t } = useI18n();
  const f = t.myRees.loadFailed;
  return (
    <Frame>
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
