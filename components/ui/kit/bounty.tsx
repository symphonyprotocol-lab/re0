import type { CSSProperties, ReactNode } from 'react';
import type { BountySubject } from '@/lib/domain/bounty';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { Badge } from '@/components/ui/kit/parts';
import './bounty.css';

/* Bounty parts (v47 悬赏, docs/design/bounties.md §7): the subject tag, the card, the step list, the score, the rules and the grid of a run's questions. They take words, never fetch them. */

/** Each subject's icon and hue (O12): the mock-up's six, and 其他. */
export const SUBJECT_LOOK: Record<BountySubject, { icon: IconName; hue: string }> = {
  paleo: { icon: 'bone', hue: 'var(--color-re-c2)' },
  history: { icon: 'book', hue: 'var(--color-re-c4)' },
  astro: { icon: 'globe', hue: 'var(--color-re-c5)' },
  botany: { icon: 'sparkle', hue: 'var(--color-re-c1)' },
  ling: { icon: 'msg', hue: 'var(--color-re-c6)' },
  law: { icon: 'shield', hue: 'var(--color-re-c3)' },
  other: { icon: 'compass', hue: 'var(--color-re-muted)' },
};

/** `--c`: the subject's hue, for what is drawn in it. */
export const subjectHue = (subject: BountySubject) => ({ '--c': SUBJECT_LOOK[subject].hue }) as CSSProperties;

/** A bounty's subject as a tinted pill (`.subj`). */
export function SubjectTag({ subject, children }: { subject: BountySubject; children: ReactNode }) {
  return (
    <span className="ui-subj" style={subjectHue(subject)}>
      <Icon name={SUBJECT_LOOK[subject].icon} className="" />
      {children}
    </span>
  );
}

/**
 * A bounty in a list (`.bcard`): the subject and its status, the title and
 * scope, the reward, three figures and a foot. The whole card opens `href`;
 * `ended` draws it dashed and quiet.
 */
export function BountyCard({ href, subject, badge, title, scope, reward, rewardNote, figures, foot, more, ended = false }: {
  href: string;
  subject: ReactNode;
  badge: ReactNode;
  title: string;
  scope: string;
  reward: string;
  rewardNote: string;
  figures: readonly { label: string; value: ReactNode }[];
  foot: ReactNode;
  more: string;
  ended?: boolean;
}) {
  return (
    <article className={`ui-bcard${ended ? ' is-ended' : ''}`}>
      <Link className="ui-bcard-link" href={href} aria-label={title} />
      <div className="ui-bcard-top">
        {subject}
        {badge}
      </div>
      <h3>{title}</h3>
      <p>{scope}</p>
      <div className="ui-bcard-reward">
        <b>{reward}</b>
        <small>{rewardNote}</small>
      </div>
      <dl className="ui-bcard-figures">
        {figures.map((figure) => (
          <div key={figure.label}>
            <dt>{figure.label}</dt>
            <dd>{figure.value}</dd>
          </div>
        ))}
      </dl>
      <div className="ui-bcard-foot">
        <span>{foot}</span>
        <span className="ui-bcard-sp" />
        <span className="ui-bcard-more">
          {more}
          <Icon name="arrow" className="" />
        </span>
      </div>
    </article>
  );
}

export type StepState = 'done' | 'active' | 'todo';

/**
 * Steps in a row (`.bsteps`): done ones ticked, the current one a clock, the rest dashed. Four go two to a row on a tablet.
 * `numbered` puts each unfinished step's number in its circle instead (v47 payout progress `po-m`).
 */
export function StepList({ steps, label, numbered = false }: { steps: readonly { label: string; note?: string; state: StepState }[]; label?: string; numbered?: boolean }) {
  return (
    <ol className={`ui-steps${steps.length === 4 ? ' is-four' : ''}`} aria-label={label}>
      {steps.map((step, index) => (
        <li key={step.label} className={`is-${step.state}`} aria-current={step.state === 'active' ? 'step' : undefined}>
          <span className="ui-steps-ic">{step.state === 'done' ? <Icon name="check" className="" /> : numbered ? index + 1 : step.state === 'active' ? <Icon name="clock" className="" /> : null}</span>
          <b>{step.label}</b>
          {step.note ? <small>{step.note}</small> : null}
        </li>
      ))}
    </ol>
  );
}

