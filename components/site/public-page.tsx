'use client';

import type { ReactNode } from 'react';
import { UI_ROOT } from '@/components/ui/kit/root';
import './public-page.css';

/**
 * One of the site's own pages (价格, 关于, checkout, the legal pages, not
 * found): soft colours behind one 1000px column (1088px when `wide`, as
 * checkout's two columns are). The frame's footer follows.
 */
export function PublicPage({ wide = false, children }: { wide?: boolean; children: ReactNode }) {
  return (
    <main className={`${UI_ROOT} ui-page pub-page`}>
      <div className="ui-page-in">
        <div className={wide ? 'pub-column is-wide' : 'pub-column'}>
          {children}
        </div>
      </div>
    </main>
  );
}
