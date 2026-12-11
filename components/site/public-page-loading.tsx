'use client';

import { useRouteLoading } from '@/components/shell/navigation-provider';
import { Loading, SkeletonCard } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useI18n } from '@/i18n/client';
import './public-page.css';

/*
 * Apart from PublicPage (./public-page.tsx), which reads no messages, so
 * that a page using the column is not counted as reading this one's
 * (tests/unit/i18n-scopes.test.ts).
 */

/** PublicPage's column while one of these pages loads. */
export function PublicPageLoading() {
  useRouteLoading();
  const { t } = useI18n();
  return (
    <main className={`${UI_ROOT} ui-page pub-page`} aria-busy="true">
      <div className="ui-page-in">
        <div className="pub-column">
          <Loading>{t.publicPages.loading}</Loading>
          <SkeletonCard />
          <SkeletonCard />
        </div>
      </div>
    </main>
  );
}
