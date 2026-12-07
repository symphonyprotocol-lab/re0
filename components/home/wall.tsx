'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import type { WallItem } from '@/lib/domain/home';
import { wallColumns } from '@/lib/domain/wall-columns';
import { AnswerBubble, Citation, QuestionBubble } from '@/components/ui/kit/parts';
import { HTML_LANG, type Locale } from '@/i18n/locale';
import './wall.css';

function Pair({ item }: { item: WallItem | null }) {
  /* Nothing to say here: a question and an answer's shapes, with no words in them. */
  if (!item) {
    return (
      <div className="wall-ghost">
        <i />
        <i />
      </div>
    );
  }
  return (
    <div className="ui-bubbles">
      <QuestionBubble>{item.question}</QuestionBubble>
      <AnswerBubble ree={item.ree} size={26} sources={<Citation index={item.source.index} title={item.source.title} />}>
        {item.answer}
      </AnswerBubble>
    </div>
  );
}

/**
 * The bubble wall: real public questions and answers (lib/services/home.ts)
 * drifting up behind 首页's box (and the sign-in card, later). It is
 * decoration: hidden from screen readers, and nothing in it can be pressed;
 * the questions themselves are Explore's 帖子 tab. With a few questions it
 * repeats them until it is full (`wallColumns`). Only soft colours are in the first HTML. The bubbles are added
 * once the page is idle, so they cost the first load neither markup nor
 * time, and being absolutely placed they move nothing when they appear.
 *
 * Still, with no motion, when `paused` or the system asks for less of it.
 */
export function BubbleWall({ items, locale, paused }: { items: readonly WallItem[]; locale: Locale; paused: boolean }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (typeof window.requestIdleCallback !== 'function') {
      const timer = setTimeout(() => setReady(true), 300);
      return () => clearTimeout(timer);
    }
    const idle = window.requestIdleCallback(() => setReady(true), { timeout: 2_000 });
    return () => window.cancelIdleCallback(idle);
  }, []);
  const { moves, columns } = wallColumns(items);
  return (
    <div className={`wall${paused ? ' is-paused' : ''}${moves ? ' is-moving' : ''}`} aria-hidden="true">
      {ready && (
        <div className="wall-in" lang={HTML_LANG[locale]} inert>
          {columns.map((column, index) => (
            <div key={index} className="wall-col" style={{ '--duration': `${110 + index * 17}s`, '--delay': `-${index * 13}s` } as CSSProperties}>
              {/* A moving column is its bubbles twice: it starts over when the second set is where the first one was. */}
              {(moves ? [...column, ...column] : column).map((item, row) => (
                <Pair key={row} item={item} />
              ))}
            </div>
          ))}
        </div>
      )}
      <div className="wall-veil" />
    </div>
  );
}
