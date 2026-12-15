'use client';

import type { MouseEvent } from 'react';
import { useNavigationRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { canGoBackInSite, isPlainClick, tabHistory } from '@/lib/client/history-back';

/**
 * A detail page's way back, at the top of its column (the mockup's
 * `text-l` "← 悬赏" over a bounty): coral text after a left arrow, its
 * accessible name its own words.
 *
 * `href` is where it goes when there is nothing on this site to go back to:
 * a reader who came from a search engine, a shared link or a new tab. With
 * `history`, a reader who came here from another page of the site goes back
 * to it instead, as the browser's Back would, scroll and all
 * (lib/client/history-back.ts says when). Without it, it is a plain link
 * to `href`, and `label` can name that place.
 */
export function PageBack({ href, label, history = true }: { href: string; label: string; history?: boolean }) {
  const router = useNavigationRouter();
  function click(event: MouseEvent<HTMLAnchorElement>) {
    if (!history || !isPlainClick(event) || !canGoBackInSite(tabHistory(), window.location.origin)) return;
    event.preventDefault();
    router.back();
  }
  return (
    <Link href={href} className="ui-link ui-page-back" onClick={click}>
      <Icon name="arrowLeft" className="" />
      {label}
    </Link>
  );
}
