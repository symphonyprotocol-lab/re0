'use client';

import type { ReactNode } from 'react';
import { useRouteLoading } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Loading, SkeletonCard } from '@/components/ui/kit/parts';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useI18n } from '@/i18n/client';
import './public-page.css';

/**
 * One of the site's own pages (价格, 关于, checkout, the legal pages, not
 * found): soft colours behind one 1000px column, then the small print.
 */
export function PublicPage({ children }: { children: ReactNode }) {
  return (
    <main className={`${UI_ROOT} ui-page pub-page`}>
      <div className="ui-page-in">
        <div className="pub-column">
          {children}
          <SmallPrint />
        </div>
      </div>
    </main>
  );
}

/** What the frame's footer, right after it, does not say: the copyright, that Paddle is the merchant of record, and the console's sign-in. */
function SmallPrint() {
  const { t } = useI18n();
  const f = t.site.footer;
  return (
    <div className="pub-print">
      <span>
        © 2026 RE0. {f.care}
      </span>
      <span>{f.paddle}</span>
      <Link href="/admin/login">{f.admin}</Link>
    </div>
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
