'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { openingAsk, preloadsAskBox } from '@/components/ask/compose-link';
import { handOffAsk, HANDOFF, type AskOwner } from '@/components/ask/drafts';
import { composeHref, type AskVisibility } from '@/components/ask/rules';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';

/** What a handoff's address says: which window, and its Rees. Never the question. */
export function handoffParams(visibility: AskVisibility, reeIds: readonly string[] = []): Record<string, string> {
  return { compose: visibility, draft: HANDOFF, ...(reeIds.length > 0 ? { rees: reeIds.join(',') } : {}) };
}

/** Where a visitor's handoff opens, through signing in: `path` without its parameters, which may be a search for the same question. */
export function handoffLoginHref(path: string, visibility: AskVisibility, reeIds?: readonly string[]): string {
  return `/login?returnTo=${encodeURIComponent(composeHref(path, '', handoffParams(visibility, reeIds)))}`;
}

/**
 * Opens the post window on this page with `question` in it, kept in this
 * tab (drafts.ts). Nothing is sent. A visitor signs in first and comes back
 * to `path` with the window open. `visibility="public"` only where the
 * link's own words say that it asks in public; a question from a private
 * post is always `private`.
 */
export function HandoffLink({ owner, question, visibility, reeIds, path, className, children }: {
  owner: AskOwner;
  question: string;
  visibility: AskVisibility;
  reeIds?: readonly string[];
  path: string;
  className: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const keep = () => handOffAsk(owner, { text: question, visibility });
  if (owner === null) {
    return (
      <Link rel="nofollow" href={handoffLoginHref(path, visibility, reeIds)} className={className} onClick={keep}>
        {children}
      </Link>
    );
  }
  return (
    <Link
      href={composeHref(pathname, params, handoffParams(visibility, reeIds))}
      scroll={false}
      className={className}
      onClick={(event) => {
        keep();
        openingAsk(event);
      }}
      {...preloadsAskBox}
    >
      {children}
    </Link>
  );
}
