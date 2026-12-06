import { REE_COMMENTS_ANCHOR } from '@/lib/domain/ree-comment';

/*
 * The Ree page's decisions apart from how it looks (components/ree-page).
 */

export const REE_TABS = ['qa', 'comments', 'intro'] as const;
export type ReeTab = (typeof REE_TABS)[number];

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? '';

/** The tab the address opens: `?tab=`, or 介绍 for an old link into the creator's other Rees (`?ap=`). */
export function reeTabOf(params: Params): ReeTab {
  const tab = first(params.tab);
  if (tab === 'comments' || tab === 'intro') return tab;
  return first(params.ap) ? 'intro' : 'qa';
}

/** The tab an anchor is in: coming back from signing in to comment. */
export const reeTabOfHash = (hash: string): ReeTab | null => (hash === `#${REE_COMMENTS_ANCHOR}` ? 'comments' : null);

/** This page with a tab open, in the address as it is now (its language included). Whatever else the address has is dropped, but not `?compose=…`: the post window may be open. */
export function reeTabAddress(pathname: string, search: string, tab: ReeTab): string {
  const now = new URLSearchParams(search);
  const next = new URLSearchParams();
  if (tab !== 'qa') next.set('tab', tab);
  if (now.has('compose')) for (const [key, value] of now) if (key !== 'tab' && key !== 'ap') next.append(key, value);
  return next.size ? `${pathname}?${next}` : pathname;
}

/** A Ree's live sources (not paused, not in the trash) by status (lib/services/ree-page.ts). */
export interface KnowledgeState {
  total: number;
  ready: number;
  processing: number;
  failed: number;
}

export type KnowledgeReadiness = 'none' | 'ready' | 'processing' | 'failed';

/** What the page says of its knowledge: a failure first, then work still running; 知识已就绪 only when every live source is ready. */
export function knowledgeReadiness({ total, ready, processing, failed }: KnowledgeState): KnowledgeReadiness {
  if (!total) return 'none';
  if (failed) return 'failed';
  if (processing || ready < total) return 'processing';
  return 'ready';
}
