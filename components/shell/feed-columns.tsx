'use client';

import type { ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { useI18n } from '@/i18n/client';
import { Icon } from '@/components/ui/icons';
import './columns.css';
import '@/components/ui/tabs.css';

/**
 * An old feed page's columns: the centre one, with a sticky head -- the
 * page's title, a way back, tabs -- and the right one (search,
 * suggestions), which folds away below 1200px. A page in the new design
 * does not use it (docs/design/redesign-build.md).
 */
export function FeedColumns({ title, back, tabs, rail, heading = true, wide = false, children }: {
  title: ReactNode;
  /** The title is the page's h1; false when the page has its own (a visitor's 首页, whose introduction carries it). */
  heading?: boolean;
  /** Where "←" goes; none for a top-level page. */
  back?: string;
  /** The head's second row, usually `.cl-tabs`. */
  tabs?: ReactNode;
  rail?: ReactNode;
  /** One column the width of the centre and right ones together (v6): 价格, 了解 RE0, the legal pages, checkout. */
  wide?: boolean;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className={wide ? 'xmain-grid is-wide' : 'xmain-grid'}>
      {/* The page's one main landmark (the site frame has none of its own; Lighthouse landmark-one-main); the rail stays beside it. */}
      <main className="xcol">
        <header className="xcol-head">
          <div className="xcol-title">
            {back && (
              <Link href={back} className="icon-btn" aria-label={t.common.actions.back} title={t.common.actions.back}>
                <Icon name="arrowLeft" className="" />
              </Link>
            )}
            {heading ? <h1 className="min-w-0 truncate">{title}</h1> : <p className="min-w-0 truncate">{title}</p>}
          </div>
          {tabs}
        </header>
        {children}
      </main>
      {rail && <aside className="xrail">{rail}</aside>}
    </div>
  );
}
