'use client';

import type { ReactNode } from 'react';
import { useRouteLoading } from '@/components/shell/navigation-provider';
import { Loading, SkeletonCard } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useI18n } from '@/i18n/client';
import './public-page.css';

/**
 * One of the site's own pages (价格, 关于, checkout, the legal pages, not
 * found): soft colours behind one 1000px column. The frame's footer follows.
 */
export function PublicPage({ children }: { children: ReactNode }) {
  return (
    <main className={`${UI_ROOT} ui-page pub-page`}>
      <div className="ui-page-in">
        <div className="pub-column">
          {children}
        </div>
      </div>
    </main>
  );
}

/** The same column while one of these pages loads. */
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
