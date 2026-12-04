import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import type { ReactNode } from 'react';
import { SiteBrand } from '@/components/shell/site-brand';
import { SiteLanguage } from '@/components/shell/site-language';
import { UI_ROOT } from '@/components/ui/kit/root';
import { ToastProvider } from '@/components/ui/toast';
import '@/components/shell/site-frame.css';
import './share.css';

/**
 * The share page's own frame (the mock-up's `.pg-share`): no site header or
 * footer -- the Ree is the page. A slim top with the logo, the language and,
 * on a Ree that can be asked, 向它提问 (`action`); one column of cards; 由 re0
 * 提供 under it. The not-found card and the loading and failed states use it
 * too.
 */
export function ShareFrame({ powered, signedIn, action, children }: { powered: string; signedIn: boolean; action?: ReactNode; children: ReactNode }) {
  return (
    <ToastProvider className={UI_ROOT}>
      <div className="shp-page">
        <header className="shp-top">
          <SiteBrand />
          <SiteLanguage signedIn={signedIn} />
          {action}
        </header>
        <main className="shp-in">{children}</main>
        <Link href="/" className="shp-pow">
          {powered}
        </Link>
      </div>
    </ToastProvider>
  );
}
