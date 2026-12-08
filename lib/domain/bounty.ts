/**
 * Bounties (悬赏, docs/design/bounties.md), free of the database: the
 * statuses and the moves between them, who and which Ree may enter, when a
 * run may start, how a question and a run pass, the score, places, the
 * cooldown, the keep-public period and the deadline. The services hold the
 * locks and write the rows; every rule they apply is here.
 */
import { regrade } from '@/lib/domain/answer-grade';

/* ------------------------------------------------------------ statuses */

/** A bounty (§2.1). `full`: every place is held by a run, a pass waiting for review or a winner. */
export const BOUNTY_STATUSES = ['draft', 'live', 'paused', 'full', 'ended', 'cancelled'] as const;
export type BountyStatus = (typeof BOUNTY_STATUSES)[number];

/**
 * An entry (§2.2): `approved` is confirmed by review and waits for the
 * payout step (O2). `closed`: still `entered`, with no run going, when its
 * bounty ended or was cancelled; its Ree is free to enter another bounty.
 */
export const ENTRY_STATUSES = ['entered', 'pending_review', 'approved', 'awarded', 'rejected', 'withdrawn', 'disqualified', 'closed'] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];
/** The entries that count as a person's one entry in a bounty (O10). Which keep a Ree out of other bounties: `keepsReeOut`. */
export const ACTIVE_ENTRY_STATUSES = ['entered', 'pending_review', 'approved', 'awarded'] as const satisfies readonly EntryStatus[];
/** The entries that hold a place: a pass waiting for review or payout, and a winner. */
export const PLACE_ENTRY_STATUSES = ['pending_review', 'approved', 'awarded'] as const satisfies readonly EntryStatus[];
/** The entries that keep their Ree out of every other bounty until they are decided (`bounty_entry_ree_open_key`). */
export const OPEN_ENTRY_STATUSES = ['entered', 'pending_review', 'approved'] as const satisfies readonly EntryStatus[];
/** Where an `entered` entry closes: its bounty is over. */
export const OVER_BOUNTY_STATUSES = ['ended', 'cancelled'] as const satisfies readonly BountyStatus[];

