'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { BOUNTY_LIMITS, OPEN_RUN_STATUSES, type RunStatus } from '@/lib/domain/bounty';
import type { PublicBounty, RunProgress, SpendSource, ViewerAppeal, ViewerRun, ViewerState } from '@/lib/services/bounties';
import { clockOrDate, gapWords } from '@/components/bounties/words';
import { useNavigationRouter as useRouter } from '@/components/shell/navigation-provider';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { GridProgress, ScoreBlock, StepList, type StepState } from '@/components/ui/kit/bounty';
import { Badge, Button, buttonClass, Note } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatShortDate, formatTodayOrDate, plural } from '@/i18n/format';
import type { Messages } from '@/i18n';
import { api } from '@/lib/client/upload';

type Words = Messages['bounties'];
type Locale = 'zh' | 'en';
type Tone = 'info' | 'live' | 'ok' | 'no' | 'warn';

const DAY = 86_400_000;
const POLL_MS = 5_000;
const isOpen = (status: RunStatus) => (OPEN_RUN_STATUSES as readonly RunStatus[]).includes(status);
const SPEND_ORDER: readonly SpendSource[] = ['plan', 'welcome', 'pack'];

/** Where this fee comes from now, by source: 「这次从赠送余额扣 200（剩 1,800）」. */
export function payWords(payFrom: ViewerState['payFrom'], b: Words, locale: Locale): string | null {
  if (!payFrom || payFrom.length === 0) return null;
  const n = (value: number) => formatNumber(value, locale);
  return fill(b.pay.parts, { parts: payFrom.map((part) => fill(b.pay.part, { source: b.pay.source[part.source], n: n(part.amount), left: n(part.left) })).join(b.pay.partJoiner) });
}

/** What a run was paid from: 「从赠送余额」. */
function paidFromWords(run: ViewerRun, b: Words): string {
  return fill(b.pay.from, { sources: run.paidFrom.map((part) => fill(b.pay.fromSource, { source: b.pay.source[part.source] })).join(b.pay.fromJoiner) });
}

/** The card's frame (`.brun`): its badge and line, then what it says. */
function Frame({ tone, badge, line, live = false, children }: { tone: Tone; badge: ReactNode; line?: ReactNode; live?: boolean; children: ReactNode }) {
  return (
    <section className={`bt-run is-${tone}`} aria-live={live ? 'polite' : undefined}>
      <div className="bt-run-h">
        {badge}
        {line}
      </div>
      {children}
    </section>
  );
}

function Snap({ icon = 'camera', children }: { icon?: 'camera' | 'book'; children: ReactNode }) {
  return (
    <span className="bt-snap">
      <Icon name={icon} className="" />
      {children}
    </span>
  );
}

function Reason({ label, ok = false, warn = false, children }: { label: string; ok?: boolean; warn?: boolean; children: ReactNode }) {
  return (
    <blockquote className={`bt-reason${ok ? ' is-ok' : warn ? ' is-warn' : ''}`}>
      <b>{label}</b>
      {children}
    </blockquote>
  );
}

export interface EntryCardProps {
  item: PublicBounty;
  viewer: ViewerState;
  now: number;
  /** Opens the appeal dialog for this run, or for the entry's rejection. */
  onAppeal: (target: { runId: string } | { entryId: string }, until: string) => void;
}

/**
 * 参赛卡 (v47 `joined` … `appeal-no`; docs/design/bounties.md §7.1): the top
 * of the page for someone who entered, as their entry and its latest run
 * stand. A run in progress is asked about every 5 seconds and the page is
 * reloaded when it ends. Never a question, an answer or which ones failed.
 */
