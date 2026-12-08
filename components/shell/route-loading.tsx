'use client';

import { useI18n } from '@/i18n/client';
import { useRouteLoading } from '@/components/shell/navigation-provider';
import { Loading, SkeletonCard } from '@/components/ui/kit/parts';
import { Page } from '@/components/ui/kit/page';

/**
 * The workspace's route fallback, for a page with no loading state of its
 * own: the new design's page with 加载中… and two placeholder cards, as the
 * account and public pages draw theirs.
 */
export function RouteLoading() {
  useRouteLoading();
  const { t } = useI18n();
  return (
    <Page glow busy>
      <Loading>{t.common.actions.loading}</Loading>
      <SkeletonCard />
      <SkeletonCard />
    </Page>
  );
}
