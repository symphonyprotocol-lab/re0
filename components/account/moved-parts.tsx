'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** The parts of 余额 that have their own tab now (v47), by the address part old links still use. */
const MOVED: Record<string, string> = { redeem: 'redeem', payouts: 'payouts' };

/**
 * Old links and bookmarks named a part of 余额 (`?tab=balance#redeem`,
 * `#payouts`, `/redeem`'s `&code=`); the address part never reaches the
 * server, so this sends them on to that part's own tab, code and all.
 */
export function MovedParts() {
  const router = useRouter();
  useEffect(() => {
    const tab = MOVED[window.location.hash.slice(1)];
    if (!tab) return;
    const target = new URLSearchParams({ tab });
    const code = new URLSearchParams(window.location.search).get('code');
    if (code) target.set('code', code);
    router.replace(`/settings?${target}`);
  }, [router]);
  return null;
}
