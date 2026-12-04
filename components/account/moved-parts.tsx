'use client';

import { useEffect } from 'react';

/**
 * Goes to the part of the page its address names (`#redeem`, `#payouts`)
 * when it was opened directly: the browser looks for that part before it
 * has been streamed in. A page that has already moved (a link inside the
 * site, going back) stays where it is.
 */
export function ScrollToHash() {
  useEffect(() => {
    if (window.scrollY === 0 && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, []);
  return null;
}
