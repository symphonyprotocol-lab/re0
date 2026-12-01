import type { ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { BareTop } from '@/components/site/bare-top';
import { UI_ROOT } from '@/components/ui/kit/root';
import './share-shell.css';

/** The share page's own frame in the new look: the Ree is the page, so there is only the logo, the language, its own button (`action`) and who runs it. */
export function ShareShell({ signedIn, powered, action, children }: { signedIn: boolean; powered: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className={`${UI_ROOT} shp`}>
      <BareTop signedIn={signedIn} back={false}>
        {action}
      </BareTop>
      <main className="shp-main">{children}</main>
      <footer className="shp-powered">
        <Link href="/">{powered}</Link>
      </footer>
    </div>
  );
}