/** A run (§2.3). */
export const RUN_STATUSES = ['queued', 'running', 'grading', 'passed', 'failed', 'error', 'cancelled'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
/** A run not finished yet: it holds a place, and its person may not start another. */
export const OPEN_RUN_STATUSES = ['queued', 'running', 'grading'] as const satisfies readonly RunStatus[];
/** The runs that count towards a person's runs: `error` and `cancelled` were re0's doing or never ran (Q3). */
export const COUNTED_RUN_STATUSES = ['queued', 'running', 'grading', 'passed', 'failed'] as const satisfies readonly RunStatus[];

/** What a run did with its place: held while it runs, kept by a pass, released by anything else. It moves from `held` once. An admin's trial run never has one (`none`). */
export const SLOT_STATES = ['held', 'kept', 'released', 'none'] as const;
export type SlotState = (typeof SLOT_STATES)[number];

/** Whether a failed run's cooldown notice is still due (§10.2). Null on every other run. */
export const COOLDOWN_NOTICE_STATES = ['pending', 'sent', 'skipped'] as const;
export type CooldownNoticeState = (typeof COOLDOWN_NOTICE_STATES)[number];

/** How a run answered one question. */
export const BOUNTY_ANSWER_STATES = ['queued', 'answering', 'answered', 'no_answer', 'failed'] as const;
export type BountyAnswerState = (typeof BOUNTY_ANSWER_STATES)[number];

/** An appeal (§4): of a failed run, or of a rejection. */
export const APPEAL_KINDS = ['run', 'rejection'] as const;
export type AppealKind = (typeof APPEAL_KINDS)[number];
export const APPEAL_STATUSES = ['open', 'upheld', 'overturned', 'partial'] as const;
export type AppealStatus = (typeof APPEAL_STATUSES)[number];

/** Why an account may no longer enter bounties (§11.1). */
export const BAN_REASONS = ['keep_public', 'violation', 'multi_account'] as const;
export type BanReason = (typeof BAN_REASONS)[number];

/**
 * The bans that also stop every payout of the account while they last
 * (§5.4, §11.1): a violation and one person's several accounts. A
 * `keep_public` ban bars bounties only.
 */
export const PAYOUT_BLOCKING_BANS = ['violation', 'multi_account'] as const satisfies readonly BanReason[];

export function banBlocksPayouts(reason: BanReason | null | undefined): boolean {
  return reason !== null && reason !== undefined && (PAYOUT_BLOCKING_BANS as readonly string[]).includes(reason);
}

/** A question the Ree should answer, or one out of scope it should decline (O3). */
export const QUESTION_KINDS = ['answer', 'decline'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

/** Where a run was started. */
export const RUN_SOURCES = ['web', 'mcp'] as const;
export type RunSource = (typeof RUN_SOURCES)[number];

/** The subjects a bounty is filed under (O12), in the mock-up's order: a fixed list, each with its icon and hue. */
export const BOUNTY_SUBJECTS = ['paleo', 'history', 'astro', 'botany', 'ling', 'law', 'other'] as const;
export type BountySubject = (typeof BOUNTY_SUBJECTS)[number];

/* -------------------------------------------------------------- limits */

export const BOUNTY_LIMITS = {
  questions: { min: 5, max: 10 },
  declineQuestions: { max: 2 },
  variants: { min: 1, max: 3 },
  rubricLines: { min: 1, max: 6 },
  knowledgePoints: { min: 3, max: 10 },
  questionChars: 300,
  referenceChars: 4_000,
  rubricLineChars: 200,
  appealChars: 1_000,
  /** Appeals one person may make in one bounty. */
  appealsPerBounty: 3,
  appealDays: 14,
  reviewDays: 7,
  /** How long a pass keeps its place while its Ree is private, or while more is asked for. */
  holdDays: 14,
  /** A run waiting for its grading model gives up after this (§3.4). */
  gradingWaitHours: 6,
  attemptsPerQuestion: 3,
} as const;

/** What a new bounty starts with in the console (O9; the fee, runs, cooldown and keep-public days were decided 2026-11-29). */
export const BOUNTY_DEFAULTS = {
  rewardCredits: 20_000,
  maxWinners: 5,
  runFeeCredits: 200,
  maxRunsPerUser: 3,
  runCooldownMinutes: 360,
  keepPublicDays: 90,
  passRule: { accuracy: 7, citation: 6 },
  /** The site-wide cap on budgets not yet paid out (O9). */
  maxOpenBudget: 1_000_000,
} as const;

export interface PassRule {
  accuracy: number;
  citation: number;
}

/* --------------------------------------------------------------- moves */

const BOUNTY_NEXT: Record<BountyStatus, readonly BountyStatus[]> = {
  draft: ['live'],
  live: ['paused', 'full', 'ended', 'cancelled'],
  paused: ['live', 'ended', 'cancelled'],
  full: ['live', 'ended', 'cancelled'],
  ended: [],
  cancelled: [],
};

export function canMoveBounty(from: BountyStatus, to: BountyStatus): boolean {
  return BOUNTY_NEXT[from].includes(to);
}

const ENTRY_NEXT: Record<EntryStatus, readonly EntryStatus[]> = {
  /* Closed when its bounty ends or is cancelled with no run of it going (§2.2). */
  entered: ['pending_review', 'withdrawn', 'disqualified', 'closed'],
  /* A pass: confirmed, rejected (by review, a lapsed hold, a deleted Ree or a ban), or disqualified. */
  pending_review: ['approved', 'rejected', 'disqualified'],
  approved: ['awarded', 'rejected', 'disqualified'],
  awarded: [],
  /* An appeal that overturns a rejection goes straight to payout (O17). */
  rejected: ['approved'],
  withdrawn: [],
  disqualified: [],
  /* An appeal that turns one of its failed runs into a pass sends it to review, as it would an `entered` one (§4). */
  closed: ['pending_review'],
};

export function canMoveEntry(from: EntryStatus, to: EntryStatus): boolean {
  return ENTRY_NEXT[from].includes(to);
}

/**
 * Whether an entry keeps its Ree out of another bounty (§2.2): exactly what
 * `bounty_entry_ree_open_key` holds, whatever its bounty's status, so the
 * enter dialog never offers what the insert would refuse. An `entered` entry
 * of a bounty that is over is closed with it, or when its last run ends.
 */
export function keepsReeOut(entry: { status: EntryStatus }): boolean {
  return (OPEN_ENTRY_STATUSES as readonly EntryStatus[]).includes(entry.status);
}

const RUN_NEXT: Record<RunStatus, readonly RunStatus[]> = {
  queued: ['running', 'error', 'cancelled'],
  running: ['grading', 'failed', 'error'],
  grading: ['passed', 'failed', 'error'],
  passed: [],
  /* An appeal that marks every question passed turns a failed run into a pass (§4); its cooldown notice goes with it (`cooldown_notice` is null, `bounty_run_cooldown_check`). */
  failed: ['passed'],
  error: [],
  cancelled: [],
};

export function canMoveRun(from: RunStatus, to: RunStatus): boolean {
  return RUN_NEXT[from].includes(to);
}

/** A run's place once it ends: kept by a pass, given back by anything else; an admin's trial run never had one. */
export function slotAfter(status: RunStatus, trial = false): SlotState {
  if (trial) return 'none';
  if ((OPEN_RUN_STATUSES as readonly RunStatus[]).includes(status)) return 'held';
  return status === 'passed' ? 'kept' : 'released';
}

/* -------------------------------------------------------------- places */

export interface Places {
  maxWinners: number;
  /** Places held by open runs, passes waiting for review or payout, and winners. */
  slotsTaken: number;
}

export function placesLeft(places: Places): number {
  return Math.max(0, places.maxWinners - places.slotsTaken);
}

/**
 * A live or full bounty's status after its places changed: full while every
 * place is taken, live otherwise. Paused, ended and cancelled stay as they
 * are; a bounty past its deadline is the deadline sweep's to end.
 */
export function statusForPlaces(status: BountyStatus, places: Places): BountyStatus {
  if (status !== 'live' && status !== 'full') return status;
  return placesLeft(places) === 0 ? 'full' : 'live';
}

/** The reward pool: what a bounty may pay out at most (Q15). */
export function budgetOf(rewardCredits: number, maxWinners: number): number {
  return rewardCredits * maxWinners;
}

/* ---------------------------------------------------------- deadlines */

/** Bounty dates are days in Singapore (UTC+8, no daylight saving): a deadline is the end of that day there (O14). */
const DEADLINE_OFFSET_MS = 8 * 3_600_000;

/** `2026-12-31` → 2026-12-31 23:59:59.999 in UTC+8; null for anything that is not a real date. */
export function deadlineFor(day: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const start = Date.UTC(year, month - 1, date);
  const check = new Date(start);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== date) return null;
  return new Date(start + 86_400_000 - 1 - DEADLINE_OFFSET_MS);
}

/** The day a deadline falls on in UTC+8, as the console's date field shows it. */
export function deadlineDay(deadline: Date): string {
  return new Date(deadline.getTime() + DEADLINE_OFFSET_MS).toISOString().slice(0, 10);
}

export function isPastDeadline(deadline: Date, now: Date): boolean {
  return now.getTime() > deadline.getTime();
}

/* ------------------------------------------------------------ entering */

export type EntryRefusal =
  | 'signed_out'
  | 'banned'
  | 'staff'
  | 'closed'
  | 'already_entered'
  | 'not_owner'
  | 'ree_gone'
  | 'ree_taken_down'
  | 'ree_not_ready'
  | 'ree_in_other_bounty'
  | 'ree_has_won'
  | 'ree_entered_before';

export interface EntryContext {
  bounty: { status: BountyStatus; deadlineAt: Date };
  /** The person entering; null when signed out. */
  user: { id: string; role: string; disabled: boolean; banned: boolean; administrator: boolean } | null;
  /** Whether this person already has an active entry in this bounty (O10). */
  hasActiveEntry: boolean;
  ree: {
    ownerId: string;
    deletedAt: Date | null;
    moderatedAt: Date | null;
    /** Sources answers may use: ready, enabled, not in the trash. */
    readySources: number;
    /** An entry of this Ree in another bounty that keeps it out (`keepsReeOut`). */
    inOtherBounty: boolean;
    /** This Ree won a bounty before (Q6). */
    hasWon: boolean;
    /** This Ree was entered in this bounty before (rejected, withdrawn, disqualified or closed): `unique (bounty_id, ree_id)`. */
    enteredHereBefore: boolean;
  };
}

/** Why this person may not enter this Ree (O7, Q6, §11.1), or null when they may. Checked in this order, so the page shows the first that applies. */
export function entryRefusal(context: EntryContext, now: Date): EntryRefusal | null {
  const { bounty, user, ree } = context;
  if (!user || user.disabled) return 'signed_out';
  if (user.administrator || user.role === 'official') return 'staff';
  if (user.banned) return 'banned';
  if (bounty.status !== 'live' && bounty.status !== 'full') return 'closed';
  if (isPastDeadline(bounty.deadlineAt, now)) return 'closed';
  if (context.hasActiveEntry) return 'already_entered';
  if (ree.ownerId !== user.id) return 'not_owner';
  if (ree.deletedAt) return 'ree_gone';
  if (ree.moderatedAt) return 'ree_taken_down';
  if (ree.enteredHereBefore) return 'ree_entered_before';
  if (ree.hasWon) return 'ree_has_won';
  if (ree.inOtherBounty) return 'ree_in_other_bounty';
  if (ree.readySources === 0) return 'ree_not_ready';
  return null;
}

/* -------------------------------------------------------- starting a run */

export type RunRefusal =
  | 'staff'
  | 'banned'
  | 'paused'
  | 'ended'
  | 'not_entered'
  | 'ree_gone'
  | 'ree_taken_down'
  | 'ree_not_ready'
  | 'busy'
  | 'no_runs'
  | 'cooldown'
  | 'no_slot'
  | 'fee_changed';

export interface RunContext {
  bounty: { status: BountyStatus; deadlineAt: Date; runFeeCredits: number; maxRunsPerUser: number; runCooldownMinutes: number } & Places;
  entry: { status: EntryStatus };
  ree: { deletedAt: Date | null; moderatedAt: Date | null; readySources: number };
  /** One of re0's own accounts (O7), perhaps made one after entering. */
  staff: boolean;
  banned: boolean;
  /** This person's runs in this bounty that count (`COUNTED_RUN_STATUSES`), whichever Ree. */
  runsUsed: number;
  /** Whether this person has a run not finished yet in this bounty. */
  hasOpenRun: boolean;
  /** When this person's last failed run in this bounty finished, if any. */
  lastFailedAt: Date | null;
  /** The fee the page showed; a different current fee is refused so nobody pays what they did not see. */
  feeShown: number;
}

/**
 * Why this run may not start (§3.1), or null when it may. A lapsed cooldown,
 * a free place and the fee are checked last: they are the ones a person can
 * simply wait out or retry.
 */
export function runRefusal(context: RunContext, now: Date): RunRefusal | null {
  const { bounty } = context;
  if (context.staff) return 'staff';
  if (context.banned) return 'banned';
  if (bounty.status === 'paused') return 'paused';
  if (bounty.status !== 'live' && bounty.status !== 'full') return 'ended';
  if (isPastDeadline(bounty.deadlineAt, now)) return 'ended';
  if (context.entry.status !== 'entered') return 'not_entered';
  if (context.ree.deletedAt) return 'ree_gone';
  if (context.ree.moderatedAt) return 'ree_taken_down';
  if (context.ree.readySources === 0) return 'ree_not_ready';
  if (context.hasOpenRun) return 'busy';
  if (context.runsUsed >= bounty.maxRunsPerUser) return 'no_runs';
  if (cooldownEndsAt(context.lastFailedAt, bounty.runCooldownMinutes, now)) return 'cooldown';
  if (placesLeft(bounty) === 0) return 'no_slot';
  if (context.feeShown !== bounty.runFeeCredits) return 'fee_changed';
  return null;
}

/** When the next run may start after a failed one, or null when it may start now (Q19: from when the failed run finished). */
export function cooldownEndsAt(lastFailedAt: Date | null, cooldownMinutes: number, now: Date): Date | null {
  if (!lastFailedAt || cooldownMinutes <= 0) return null;
  const ends = new Date(lastFailedAt.getTime() + cooldownMinutes * 60_000);
  return ends.getTime() > now.getTime() ? ends : null;
}

export function runsLeft(maxRunsPerUser: number, runsUsed: number): number {
  return Math.max(0, maxRunsPerUser - runsUsed);
}

/* ------------------------------------------------- the cooldown notice */

/** How long a cooldown notice waits for a paused or full bounty before it is dropped (§10.2, O15). */
export const COOLDOWN_NOTICE_WAIT_MS = 24 * 3_600_000;

export interface CooldownNoticeContext {
  bounty: { status: BountyStatus; deadlineAt: Date; runCooldownMinutes: number; maxRunsPerUser: number } & Places;
  /** The failed run the notice is for: when it finished, and when the sweep first saw its cooldown over. */
  run: { finishedAt: Date; cooldownOverAt: Date | null };
  /** The run's entry as it stands; null when it is gone. */
  entry: { status: EntryStatus } | null;
  ree: { deletedAt: Date | null; moderatedAt: Date | null; readySources: number };
  /** One of re0's own accounts, barred from bounties, or disabled. */
  staff: boolean;
  banned: boolean;
  disabled: boolean;
  /** This person passed in this bounty: a run passed, or an entry holds a place. */
  passedHere: boolean;
  /** This person's runs in this bounty that count (`COUNTED_RUN_STATUSES`). */
  runsUsed: number;
  /** This person started a run in this bounty after this one (open or not). */
  laterRun: boolean;
}

/**
 * What the cooldown sweep does with a failed run's notice now (§10.2):
 * `early` while the cooldown (at today's setting) is still running; `send`
 * when the person really may run again; `wait` while the bounty is paused or
 * has no free place, for up to 24 hours from when the cooldown was first
 * seen over; `skip` for good otherwise. Balance is never looked at, and no
 * place is kept.
 */
export function cooldownNoticeDecision(context: CooldownNoticeContext, now: Date): 'early' | 'send' | 'wait' | 'skip' {
  const { bounty, run } = context;
  if (bounty.status !== 'live' && bounty.status !== 'full' && bounty.status !== 'paused') return 'skip';
  if (isPastDeadline(bounty.deadlineAt, now)) return 'skip';
  if (context.passedHere || context.laterRun || context.runsUsed >= bounty.maxRunsPerUser) return 'skip';
  if (context.entry?.status !== 'entered') return 'skip';
  if (context.ree.deletedAt || context.ree.moderatedAt || context.ree.readySources === 0) return 'skip';
  if (context.staff || context.banned || context.disabled) return 'skip';
  if (cooldownEndsAt(run.finishedAt, bounty.runCooldownMinutes, now)) return 'early';
  if (bounty.status === 'live' && placesLeft(bounty) > 0) return 'send';
  const seen = run.cooldownOverAt ?? now;
  return now.getTime() - seen.getTime() < COOLDOWN_NOTICE_WAIT_MS ? 'wait' : 'skip';
}

/* ------------------------------------------------------------- grading */

/** One grading of one answer (§3.4): every rubric line, the two scores, and whether the answer tried to steer the grader. */
export interface Grade {
  rubric: boolean[];
  accuracy: number;
  citation: number;
  injection: boolean;
}

/**
 * Whether one grading passes the question (O3, O4). An answer question
 * passes when every one of its `rubricLines` holds -- a grading that judged
 * more or fewer lines than the question has passes nothing -- both scores
 * reach the bounty's pass marks and nothing tried to steer the grader. A
 * decline question passes when the Ree declined: its one line ("declines,
 * asserting nothing out of scope") holds and nothing tried to steer the
 * grader.
 */
export function gradePasses(grade: Grade, kind: QuestionKind, rule: PassRule, rubricLines: number): boolean {
  if (grade.injection) return false;
  const expected = kind === 'decline' ? 1 : rubricLines;
  if (expected < 1 || grade.rubric.length !== expected || grade.rubric.some((line) => line !== true)) return false;
  if (kind === 'decline') return true;
  return grade.accuracy >= rule.accuracy && grade.citation >= rule.citation;
}

/** Two gradings that disagree need a third (Q2). */
export function needsThirdGrading(grades: readonly Grade[], kind: QuestionKind, rule: PassRule, rubricLines: number): boolean {
  return grades.length === 2 && gradePasses(grades[0]!, kind, rule, rubricLines) !== gradePasses(grades[1]!, kind, rule, rubricLines);
}

/**
 * The question's verdict from its gradings: the majority of two or three
 * (answer-grade.ts's `regrade('majority')`, the shared grader's rule). Null
 * while it is still undecided (fewer than two, or two that disagree).
 */
export function questionVerdict(grades: readonly Grade[], kind: QuestionKind, rule: PassRule, rubricLines: number): boolean | null {
  const verdict = regrade('majority', grades.slice(0, 3).map((grade) => gradePasses(grade, kind, rule, rubricLines)));
  return verdict.again ? null : verdict.passed;
}

/** One question of a finished run, as the score and the pass read it. */
export interface QuestionResult {
  kind: QuestionKind;
  passed: boolean;
  /** Every grading's accuracy; empty when the Ree gave no answer, or declined without a model call. */
  accuracies: readonly number[];
}

/** A run passes only when every question passed (Q2), and it has questions at all. */
export function runPasses(results: readonly QuestionResult[]): boolean {
  return results.length > 0 && results.every((result) => result.passed);
}

/** A grader's accuracy as the score counts it: a number from 0 to 10, anything else 0. */
function accuracyOf(value: number): number {
  return Number.isFinite(value) ? Math.min(10, Math.max(0, value)) : 0;
}

/**
 * The run's score (§3.4), shown only: round(100 × Σ accuracy ÷ (10 × questions)).
 * A question's accuracy is the mean of its gradings, each held to 0–10; a
 * passed decline question counts 10, and a question with no grading (no
 * answer) counts 0.
 */
export function runScore(results: readonly QuestionResult[]): number {
  if (results.length === 0) return 0;
  const sum = results.reduce((total, result) => {
    if (result.kind === 'decline') return total + (result.passed ? 10 : 0);
    if (result.accuracies.length === 0) return total;
    return total + result.accuracies.reduce((a, b) => a + accuracyOf(b), 0) / result.accuracies.length;
  }, 0);
  return Math.round((100 * sum) / (10 * results.length));
}

export function passedCount(results: readonly QuestionResult[]): number {
  return results.filter((result) => result.passed).length;
}

/* ----------------------------------------------------- the order of a run */

/**
 * A small seeded generator (mulberry32), so a run's question order and
 * wording can be worked out again from its stored seed.
 */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * What one run asks (Q23): the questions shuffled, and for each the wording
 * used -- 0 the question as written, or one of `variants`, the 1-based
 * numbers of its paraphrases fit to ask (an admin's, not a model's
 * unreviewed draft).
 */
export function runPlan(seed: number, questions: readonly { id: string; variants: readonly number[] }[]): { id: string; position: number; variant: number }[] {
  const next = seeded(seed);
  const order = [...questions];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order.map((question, position) => {
    const wordings = [0, ...new Set(question.variants.filter((n) => Number.isInteger(n) && n >= 1 && n <= BOUNTY_LIMITS.variants.max))];
    return { id: question.id, position, variant: wordings[Math.floor(next() * wordings.length)]! };
  });
}

/** A new run's seed: 31 random bits, so it fits `bounty_run.seed` (a signed 32-bit integer) and is never negative. */
export function newRunSeed(random: () => number = () => crypto.getRandomValues(new Uint32Array(1))[0]!): number {
  return random() & 0x7fffffff;
}

/* -------------------------------------------------------- keep public */

/** The day a winning Ree may go private without consequences (Q17). */
export function keepPublicUntil(awardedAt: Date, keepPublicDays: number): Date {
  return new Date(awardedAt.getTime() + keepPublicDays * 86_400_000);
}

/** Whether making this Ree private, unpublishing or deleting it now bars its owner from bounties (Q7). */
export function breaksKeepPublic(keepPublicUntilAt: Date | null, now: Date): boolean {
  return keepPublicUntilAt !== null && now.getTime() < keepPublicUntilAt.getTime();
}

/** Whole days left in the keep-public period, rounded up, as the warning shows them. */
export function keepPublicDaysLeft(keepPublicUntilAt: Date, now: Date): number {
  return Math.max(0, Math.ceil((keepPublicUntilAt.getTime() - now.getTime()) / 86_400_000));
}

/* -------------------------------------------------------- stored shapes */

/** A bounty's public text in both languages. */
export interface BountyText {
  zh: string;
  en: string;
}

/** One wording of a question besides the original; a model's draft until an admin edits or keeps it. */
export interface QuestionVariant {
  text: string;
  draft: boolean;
}

/** What a run answered from (§3.2): the moment, the persona's digest, and each source with its content digest. */
export interface RunSnapshot {
  asOf: string;
  systemPromptDigest: string;
  knowledge: { id: string; title: string; kind: string; updatedAt: string; chars: number; digest: string }[];
}

/** A stored grading: the verdict's parts, the grader's reason, and which model gave it. */
export interface StoredGrade extends Grade {
  rationale: string;
  model: string;
}

/** An appeal's ruling on one question (§4). */
export interface AnswerOverride {
  passed: boolean;
  by: string;
  note: string;
  at: string;
}

/** A cited passage, as the review page shows it. */
export interface BountyCitation {
  n: number;
  chunkId: string;
  knowledgeId: string;
  title: string;
  /** The passage's text as the Ree read it: what the grader checks the answer against, and what review shows. */
  content?: string;
}
