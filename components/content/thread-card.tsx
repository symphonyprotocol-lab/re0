import type { ReactNode } from 'react';
import './thread-card.css';

/**
 * A short card for one question in a thread (v47 `.fux`): a line of who and
 * which round with tools at its end, the question in bold, then what came of
 * it (a note, a fine line, or `ThreadReply`s). Used for other people's
 * follow-ups on a post; any page may show a question and its short answers
 * this way.
 */
export function ThreadCard({ id, head, tools, question, children }: { id?: string; head?: ReactNode; tools?: ReactNode; question: ReactNode; children?: ReactNode }) {
  return (
    <article id={id} className="thread-card">
      {(head || tools) && (
        <div className="thread-card-h">
          {head}
          <span className="thread-card-gap" />
          {tools}
        </div>
      )}
      <b className="thread-card-q">{question}</b>
      {children}
    </article>
  );
}

/** One answer in a `ThreadCard` (v47 `.fux-a`): who answered in bold, then the text, behind a rule. */
export function ThreadReply({ name, children }: { name: ReactNode; children: ReactNode }) {
  return (
    <div className="thread-card-a">
      <b>{name}</b>
      {children}
    </div>
  );
}

/** The heading over a list of them (v47 `.sub-h`): 「7 条追问」. */
export function ThreadHeading({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <h2 id={id} className="thread-heading">
      {children}
    </h2>
  );
}
