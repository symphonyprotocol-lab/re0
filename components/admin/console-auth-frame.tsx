import type { ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import type { Messages } from '@/i18n';
import { CI } from '@/components/admin/console-icon';
import { UI_ROOT } from '@/components/ui/kit/root';
import './console.css';

/**
 * The console's pages outside its frame -- sign-in, first run, activation,
 * recovery (the mockup's cn-login): the console's name and the way back to
 * the site, one card with the shield, a title and a line, then the form; the
 * small print and a link under it.
 */
export function ConsoleAuthFrame({ t, title, lede, caption, below, first, children }: {
  t: Messages;
  title: ReactNode;
  lede: ReactNode;
  caption: ReactNode;
  below?: ReactNode;
  /** What must come before everything else in the page (the recovery page's script). */
  first?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main id="main" tabIndex={-1} className={`${UI_ROOT} cn-login`}>
      {first}
      <div className="cn-lc">
        <div className="cn-eb">
          <span>{t.admin.eyebrow}</span>
          <Link href="/">{t.admin.backToSite}</Link>
        </div>
        <section className="cn-card">
          <span className="cn-ic">
            <CI name="shield" />
          </span>
          <h1>{title}</h1>
          <p>{lede}</p>
          {children}
        </section>
        <p className="cn-lfine">{caption}</p>
        {below}
      </div>
    </main>
  );
}
