'use client';

import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import './top-bar.css';

/** The bar hides again only once its anchor is this far back in view, so it does not flicker. */
const BACK_BY = 60;

/** Whether the bar shows, from whether it did and where its anchor's lower edge is from the top of the window. */
export function nextShown(shown: boolean, bottom: number): boolean {
  return shown ? bottom <= BACK_BY : bottom < 4;
}

/**
 * A thin bar fixed to the top of a page once `anchor` (its title) has
 * scrolled away: what the page is, and its main action. Hidden, it cannot
 * be reached by keyboard or a screen reader. It is `--top-bar` tall; a tab
 * row right under it sticks at `top: var(--top-bar)`. It starts with re0's
 * bubble, home (design v47 `.rp-bar`).
 */
export function TopBar({ anchor, children }: { anchor: RefObject<HTMLElement | null>; children: ReactNode }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const follow = () => {
      const element = anchor.current;
      if (element) setShown((before) => nextShown(before, element.getBoundingClientRect().bottom));
    };
    follow();
    window.addEventListener('scroll', follow, { passive: true });
    window.addEventListener('resize', follow);
    return () => {
      window.removeEventListener('scroll', follow);
      window.removeEventListener('resize', follow);
    };
  }, [anchor]);
  return (
    <div className={`thinbar${shown ? ' is-shown' : ''}`} inert={!shown}>
      <div className="thinbar-in">
        <Link href="/" className="thinbar-home" aria-label="re0">
          <span aria-hidden="true">0</span>
        </Link>
        {children}
      </div>
    </div>
  );
}
