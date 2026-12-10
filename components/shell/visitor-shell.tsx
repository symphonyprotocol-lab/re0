import type { ReactNode } from 'react';
import { SiteFrame } from '@/components/shell/site-frame';

/** The site's frame for someone who is not signed in. */
export function VisitorShell({ children }: { children: ReactNode }) {
  return <SiteFrame user={null}>{children}</SiteFrame>;
}
