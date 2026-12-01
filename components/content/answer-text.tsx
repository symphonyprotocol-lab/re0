'use client';

import { useMemo, type ReactNode } from 'react';
import { answerBlocks, inlineTokens, isArticle, type AnswerBlock } from '@/lib/domain/answer-blocks';
import { locatorLabel, type CitationSnapshot } from '@/lib/domain/answer';
import { KIND_ICONS } from '@/components/knowledge/kind-icons';
import { Icon } from '@/components/ui/icons';
import { useI18n } from '@/i18n/client';
import { fill } from '@/i18n/format';
import './answer.css';

interface Marks {
  cite: (index: number, key: string) => ReactNode;
  source?: (marker: string, key: string) => ReactNode;
}

function inline(text: string, marks: Marks, prefix: string): ReactNode[] {
  return inlineTokens(text, Boolean(marks.source)).map((token, index) => {
    const key = `${prefix}-${index}`;
    switch (token.kind) {
      case 'bold':
        return <strong key={key}>{inline(token.text, marks, key)}</strong>;
      case 'italic':
        return <em key={key}>{inline(token.text, marks, key)}</em>;
      case 'code':
        return <code key={key}>{token.text}</code>;
      case 'cite':
        return marks.cite(token.index, key);
      case 'source':
        return marks.source!(token.marker, key);
      default:
        return token.text;
    }
  });
}

function block(entry: AnswerBlock, marks: Marks, key: string): ReactNode {
  switch (entry.kind) {
    case 'heading': {
      /* Under the question (h1) and the page's sections (h2). */
      const Heading = entry.level <= 2 ? 'h3' : 'h4';
      return <Heading key={key}>{inline(entry.text, marks, key)}</Heading>;
    }
    case 'list': {
      const items = entry.items.map((item, index) => <li key={index}>{inline(item, marks, `${key}-${index}`)}</li>);
      return entry.ordered ? <ol key={key} start={entry.start}>{items}</ol> : <ul key={key}>{items}</ul>;
    }
    case 'code':
      /* Focusable, so a keyboard can scroll it sideways. */
      return <pre key={key} tabIndex={0}>{entry.text}</pre>;
    case 'table':
      return (
        <div key={key} className="ans-table" tabIndex={0}>
          <table>
            <thead>
              <tr>
                {/* A column without a name has no heading to read out. */}
                {entry.head.map((cell, index) =>
                  cell ? (
                    <th key={index} scope="col">
                      {inline(cell, marks, `${key}-h${index}`)}
                    </th>
                  ) : (
                    <td key={index} />
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {entry.rows.map((row, at) => (
                <tr key={at}>{row.map((cell, index) => <td key={index}>{inline(cell, marks, `${key}-${at}-${index}`)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    default:
      return (
        <p key={key}>
          {entry.lines.map((line, index) => (
            <span key={index}>
              {index > 0 && <br />}
              {inline(line, marks, `${key}-${index}`)}
            </span>
          ))}
        </p>
      );
  }
}

/**
 * An answer's text in a bubble, or as an article when it is long or has
 * headings, lists, code or a table. It builds React elements, never HTML,
 * so nothing a model writes becomes markup.
 *
 * `citations` turns each `[n]` that has a source into a button calling
 * `onSource`; one without a source stays plain text. An AI answer has no
 * sources: `plain` drops its numbers. `marker` draws a summary's `[A2]`,
 * and drops its bare numbers: they belong to the answers it was made from.
 */
export function AnswerText({ text, citations = [], onSource, plain = false, marker, dashed = false, failed = false, children }: {
  text: string;
  citations?: readonly CitationSnapshot[];
  onSource?: (citation: CitationSnapshot) => void;
  plain?: boolean;
  marker?: (marker: string, key: string) => ReactNode;
  /** Not from a Ree: a dashed frame in place of the card. */
  dashed?: boolean;
  /** It did not complete: says so (and that the credits came back) under what was written. */
  failed?: boolean;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const blocks = useMemo(() => answerBlocks(text), [text]);
  const marks: Marks = {
    source: marker,
    cite: (index, key) => {
      if (plain || marker) return null;
      const entry = citations.find((found) => found.index === index);
      if (!entry || !onSource) return <span key={key}>[{index}]</span>;
      return (
        <button key={key} type="button" className="ans-cite" aria-label={fill(t.chat.citation, { n: index })} onClick={() => onSource(entry)}>
          {index}
        </button>
      );
    },
  };
  return (
    <div className={`ans-body${isArticle(blocks) ? ' is-article' : ''}${dashed ? ' is-dashed' : ''}`}>
      {blocks.map((entry, index) => block(entry, marks, String(index)))}
      {children}
      {failed && <p className="ans-failed">{t.chat.failed}</p>}
    </div>
  );
}

/** An answer's sources, under it: each opens the source panel. */
export function AnswerSources({ citations, onSource }: { citations: readonly CitationSnapshot[]; onSource: (citation: CitationSnapshot) => void }) {
  const { locale } = useI18n();
  if (citations.length === 0) return null;
  return (
    <ul className="ans-sources">
      {citations.map((entry) => {
        const where = locatorLabel(entry.locator, locale);
        return (
          <li key={entry.index}>
            <button type="button" className="ans-source" onClick={() => onSource(entry)}>
              <Icon name={KIND_ICONS[entry.kind]} className="" />
              <span>
                [{entry.index}] {entry.title}
                {where && ` · ${where}`}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
