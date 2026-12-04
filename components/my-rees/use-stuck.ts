'use client';

import { useEffect, useState, type RefObject } from 'react';

/**
 * Whether a `.ui-sticky` bar sits at the top of the window. `marker` is an
 * empty element right above the bar. The bar shrinks when it sticks, so it
 * lets go at a different scroll position (`slack`) than it catches, or it
 * would flicker between the two.
 */
export function nextStuck(stuck: boolean, markerTop: number, slack = 64): boolean {
  return stuck ? markerTop < slack : markerTop < 0;
}

export function useStuck(marker: RefObject<HTMLElement | null>): boolean {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    let frame = 0;
    const check = () => {
      frame = 0;
      const top = marker.current?.getBoundingClientRect().top;
      if (top !== undefined) setStuck((current) => nextStuck(current, top));
    };
    const queue = () => {
      frame ||= requestAnimationFrame(check);
    };
    check();
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
    };
  }, [marker]);
  return stuck;
}
