import type { ReactNode } from 'react';
import type { ReeExample } from '@/lib/domain/ree-examples';
import { Icon } from '@/components/ui/icons';
import { HTML_LANG, type Locale } from '@/i18n/locale';
import { localePath } from '@/i18n/paths';
import './ree-page.css';

const MARKER = /(\[\d{1,2}\])/;

/** The summary, each `[n]` titled with the source it stands for, in the text's own type (v48: " [1]"). */
function withMarkers(summary: string, titles: Map<number, string>): ReactNode[] {
  return summary
    .replace(/\s*(?=\[\d)/g, ' ')
    .split(MARKER)
    .map((part, at) =>
      MARKER.test(part) ? (
        <span key={at} title={titles.get(Number(part.slice(1, -1)))}>
          {part}
        </span>
      ) : (
        part
      ),
    );
}

/** The sources the summary names, in its order and each title once; the answer's first three when it names none. */
export function citedIn(example: ReeExample): { index: number; title: string }[] {
  const named = new Set([...example.summary.matchAll(/\[(\d{1,2})\]/g)].map((match) => Number(match[1])));
  const pool = named.size ? example.sources.filter((source) => named.has(source.index)) : example.sources.slice(0, 3);
  const seen = new Set<string>();
  return pool.filter((source) => source.title && !seen.has(source.title) && seen.add(source.title)).slice(0, 3);
}

/**
 * The questions a Ree answered best in public posts, in the page's own HTML
 * so a crawler reads real answers: each an h3 under one h2, with the start
 * of its answer, its sources and a plain link to the post. Nothing when
 * there are none.
 */
export function ReeExamples({ examples, locale, labels }: {
  examples: readonly ReeExample[];
  locale: Locale;
  labels: { heading: string; body: string; sources: string; read: string };
}) {
  if (examples.length === 0) return null;
  return (
    <section className="reepg-sec reepg-examples" aria-labelledby="reepg-examples">
      <h2 id="reepg-examples">
        {labels.heading}
      </h2>
      <p className="reepg-fine">{labels.body}</p>
      <ol>
        {examples.map((example) => {
          const cited = citedIn(example);
          return (
            <li key={example.postId} lang={HTML_LANG[example.lang]}>
              <h3>{example.question}</h3>
              <p>{withMarkers(example.summary, new Map(example.sources.map((source) => [source.index, source.title])))}</p>
              <div className="reepg-examples-foot">
                <span>{cited.length > 0 && `${labels.sources}: ${cited.map((source) => `[${source.index}] ${source.title}`).join(' · ')}`}</span>
                {/* Plain, with the language in it: nothing for a crawler to multiply. */}
                <a href={localePath(locale, `/p/${example.postId}`)} className="ui-link" lang={HTML_LANG[locale]}>
                  {labels.read}
                  <Icon name="arrow" className="" />
                </a>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