export function EntryCard({ item, viewer, now, onAppeal }: EntryCardProps) {
  const { t, locale } = useI18n();
  const b = t.bounties;
  const c = b.card;
  const router = useRouter();
  const entry = viewer.entry!;
  const latest = viewer.runs[0] ?? null;
  const [starting, setStarting] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [noCredit, setNoCredit] = useState(false);
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const n = (value: number) => formatNumber(value, locale);
  const fee = n(item.runFeeCredits);
  const gap = gapWords(item.runCooldownMinutes, b);
  const open = item.status === 'live' || item.status === 'full';
  const left = fill(plural(viewer.runsLeft, c.runsLeft), { n: viewer.runsLeft });
  const ordinal = (run: ViewerRun) => {
    const counted = viewer.runs.filter((other) => other.status !== 'error' && other.status !== 'cancelled');
    const before = viewer.runsUsed - counted.length;
    return before + counted.filter((other) => other.createdAt <= run.createdAt).length;
  };
  const snap = (run: ViewerRun) => <Snap>{fill(c.snap, { ree: entry.reeName, when: formatTodayOrDate(run.snapshotAt, now, locale), n: run.snapshotSources })}</Snap>;
  const reeLine = <Snap icon="book">{fill(entry.reePublic ? c.reeLine.public : c.reeLine.private, { ree: entry.reeName })}</Snap>;
  const runCode = (run: ViewerRun) => `RUN-${run.id.replace(/-/g, '').slice(0, 4).toUpperCase()}`;
  /* A failed run may be appealed within 14 days of its end, each once, while the bounty's three are not used up (§4). */
  const runAppeal = (run: ViewerRun) => viewer.appeals.find((one) => one.kind === 'run' && one.runId === run.id);
  const appealUntil = (run: ViewerRun) => (run.finishedAt ? new Date(new Date(run.finishedAt).getTime() + BOUNTY_LIMITS.appealDays * DAY).toISOString() : null);
  const canAppealRun = (run: ViewerRun) => {
    const until = appealUntil(run);
    return run.status === 'failed' && !runAppeal(run) && until !== null && new Date(until).getTime() > now && viewer.appealsLeft > 0;
  };
  /* The failed runs before the latest that can still be appealed, or were: each with its appeal link or its appeal. */
  const earlier = viewer.runs.slice(1).filter((run) => run.status === 'failed' && (canAppealRun(run) || runAppeal(run)?.status === 'open'));
  const earlierRuns = earlier.length > 0 && (
    <div className="bt-earlier">
      <b>{c.fail.earlier}</b>
      <ul>
        {earlier.map((run) => {
          const appeal = runAppeal(run);
          const until = appealUntil(run)!;
          return (
            <li key={run.id}>
              <span>{fill(c.fail.earlierRun, { n: ordinal(run), passed: run.passedCount ?? 0, total: run.totalCount, date: formatShortDate(run.finishedAt!, now, locale) })}</span>
              {appeal ? (
                <span className="bt-fine">{c.appealSent.badge}</span>
              ) : (
                <button type="button" className="bt-textlink" onClick={() => onAppeal({ runId: run.id }, until)}>
                  <Icon name="msg" className="" />
                  {fill(c.fail.earlierAppeal, { date: formatShortDate(until, now, locale) })}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );

  /* A run in progress: ask how far it got every 5 seconds; when it is done, the page reloads with its result. */
  const running = latest && isOpen(latest.status) ? latest.id : null;
  useEffect(() => {
    if (!running) return;
    let stop = false;
    const ask = async () => {
      const answer = await api<RunProgress>(`/api/bounties/runs/${running}`);
      if (stop || !answer.ok) return;
      setProgress(answer.data);
      if (!isOpen(answer.data.status)) router.refresh();
    };
    const timer = window.setInterval(ask, POLL_MS);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [running, router]);

  const start = async () => {
    setStarting(true);
    setRefused(null);
    const answer = await api<{ runId?: string; error?: string }>(`/api/bounties/entries/${entry.id}/runs`, { method: 'POST', json: { fee: item.runFeeCredits } });
    setStarting(false);
    if (answer.ok) {
      setNoCredit(false);
      router.refresh();
      return;
    }
    if (answer.status === 402) {
      setNoCredit(true);
      return;
    }
    const code = answer.data.error ?? 'failed';
    setRefused(code);
    if (code === 'fee_changed') router.refresh();
  };

  const startButton = (label: string, icon: 'play' | 'refresh') => {
    if (viewer.runsLeft === 0) return null;
    if (viewer.cooldownEndsAt) {
      return (
        <Button look="primary" icon="clock" disabled>
          {fill(c.fail.wait, { when: clockOrDate(viewer.cooldownEndsAt, now, locale) })}
        </Button>
      );
    }
    return (
      <Button look="primary" icon={icon} busy={starting} disabled={!open} onClick={start}>
        {label}
      </Button>
    );
  };
  const refusal = refused && (
    <Note tone="err" role="alert">
      {b.errors[refused as keyof Words['errors']] ?? b.errors.failed}
    </Note>
  );

  /* ---- ended early: the Ree was deleted or taken down mid-run ---- */
  if (entry.status === 'withdrawn' || entry.status === 'disqualified') {
    if (latest?.errorCode === 'ree_taken_down') {
      return (
        <Frame tone="no" badge={<Badge tone="err" icon="alert">{c.error.badge}</Badge>} line={snap(latest)}>
          <h2>{c.error.takenDownTitle}</h2>
          <p>{fill(c.error.takenDownBody, { fee: n(latest.feeCredits) })}</p>
        </Frame>
      );
    }
    return (
      <Frame tone="no" badge={<Badge tone="err" icon="close">{c.fail.badge}</Badge>} line={latest ? snap(latest) : reeLine}>
        <p>{c.fail.reeGone}</p>
      </Frame>
    );
  }

  /* ---- not enough credits to start (after a 402) ---- */
  if (noCredit) {
    const parts = SPEND_ORDER.filter((source) => source !== 'plan' || viewer.balance.plan > 0).map((source) => fill(b.pay.balancePart, { source: b.pay.source[source].trim(), n: n(viewer.balance[source]) }));
    const total = SPEND_ORDER.reduce((sum, source) => sum + viewer.balance[source], 0);
    return (
      <Frame tone="warn" badge={<Badge tone="warn" icon="coins">{c.nocredit.badge}</Badge>} line={reeLine}>
        <h2>{fill(c.nocredit.title, { total: n(total), parts: parts.join(' · '), fee })}</h2>
        <p>{c.nocredit.body}</p>
        <div className="bt-run-f">
          <Link href="/settings?tab=balance" className={buttonClass('primary')}>
            <Icon name="coins" className="" />
            {c.nocredit.topUp}
          </Link>
          <span className="bt-fine">{left}</span>
        </div>
      </Frame>
    );
  }

  /* ---- a run in progress ---- */
  if (latest && isOpen(latest.status)) {
    const status = progress?.status ?? latest.status;
    const done = Math.min(progress?.done ?? latest.done, latest.totalCount);
    const total = latest.totalCount;
    const grading = status === 'grading' || done >= total;
    const heading = status === 'queued' ? c.run.queued : grading ? fill(c.run.grading, { n: total }) : fill(c.run.question, { i: done + 1, n: total });
    const body = status === 'queued' ? c.run.queuedBody : grading ? fill(c.run.gradingBody, { n: total }) : fill(c.run.body, { i: done + 1, n: total });
    return (
      <Frame
        tone="live"
        live
        badge={
          <Badge tone="info">
            <i className="ui-spinner" aria-hidden="true" />
            {c.run.badge}
          </Badge>
        }
        line={snap(latest)}
      >
        <h2>{heading}</h2>
        <GridProgress total={total} done={done} active={status === 'running'} />
        <p>{body}</p>
        <dl className="bt-kv">
          <dt>{c.run.charged}</dt>
          <dd>{fill(c.run.chargedValue, { fee: n(latest.feeCredits), from: paidFromWords(latest, b) })}</dd>
          <dt>{c.run.started}</dt>
          <dd>{fill(c.run.startedValue, { when: formatTodayOrDate(latest.createdAt, now, locale), n: ordinal(latest) })}</dd>
          <dt>{c.run.place}</dt>
          <dd>{c.run.placeValue}</dd>
        </dl>
        <p className="bt-fine">{c.run.leave}</p>
      </Frame>
    );
  }

  /* ---- passed: make it public, review, payout ---- */
  if (entry.status === 'pending_review' || entry.status === 'approved' || entry.status === 'awarded') {
    const passing = viewer.runs.find((run) => run.status === 'passed') ?? latest;
    const reward = n(item.rewardCredits);
    /* Approved by an appeal against its rejection: the appeal's answer stays on top until the reward is paid. */
    const overturned = entry.status === 'approved' ? viewer.appeals.find((one) => one.kind === 'rejection' && one.entryId === entry.id && one.status === 'overturned') : undefined;
    if (overturned) return <AppealCard appeal={overturned} reason={null} line={passing ? snap(passing) : reeLine} viewer={viewer} now={now} reward={reward} entry={entry} passedAt={passing?.finishedAt ?? null} />;
    const stage = entry.status === 'awarded' ? 'paid' : entry.status === 'approved' ? 'approved' : entry.reePublic ? 'review' : 'pass';
    /* The admin asked for more (§2.2 「要求补充」): the place is kept until `slotHeldUntil`. */
    const more = entry.status === 'pending_review' && entry.reviewNote !== null && entry.slotHeldUntil !== null;
    if (more) {
      return (
        <Frame tone="warn" badge={<Badge tone="ok" icon="trophy">{c.pass.badge}</Badge>} line={passing ? snap(passing) : reeLine}>
          {passing && <ScoreBlock tone="ok" value={`${passing.passedCount ?? passing.totalCount} / ${passing.totalCount}`} note={fill(c.pass.scoreNote, { score: passing.score ?? 100, n: ordinal(passing) })} />}
          <h2>{c.pass.more}</h2>
          <Reason warn label={c.pass.moreNote}>{entry.reviewNote}</Reason>
          <PassSteps entryAt={entry} passedAt={passing?.finishedAt ?? null} stage={entry.reePublic ? 'review' : 'pass'} now={now} />
          <div className="bt-run-f">
            <Link href={`/rees/${entry.reeId}/settings`} className={buttonClass('primary')}>
              <Icon name="pen" className="" />
              {c.pass.moreEdit}
            </Link>
            <span className="bt-fine">{fill(c.pass.moreFine, { date: formatShortDate(entry.slotHeldUntil!, now, locale) })}</span>
          </div>
        </Frame>
      );
    }
    return (
      <Frame tone="ok" badge={<Badge tone="ok" icon="trophy">{c.pass.badge}</Badge>} line={passing ? snap(passing) : reeLine}>
        {passing && <ScoreBlock tone="ok" value={`${passing.passedCount ?? passing.totalCount} / ${passing.totalCount}`} note={fill(c.pass.scoreNote, { score: passing.score ?? 100, n: ordinal(passing) })} />}
        <h2>{fill(c.pass[stage], { reward })}</h2>
        <PassSteps entryAt={entry} passedAt={passing?.finishedAt ?? null} stage={stage} now={now} />
        <div className="bt-run-f">
          {stage === 'pass' && (
            <>
              <Link href={`/rees/${entry.reeId}/settings`} className={buttonClass('primary')}>
                <Icon name="globe" className="" />
                {c.pass.publish}
              </Link>
              <span className="bt-fine">{fill(c.pass.passFine, { reward, date: entry.slotHeldUntil ? formatShortDate(entry.slotHeldUntil, now, locale) : '—', days: item.keepPublicDays })}</span>
            </>
          )}
          {stage === 'review' && <span className="bt-fine">{c.pass.reviewFine}</span>}
          {stage === 'approved' && <span className="bt-fine">{c.pass.approvedFine}</span>}
          {stage === 'paid' && (
            <>
              <Link href="/settings?tab=balance" className={buttonClass('primary')}>
                <Icon name="wallet" className="" />
                {c.pass.withdraw}
              </Link>
              <span className="bt-fine">{fill(c.pass.paidFine, { date: entry.keepPublicUntil ? formatShortDate(entry.keepPublicUntil, now, locale) : '—' })}</span>
            </>
          )}
        </div>
      </Frame>
    );
  }

  /* ---- rejected, and its appeal ---- */
  if (entry.status === 'rejected') {
    const appeal = viewer.appeals.find((one) => one.kind === 'rejection' && one.entryId === entry.id && (one.rejectionNo ?? entry.rejections) === entry.rejections);
    const run = viewer.runs.find((one) => one.status === 'passed') ?? latest;
    /* An admin's rejection shows their note; one re0 applied (a deadline, a deleted Ree, the account) says which. */
    const auto = entry.rejectReason && entry.rejectReason !== 'review' ? entry.rejectReason : null;
    const reason = auto ? <p>{c.rejected.why[auto]}</p> : entry.reviewNote ? <Reason label={c.rejected.note}>{entry.reviewNote}</Reason> : null;
    if (appeal) return <AppealCard appeal={appeal} reason={reason} line={run ? snap(run) : reeLine} viewer={viewer} now={now} reward={n(item.rewardCredits)} />;
    const until = entry.reviewedAt ? new Date(new Date(entry.reviewedAt).getTime() + BOUNTY_LIMITS.appealDays * DAY).toISOString() : null;
    const canAppeal = until !== null && new Date(until).getTime() > now && viewer.appealsLeft > 0;
    return (
      <Frame tone="no" badge={<Badge tone="err" icon="close">{c.rejected.badge}</Badge>} line={run ? snap(run) : reeLine}>
        <h2>{c.rejected.title}</h2>
        {reason}
        <p>{c.rejected.body}</p>
        <div className="bt-run-f">
          {canAppeal && (
            <Button look="primary" icon="msg" onClick={() => onAppeal({ entryId: entry.id }, until!)}>
              {c.rejected.appeal}
            </Button>
          )}
          <span className="bt-fine">{canAppeal ? fill(c.rejected.until, { date: formatShortDate(until!, now, locale) }) : viewer.appealsLeft === 0 ? c.rejected.noneLeft : c.rejected.closed}</span>
        </div>
      </Frame>
    );
  }

  /*
   * ---- closed with the bounty before any run passed (§2.2) ----
   * No more runs; the latest one's score and its appeal stay, and so do the
   * earlier ones still within their 14 days. The Ree is free for another
   * bounty now.
   */
  if (entry.status === 'closed') {
    const failedRun = latest?.status === 'failed' ? latest : null;
    const appeal = failedRun ? runAppeal(failedRun) : undefined;
    const canAppeal = failedRun ? canAppealRun(failedRun) : false;
    /* Some failed run may still be appealed, or an appeal is waiting: a pass would bring the entry back to review (§4). */
    const pending = viewer.runs.some((run) => run.status === 'failed' && (canAppealRun(run) || runAppeal(run)?.status === 'open'));
    return (
      <Frame tone="no" badge={<Badge tone="mute" icon="close">{c.closed.badge}</Badge>} line={failedRun ? snap(failedRun) : reeLine}>
        {failedRun && <ScoreBlock tone="err" value={`${failedRun.passedCount ?? 0} / ${failedRun.totalCount}`} note={fill(c.fail.scoreNote, { score: failedRun.score ?? 0 })} />}
        <h2>{item.status === 'cancelled' ? c.closed.cancelled : c.closed.ended}</h2>
        <p>{fill(pending ? c.closed.bodyAppeal : c.closed.body, { ree: entry.reeName })}</p>
        <p className="bt-fine">{pending ? c.closed.freeAppeal : c.closed.free}</p>
        {appeal && <RunAppeal appeal={appeal} />}
        {canAppeal && (
          <button type="button" className="bt-textlink" onClick={() => onAppeal({ runId: failedRun!.id }, appealUntil(failedRun!)!)}>
            <Icon name="msg" className="" />
            {c.fail.appeal}
          </button>
        )}
        {earlierRuns}
      </Frame>
    );
  }

  /* ---- a system error: refunded, not counted ---- */
  if (latest?.status === 'error') {
    const title = latest.errorCode === 'queue_timeout' ? c.error.queueTitle : fill(c.error.title, { i: Math.min(latest.done + 1, latest.totalCount), n: latest.totalCount });
    return (
      <Frame tone="no" badge={<Badge tone="err" icon="alert">{c.error.badge}</Badge>} line={snap(latest)}>
        <h2>{title}</h2>
        <p>{fill(c.error.body, { fee: n(latest.feeCredits), gap })}</p>
        {refusal}
        <div className="bt-run-f">
          {startButton(c.error.restart, 'refresh')}
          <span className="bt-fine">
            {left} · {fill(c.error.code, { code: runCode(latest) })}
          </span>
        </div>
        {earlierRuns}
      </Frame>
    );
  }

  /* ---- not passed, perhaps waiting out the gap ---- */
  if (latest?.status === 'failed') {
    const appeal = runAppeal(latest);
    const until = appealUntil(latest);
    const canAppeal = canAppealRun(latest);
    return (
      <Frame tone="no" badge={<Badge tone="err" icon="close">{c.fail.badge}</Badge>} line={snap(latest)}>
        <ScoreBlock tone="err" value={`${latest.passedCount ?? 0} / ${latest.totalCount}`} note={fill(c.fail.scoreNote, { score: latest.score ?? 0 })} />
        <p>{latest.errorCode === 'ree_gone' ? c.fail.reeGone : c.fail.body}</p>
        {viewer.cooldownEndsAt && viewer.runsLeft > 0 && (
          <Note tone="warn" icon="clock">
            {fill(c.fail.cooldown, { gap, when: formatTodayOrDate(viewer.cooldownEndsAt, now, locale) })}
          </Note>
        )}
        {appeal && <RunAppeal appeal={appeal} />}
        {refusal}
        <div className="bt-run-f">
          {startButton(fill(c.fail.retry, { fee }), 'refresh')}
          <Link href={`/rees/${entry.reeId}/knowledge`} className={buttonClass('secondary')}>
            <Icon name="book" className="" />
            {c.fail.knowledge}
          </Link>
          <span className="bt-fine">{viewer.runsLeft === 0 ? c.fail.noRuns : `${left} · ${fill(c.fail.fine, { gap, fee: n(latest.feeCredits) })}`}</span>
        </div>
        {canAppeal && (
          <button type="button" className="bt-textlink" onClick={() => onAppeal({ runId: latest.id }, until!)}>
            <Icon name="msg" className="" />
            {c.fail.appeal}
          </button>
        )}
        {earlierRuns}
      </Frame>
    );
  }

  /* ---- entered: ready to start ---- */
  const pay = payWords(viewer.payFrom, b, locale);
  return (
    <Frame tone="info" badge={<Badge tone="info" icon="check">{c.joined.badge}</Badge>} line={reeLine}>
      <h2>{c.joined.title}</h2>
      <p>{fill(c.joined.body, { n: item.questionCount })}</p>
      {refusal}
      <div className="bt-run-f">
        {startButton(fill(c.joined.start, { fee }), 'play')}
        <span className="bt-fine">{viewer.runsLeft === 0 ? c.fail.noRuns : [left, pay, c.joined.place].filter(Boolean).join(' · ')}</span>
      </div>
      {earlierRuns}
    </Frame>
  );
}

/** The four steps after a pass (O2: approved shows step 3 done and step 4 「处理中」). */
function PassSteps({ entryAt, passedAt, stage, now }: { entryAt: NonNullable<ViewerState['entry']>; passedAt: string | null; stage: 'pass' | 'review' | 'approved' | 'paid'; now: number }) {
  const { t, locale } = useI18n();
  const s = t.bounties.card.pass.steps;
  const when = (value: string | null) => (value ? formatTodayOrDate(value, now, locale) : '');
  const day = (value: string | null) => (value ? formatShortDate(value, now, locale) : '');
  const publicAt = entryAt.reviewDueAt ? new Date(new Date(entryAt.reviewDueAt).getTime() - BOUNTY_LIMITS.reviewDays * DAY).toISOString() : null;
  const order = { pass: 1, review: 2, approved: 3, paid: 4 }[stage];
  const state = (index: number): StepState => (index < order ? 'done' : index === order ? 'active' : 'todo');
  return (
    <StepList
      steps={[
        { label: s.passed, note: when(passedAt), state: 'done' },
        { label: s.public, note: state(1) === 'done' ? when(publicAt) : s.publicTodo, state: state(1) },
        { label: s.review, note: state(2) === 'done' ? fill(s.reviewDone, { date: day(entryAt.approvedAt) }) : s.reviewTodo, state: state(2) },
        { label: s.paid, note: state(3) === 'done' ? fill(s.paidDone, { date: day(entryAt.awardedAt) }) : state(3) === 'active' ? s.paidBusy : s.paidTodo, state: state(3) },
      ]}
    />
  );
}

/** A rejection's appeal: sent, upheld or overturned (v47 `appeal-sent`, `appeal-no`, `appeal-ok`). */
function AppealCard({ appeal, reason, line, viewer, now, reward, entry, passedAt = null }: { appeal: ViewerAppeal; reason: ReactNode; line: ReactNode; viewer: ViewerState; now: number; reward: string; entry?: NonNullable<ViewerState['entry']>; passedAt?: string | null }) {
  const { t, locale } = useI18n();
  const c = t.bounties.card;
  if (appeal.status === 'open') {
    return (
      <Frame tone="live" badge={<Badge tone="info" icon="clock">{c.appealSent.badge}</Badge>} line={line}>
        <h2>{c.appealSent.title}</h2>
        {reason}
        <p>{fill(c.appealSent.yours, { note: appeal.note })}</p>
        <p className="bt-fine">{fill(c.appealSent.fine, { date: formatShortDate(appeal.createdAt, now, locale), n: viewer.appealsLeft })}</p>
      </Frame>
    );
  }
  if (appeal.status === 'overturned') {
    return (
      <Frame tone="ok" badge={<Badge tone="ok" icon="check">{c.appealOk.badge}</Badge>} line={line}>
        <h2>{fill(c.appealOk.title, { reward })}</h2>
        {appeal.decisionNote && (
          <Reason ok label={c.rejected.note}>
            {appeal.decisionNote}
          </Reason>
        )}
        {entry && <PassSteps entryAt={entry} passedAt={passedAt} stage="approved" now={now} />}
      </Frame>
    );
  }
  return (
    <Frame tone="no" badge={<Badge tone="err" icon="close">{c.appealNo.badge}</Badge>} line={line}>
      <h2>{c.appealNo.title}</h2>
      {appeal.decisionNote && <Reason label={c.rejected.note}>{appeal.decisionNote}</Reason>}
      <p className="bt-fine">{c.appealNo.fine}</p>
    </Frame>
  );
}

/** A failed run's appeal, inside its card: sent, or how it was decided. */
function RunAppeal({ appeal }: { appeal: ViewerAppeal }) {
  const { t } = useI18n();
  const c = t.bounties.card;
  if (appeal.status === 'open') {
    return (
      <Note tone="info" icon="clock">
        <b>{c.appealSent.badge}</b> · {c.appealSent.title}
      </Note>
    );
  }
  const title = appeal.status === 'partial' ? c.appealNo.partialTitle : appeal.status === 'upheld' ? c.appealNo.runTitle : c.appealOk.badge;
  return (
    <Reason ok={appeal.status === 'overturned'} label={title}>
      {appeal.decisionNote ?? c.appealNo.fine}
    </Reason>
  );
}
