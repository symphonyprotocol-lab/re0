import { Fragment } from 'react';
import type { Locale } from '@/i18n';

/**
 * A heading set in lines, read as one sentence: in English the lines are
 * joined by a space; Chinese lines end in their own punctuation and need none.
 */
export function HeroLines({ lines, locale }: { lines: readonly string[]; locale: Locale }) {
  return lines.map((line, index) => (
    <Fragment key={index}>
      {index > 0 && locale !== 'zh' && ' '}
      <span>{line}</span>
    </Fragment>
  ));
}