/** A big result and a line beside it (`.br-score`): "6 / 8" and its score. `tone` colours the number. */
export function ScoreBlock({ value, note, tone }: { value: string; note: ReactNode; tone?: 'ok' | 'err' }) {
  return (
    <div className={`ui-score${tone ? ` is-${tone}` : ''}`}>
      <b>{value}</b>
      <span>{note}</span>
    </div>
  );
}

/** Rules, each with its icon (`.brules`); `tone="ok"` ticks them green instead (`.kps`). */
export function RulesList({ items, tone = 'coral' }: { items: readonly { icon: IconName; text: ReactNode }[]; tone?: 'coral' | 'ok' }) {
  return (
    <ul className={`ui-rules is-${tone}`}>
      {items.map((item, index) => (
        <li key={index}>
          <Icon name={item.icon} className="" />
          <span>{item.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** A Ree's bounty mark (v47 `reeMgmtHead`): 「拿过悬赏奖励」 in green, 「参加悬赏中」 in amber, both with the trophy. */
export function BountyMark({ kind, children }: { kind: 'entered' | 'won'; children: ReactNode }) {
  return (
    <Badge tone={kind === 'won' ? 'ok' : 'warn'} icon="trophy">
      {children}
    </Badge>
  );
}

export interface RunRow {
  n: number;
  when: string;
  score: ReactNode;
  passed: string;
  credits: string;
  result: string;
  tone?: 'ok' | 'err';
}

/**
 * A person's runs in one bounty (`.runs` / `.rr`): number, time, score, how
 * many passed, the fee and the result. On a phone the head row goes and
 * each run wraps to two lines.
 */
export function RunTable({ label, head, rows }: { label: string; head: { n: string; when: string; score: string; passed: string; credits: string; result: string }; rows: readonly RunRow[] }) {
  return (
    <div className="ui-runs" role="table" aria-label={label}>
      <div className="ui-rr is-head" role="row">
        {[head.n, head.when, head.score, head.passed, head.credits, head.result].map((cell, index) => (
          <span key={index} role="columnheader">
            {cell}
          </span>
        ))}
      </div>
      {rows.map((row) => (
        <div key={row.n} className="ui-rr" role="row">
          <span role="cell">#{row.n}</span>
          <span role="cell">{row.when}</span>
          <span role="cell">{row.score}</span>
          <span role="cell">{row.passed}</span>
          <span role="cell">{row.credits}</span>
          <span role="cell" className={row.tone ? `is-${row.tone}` : undefined}>
            {row.result}
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * One bounty a person entered (`.bent`): the subject and a badge, the title
 * (a link to the bounty), the Ree with its snapshot, the runs, and a foot
 * with a line and an action.
 */
export function EntryCard({ subject, badge, title, href, snap, runs, foot, action }: {
  subject: ReactNode;
  badge: ReactNode;
  title: string;
  href: string;
  snap: string;
  runs?: ReactNode;
  foot: ReactNode;
  action?: ReactNode;
}) {
  return (
    <article className="ui-bent">
      <div className="ui-bent-head">
        {subject}
        {badge}
      </div>
      <Link className="ui-bent-title" href={href}>
        {title}
      </Link>
      <p className="ui-bent-snap">
        <Icon name="camera" className="" />
        {snap}
      </p>
      {runs}
      <div className="ui-bent-foot">
        <span>{foot}</span>
        <span className="ui-bcard-sp" />
        {action}
      </div>
    </article>
  );
}

/** A run's questions as cells (`.bseg`): `done` filled, the next one half-lit while `active`. Decorative: say the same in words beside it. */
export function GridProgress({ total, done, active = true }: { total: number; done: number; active?: boolean }) {
  return (
    <div className="ui-gridbar" style={{ '--cells': Math.max(1, total) } as CSSProperties} aria-hidden="true">
      {Array.from({ length: total }, (_, index) => (
        <i key={index} className={index < done ? 'is-done' : active && index === done ? 'is-active' : undefined} />
      ))}
    </div>
  );
}
