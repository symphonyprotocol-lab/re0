import type { ReactNode } from 'react';
import { UI_ROOT } from '@/components/ui/kit/root';

/*
 * A signed-in page's frame (v47 `.ex-in` / `.up-in` and `.mr-head`): the
 * column, then the heading. Nothing here has state, so server and client
 * components both use it.
 */

/** v47's column widths, content only: `narrow` 820px (我的帖子, 活动), `list` 900px (通知), `wide` 1088px (收藏, 账户). Without one, the page takes the site's column, as wide as the header (site-frame.css `--site-max`). */
export type PageWidth = 'narrow' | 'list' | 'wide';

/**
 * The page's `<main>` and its column. `className` goes on the column.
 * `glow`: v47's `.ex-bg`, the soft colour behind the top of a signed-in page
 * (not the Ree page or a post, which have their own tops).
 */
export function Page({ width = 'wide', className, busy, glow = false, children }: { width?: PageWidth; className?: string; busy?: boolean; glow?: boolean; children: ReactNode }) {
  return (
    <main className={`${UI_ROOT} ui-page${glow ? ' is-glow' : ''}`} aria-busy={busy || undefined}>
      <div className={`ui-page-in is-${width}${className ? ` ${className}` : ''}`}>{children}</div>
    </main>
  );
}

/** The page's heading: its title, a line under it, and `aside` at its right (a button, a filter). */
export function PageHead({ title, lede, aside }: { title: ReactNode; lede?: ReactNode; aside?: ReactNode }) {
  return (
    <header className="ui-page-head">
      <div>
        <h1 className="ui-h1">{title}</h1>
        {lede && <p>{lede}</p>}
      </div>
      {aside}
    </header>
  );
}
