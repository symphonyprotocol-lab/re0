'use client';

import { useRouteLoading } from '@/components/shell/navigation-provider';
import { Loading, SkeletonCard } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useI18n } from '@/i18n/client';

/**
 * While one of these pages loads. It is as wide as the page, so nothing
 * jumps when that arrives; the shared one (route-loading.tsx) is as wide as
 * the old pages, which still use it.
 */
export function PageLoading() {
  useRouteLoading();
  const { t } = useI18n();
  return (
    <main className={`${UI_ROOT} ui-page is-glow`} aria-busy="true">
      <div className="ui-page-in">
        <Loading>{t.common.actions.loading}</Loading>
        <SkeletonCard />
        <SkeletonCard />
      </div>
    </main>
  );
}
