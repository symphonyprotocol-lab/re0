'use client';

import { useEffect, useRef, useState } from 'react';
import type { HomeCounts, WallItem } from '@/lib/domain/home';
import type { AskOwner } from '@/components/ask/drafts';
import { BubbleWall } from '@/components/home/wall';
import { HomeAsk } from '@/components/home/home-ask';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { useI18n } from '@/i18n/client';
import { formatNumber } from '@/i18n/format';
import './home.css';

const COUNT_UP_MS = 700;

/** A figure that runs up from 0 once. The server and screen readers have the real one from the start. */
function Figure({ value }: { value: number }) {
  const { locale } = useI18n();
  const shown = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = shown.current;
    if (!element || value === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const at = Math.min(1, Math.max(0, now - start) / COUNT_UP_MS);
      element.textContent = formatNumber(Math.round(value * (1 - (1 - at) ** 3)), locale);
      if (at < 1) frame = requestAnimationFrame(step);
    });
    return () => {
      cancelAnimationFrame(frame);
      element.textContent = formatNumber(value, locale);
    };
  }, [value, locale]);
  const text = formatNumber(value, locale);
  return (
    <>
      <span ref={shown} className="ui-num" aria-hidden="true">
        {text}
      </span>
      <span className="ui-sr">{text}</span>
    </>
  );
}

function Counts({ counts }: { counts: HomeCounts }) {
  const { t } = useI18n();
  const c = t.home.counts;
  return (
    <ul className="front-counts" aria-label={c.label}>
      {(['official', 'shared', 'total'] as const).map((key) => (
        <li key={key} className={`front-count is-${key}`} title={c.titles[key]}>
          <Figure value={counts[key]} />
          <span className="front-count-label">
            {/* Narrow windows use the short name; both are never read out. */}
            <span className="front-count-long">{c[key][0]}</span>
            <span className="front-count-short">{c[key][1]}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * 首页's first screen (v45): the counts, one line, the box, and real
 * questions to start from, over the bubble wall. `counts` is null when they
 * could not be read; then they are left out.
 */
export function HomeHero({ counts, wall, samples, owner }: { counts: HomeCounts | null; wall: WallItem[]; samples: string[]; owner: AskOwner }) {
  const { t, locale } = useI18n();
  const h = t.home;
  const [paused, setPaused] = useState(false);
  return (
    <section className="front-hero" aria-labelledby="front-lede">
      <BubbleWall items={wall} locale={locale} paused={paused} />
      <div className="front-mid">
        {counts && <Counts counts={counts} />}
        <h1 id="front-lede" className="ui-lede front-lede">
          {h.lede}
          <em>{h.ledeEm}</em>
          {h.ledeEnd}
        </h1>
        <HomeAsk samples={samples} owner={owner} paused={paused} />
      </div>
      <div className="front-foot">
        {/* Nothing moves under reduced motion, so there is nothing to pause (home.css). */}
        <button type="button" className="front-pause" onClick={() => setPaused((value) => !value)}>
          <Icon name={paused ? 'play' : 'pause'} className="" />
          {paused ? h.resume : h.pause}
        </button>
        <Link href="/legal/privacy">{t.ui.footer.privacy}</Link>
        <Link href="/legal/terms">{t.ui.footer.terms}</Link>
      </div>
    </section>
  );
}
