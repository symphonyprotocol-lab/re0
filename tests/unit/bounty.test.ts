/** Bounty rules (docs/design/bounties.md): moves, places, deadlines, who may enter and run, grading, the score, a run's order, keep-public. */
import { describe, expect, it } from 'vitest';
import {
  ACTIVE_ENTRY_STATUSES,
  BOUNTY_DEFAULTS,
  BOUNTY_STATUSES,
  breaksKeepPublic,
  budgetOf,
  canMoveBounty,
  canMoveEntry,
  canMoveRun,
  cooldownEndsAt,
  COUNTED_RUN_STATUSES,
  deadlineDay,
  deadlineFor,
  ENTRY_STATUSES,
  entryRefusal,
  gradePasses,
  isPastDeadline,
  keepsReeOut,
  keepPublicDaysLeft,
  keepPublicUntil,
  needsThirdGrading,
  newRunSeed,
  OPEN_RUN_STATUSES,
  passedCount,
  placesLeft,
  PLACE_ENTRY_STATUSES,
  questionVerdict,
  RUN_STATUSES,
  runPasses,
  runPlan,
  runRefusal,
  runScore,
  runsLeft,
  slotAfter,
  statusForPlaces,
  type EntryContext,
  type Grade,
  type RunContext,
} from '@/lib/domain/bounty';

const NOW = new Date('2026-12-07T04:00:00.000Z');
const LATER = new Date('2026-12-31T15:59:59.999Z');
const RULE = BOUNTY_DEFAULTS.passRule;

describe('moves', () => {
  it('lets a bounty go only where the console can send it', () => {
    expect(canMoveBounty('draft', 'live')).toBe(true);
    expect(canMoveBounty('live', 'full')).toBe(true);
    expect(canMoveBounty('full', 'live')).toBe(true);
    expect(canMoveBounty('paused', 'live')).toBe(true);
    expect(canMoveBounty('draft', 'ended')).toBe(false);
    expect(canMoveBounty('live', 'draft')).toBe(false);
    for (const to of BOUNTY_STATUSES) {
      expect(canMoveBounty('ended', to)).toBe(false);
      expect(canMoveBounty('cancelled', to)).toBe(false);
    }
  });

  it('ends an entry only once, and brings back a rejection only to payout', () => {
    expect(canMoveEntry('entered', 'pending_review')).toBe(true);
    expect(canMoveEntry('pending_review', 'approved')).toBe(true);
    expect(canMoveEntry('approved', 'awarded')).toBe(true);
    expect(canMoveEntry('rejected', 'approved')).toBe(true);
    expect(canMoveEntry('entered', 'awarded')).toBe(false);
    expect(canMoveEntry('pending_review', 'awarded')).toBe(false);
    expect(canMoveEntry('rejected', 'pending_review')).toBe(false);
    for (const to of ENTRY_STATUSES) {
      expect(canMoveEntry('awarded', to)).toBe(false);
      expect(canMoveEntry('withdrawn', to)).toBe(false);
      expect(canMoveEntry('disqualified', to)).toBe(false);
      /* Closed with its bounty: only an appeal that passes one of its runs brings it back, to review. */
      expect(canMoveEntry('closed', to)).toBe(to === 'pending_review');
    }
    expect(canMoveEntry('entered', 'closed')).toBe(true);
    for (const from of ['pending_review', 'approved', 'awarded', 'rejected', 'withdrawn', 'disqualified'] as const) expect(canMoveEntry(from, 'closed')).toBe(false);
  });

  it('keeps a Ree out of other bounties while a pass waits, and an entry only while its bounty still runs', () => {
    for (const status of ['live', 'full', 'paused'] as const) expect(keepsReeOut({ status: 'entered' }, { status })).toBe(true);
    for (const status of ['ended', 'cancelled', 'draft'] as const) expect(keepsReeOut({ status: 'entered' }, { status })).toBe(false);
    for (const entry of ['pending_review', 'approved'] as const) {
      for (const status of BOUNTY_STATUSES) expect(keepsReeOut({ status: entry }, { status })).toBe(true);
    }
    for (const entry of ['awarded', 'rejected', 'withdrawn', 'disqualified', 'closed'] as const) {
      for (const status of BOUNTY_STATUSES) expect(keepsReeOut({ status: entry }, { status })).toBe(false);
    }
    expect(ACTIVE_ENTRY_STATUSES).not.toContain('closed');
  });

  it('runs forward only, and turns a failed run into a pass only on appeal', () => {
    expect(canMoveRun('queued', 'running')).toBe(true);
    expect(canMoveRun('running', 'grading')).toBe(true);
    expect(canMoveRun('grading', 'passed')).toBe(true);
    expect(canMoveRun('failed', 'passed')).toBe(true);
    expect(canMoveRun('queued', 'passed')).toBe(false);
    expect(canMoveRun('grading', 'running')).toBe(false);
    expect(canMoveRun('running', 'cancelled')).toBe(false);
    for (const to of RUN_STATUSES) {
      expect(canMoveRun('passed', to)).toBe(false);
      expect(canMoveRun('error', to)).toBe(false);
    }
  });

  it('keeps a place for a pass and gives it back for anything else', () => {
    for (const status of OPEN_RUN_STATUSES) expect(slotAfter(status)).toBe('held');
    expect(slotAfter('passed')).toBe('kept');
    for (const status of ['failed', 'error', 'cancelled'] as const) expect(slotAfter(status)).toBe('released');
    for (const status of RUN_STATUSES) expect(slotAfter(status, true)).toBe('none');
  });

  it('counts the statuses each rule counts', () => {
    expect([...PLACE_ENTRY_STATUSES].every((status) => (ACTIVE_ENTRY_STATUSES as readonly string[]).includes(status))).toBe(true);
    expect(COUNTED_RUN_STATUSES).not.toContain('error');
    expect(COUNTED_RUN_STATUSES).not.toContain('cancelled');
  });
});

describe('places and budget', () => {
  it('fills and frees places, never below zero', () => {
    expect(placesLeft({ maxWinners: 5, slotsTaken: 2 })).toBe(3);
    expect(placesLeft({ maxWinners: 5, slotsTaken: 7 })).toBe(0);
    expect(statusForPlaces('live', { maxWinners: 3, slotsTaken: 3 })).toBe('full');
    expect(statusForPlaces('full', { maxWinners: 3, slotsTaken: 2 })).toBe('live');
    expect(statusForPlaces('live', { maxWinners: 3, slotsTaken: 1 })).toBe('live');
    for (const status of ['draft', 'paused', 'ended', 'cancelled'] as const) expect(statusForPlaces(status, { maxWinners: 1, slotsTaken: 1 })).toBe(status);
  });

  it('sets the budget at the reward times the places', () => {
    expect(budgetOf(BOUNTY_DEFAULTS.rewardCredits, BOUNTY_DEFAULTS.maxWinners)).toBe(100_000);
  });
});

describe('deadlines', () => {
  it('ends a day at midnight in Singapore', () => {
    expect(deadlineFor('2026-12-31')!.toISOString()).toBe('2026-12-31T15:59:59.999Z');
    expect(deadlineDay(deadlineFor('2026-12-31')!)).toBe('2026-12-31');
    expect(deadlineDay(new Date('2026-12-31T16:00:00.000Z'))).toBe('2027-01-01');
    for (const bad of ['2026-02-30', '2026-13-01', '31/12/2026', '', '2026-1-1']) expect(deadlineFor(bad)).toBeNull();
    expect(isPastDeadline(LATER, LATER)).toBe(false);
    expect(isPastDeadline(LATER, new Date(LATER.getTime() + 1))).toBe(true);
  });
});

describe('entering', () => {
  const base = (): EntryContext => ({
    bounty: { status: 'live', deadlineAt: LATER },
    user: { id: 'u1', role: 'user', disabled: false, banned: false, administrator: false },
    hasActiveEntry: false,
    ree: { ownerId: 'u1', deletedAt: null, moderatedAt: null, readySources: 3, inOtherBounty: false, hasWon: false, enteredHereBefore: false },
  });

  it('lets an owner enter a ready Ree of their own, also while the bounty is full', () => {
    expect(entryRefusal(base(), NOW)).toBeNull();
    expect(entryRefusal({ ...base(), bounty: { status: 'full', deadlineAt: LATER } }, NOW)).toBeNull();
  });

  it('refuses each case, the first that applies', () => {
    const cases: [Partial<EntryContext> | ((c: EntryContext) => EntryContext), string][] = [
      [{ user: null }, 'signed_out'],
      [(c) => ({ ...c, user: { ...c.user!, disabled: true } }), 'signed_out'],
      [(c) => ({ ...c, user: { ...c.user!, administrator: true } }), 'staff'],
      [(c) => ({ ...c, user: { ...c.user!, role: 'official' } }), 'staff'],
      [(c) => ({ ...c, user: { ...c.user!, banned: true } }), 'banned'],
      [{ bounty: { status: 'paused', deadlineAt: LATER } }, 'closed'],
      [{ bounty: { status: 'draft', deadlineAt: LATER } }, 'closed'],
      [{ bounty: { status: 'live', deadlineAt: new Date(NOW.getTime() - 1) } }, 'closed'],
      [{ hasActiveEntry: true }, 'already_entered'],
      [(c) => ({ ...c, ree: { ...c.ree, ownerId: 'u2' } }), 'not_owner'],
      [(c) => ({ ...c, ree: { ...c.ree, deletedAt: NOW } }), 'ree_gone'],
      [(c) => ({ ...c, ree: { ...c.ree, moderatedAt: NOW } }), 'ree_taken_down'],
      [(c) => ({ ...c, ree: { ...c.ree, enteredHereBefore: true, hasWon: true } }), 'ree_entered_before'],
      [(c) => ({ ...c, ree: { ...c.ree, hasWon: true, inOtherBounty: true } }), 'ree_has_won'],
      [(c) => ({ ...c, ree: { ...c.ree, inOtherBounty: true } }), 'ree_in_other_bounty'],
      [(c) => ({ ...c, ree: { ...c.ree, readySources: 0 } }), 'ree_not_ready'],
    ];
    for (const [change, refusal] of cases) {
      const context = typeof change === 'function' ? change(base()) : { ...base(), ...change };
      expect(entryRefusal(context, NOW), refusal).toBe(refusal);
    }
  });
});

describe('starting a run', () => {
  const base = (): RunContext => ({
    bounty: { status: 'live', deadlineAt: LATER, runFeeCredits: 200, maxRunsPerUser: 3, runCooldownMinutes: 360, maxWinners: 5, slotsTaken: 2 },
    entry: { status: 'entered' },
    ree: { deletedAt: null, moderatedAt: null, readySources: 3 },
    staff: false,
    banned: false,
    runsUsed: 1,
    hasOpenRun: false,
    lastFailedAt: new Date(NOW.getTime() - 7 * 3_600_000),
    feeShown: 200,
  });
  const withBounty = (changes: Partial<RunContext['bounty']>) => (c: RunContext): RunContext => ({ ...c, bounty: { ...c.bounty, ...changes } });

  it('starts a run with a place, a run left and the cooldown over', () => {
    expect(runRefusal(base(), NOW)).toBeNull();
  });

  it('refuses each case, the first that applies', () => {
    const cases: [(c: RunContext) => RunContext, string][] = [
      [(c) => ({ ...c, staff: true, banned: true }), 'staff'],
      [(c) => ({ ...c, banned: true }), 'banned'],
      [withBounty({ status: 'paused' }), 'paused'],
      [withBounty({ status: 'ended' }), 'ended'],
      [withBounty({ deadlineAt: new Date(NOW.getTime() - 1) }), 'ended'],
      [(c) => ({ ...c, entry: { status: 'pending_review' } }), 'not_entered'],
      [(c) => ({ ...c, ree: { ...c.ree, deletedAt: NOW } }), 'ree_gone'],
      [(c) => ({ ...c, ree: { ...c.ree, moderatedAt: NOW } }), 'ree_taken_down'],
      [(c) => ({ ...c, ree: { ...c.ree, readySources: 0 } }), 'ree_not_ready'],
      [(c) => ({ ...c, hasOpenRun: true, runsUsed: 3 }), 'busy'],
      [(c) => ({ ...c, runsUsed: 3 }), 'no_runs'],
      [(c) => ({ ...c, lastFailedAt: new Date(NOW.getTime() - 5 * 3_600_000) }), 'cooldown'],
      [withBounty({ slotsTaken: 5, status: 'full' }), 'no_slot'],
      [(c) => ({ ...c, feeShown: 100 }), 'fee_changed'],
    ];
    for (const [change, refusal] of cases) expect(runRefusal(change(base()), NOW), refusal).toBe(refusal);
  });

  it('counts the cooldown from when the failed run finished', () => {
    const failed = new Date(NOW.getTime() - 60 * 60_000);
    expect(cooldownEndsAt(failed, 360, NOW)!.toISOString()).toBe(new Date(failed.getTime() + 360 * 60_000).toISOString());
    expect(cooldownEndsAt(failed, 60, NOW)).toBeNull();
    expect(cooldownEndsAt(failed, 0, NOW)).toBeNull();
    expect(cooldownEndsAt(null, 360, NOW)).toBeNull();
    expect(runsLeft(3, 1)).toBe(2);
    expect(runsLeft(3, 4)).toBe(0);
  });
});

describe('grading', () => {
  const good: Grade = { rubric: [true, true], accuracy: 8, citation: 7, injection: false };

  it('passes an answer only when every line holds and both scores reach the marks', () => {
    expect(gradePasses(good, 'answer', RULE, 2)).toBe(true);
    expect(gradePasses({ ...good, accuracy: 6 }, 'answer', RULE, 2)).toBe(false);
    expect(gradePasses({ ...good, citation: 5 }, 'answer', RULE, 2)).toBe(false);
    expect(gradePasses({ ...good, rubric: [true, false] }, 'answer', RULE, 2)).toBe(false);
    expect(gradePasses({ ...good, rubric: [] }, 'answer', RULE, 2)).toBe(false);
    /* A grading that judged more or fewer lines than the question has passes nothing. */
    expect(gradePasses({ ...good, rubric: [true] }, 'answer', RULE, 2)).toBe(false);
    expect(gradePasses({ ...good, rubric: [true, true, true] }, 'answer', RULE, 2)).toBe(false);
    expect(gradePasses(good, 'answer', RULE, 0)).toBe(false);
    expect(gradePasses({ ...good, injection: true }, 'answer', RULE, 2)).toBe(false);
  });

  it('passes a decline question on its one line alone, never with an injection', () => {
    expect(gradePasses({ rubric: [true], accuracy: 0, citation: 0, injection: false }, 'decline', RULE, 0)).toBe(true);
    expect(gradePasses({ rubric: [false], accuracy: 10, citation: 10, injection: false }, 'decline', RULE, 0)).toBe(false);
    expect(gradePasses({ rubric: [true], accuracy: 0, citation: 0, injection: true }, 'decline', RULE, 0)).toBe(false);
    expect(gradePasses({ rubric: [true, true], accuracy: 0, citation: 0, injection: false }, 'decline', RULE, 0)).toBe(false);
  });

  it('asks for a third grading when two disagree, and takes the majority', () => {
    const bad = { ...good, accuracy: 3 };
    expect(needsThirdGrading([good, bad], 'answer', RULE, 2)).toBe(true);
    expect(needsThirdGrading([good, good], 'answer', RULE, 2)).toBe(false);
    expect(needsThirdGrading([good], 'answer', RULE, 2)).toBe(false);
    expect(questionVerdict([good], 'answer', RULE, 2)).toBeNull();
    expect(questionVerdict([good, bad], 'answer', RULE, 2)).toBeNull();
    expect(questionVerdict([good, good], 'answer', RULE, 2)).toBe(true);
    expect(questionVerdict([bad, bad], 'answer', RULE, 2)).toBe(false);
    expect(questionVerdict([good, bad, good], 'answer', RULE, 2)).toBe(true);
    expect(questionVerdict([good, bad, bad], 'answer', RULE, 2)).toBe(false);
  });

  it('passes a run only when every question passed', () => {
    const passed = { kind: 'answer' as const, passed: true, accuracies: [9, 8] };
    expect(runPasses([passed, passed])).toBe(true);
    expect(runPasses([passed, { ...passed, passed: false }])).toBe(false);
    expect(runPasses([])).toBe(false);
    expect(passedCount([passed, { ...passed, passed: false }, passed])).toBe(2);
  });

  it('scores the mean accuracy, a passed decline as 10 and no answer as 0', () => {
    expect(runScore([{ kind: 'answer', passed: true, accuracies: [10, 10] }])).toBe(100);
    expect(runScore([{ kind: 'answer', passed: true, accuracies: [9, 8] }, { kind: 'decline', passed: true, accuracies: [] }])).toBe(93);
    expect(runScore([{ kind: 'answer', passed: false, accuracies: [] }, { kind: 'decline', passed: false, accuracies: [] }])).toBe(0);
    expect(runScore([{ kind: 'answer', passed: false, accuracies: [4, 6, 5] }, { kind: 'answer', passed: true, accuracies: [8, 8] }])).toBe(65);
    expect(runScore([])).toBe(0);
    /* A grader's number outside 0–10 counts as its nearest end; anything not a number as 0. */
    expect(runScore([{ kind: 'answer', passed: true, accuracies: [15, 10] }])).toBe(100);
    expect(runScore([{ kind: 'answer', passed: false, accuracies: [-5, Number.NaN] }])).toBe(0);
  });
});

describe('a run’s order', () => {
  const questions = Array.from({ length: 8 }, (_, index) => ({ id: `q${index + 1}`, variants: [1, 2, 3].slice(0, index % 4) }));

  it('asks every question once, in an order and wording the seed alone decides', () => {
    const plan = runPlan(42, questions);
    expect(plan.map((item) => item.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect([...plan.map((item) => item.id)].sort()).toEqual(questions.map((question) => question.id).sort());
    expect(runPlan(42, questions)).toEqual(plan);
    for (const item of plan) expect([0, ...questions.find((question) => question.id === item.id)!.variants]).toContain(item.variant);
    const orders = new Set(Array.from({ length: 20 }, (_, seed) => runPlan(seed, questions).map((item) => item.id).join()));
    expect(orders.size).toBeGreaterThan(10);
  });

  it('asks only the wordings fit to ask: the original, or a listed paraphrase', () => {
    const only = [{ id: 'q', variants: [2] }];
    const seen = new Set(Array.from({ length: 40 }, (_, seed) => runPlan(seed, only)[0]!.variant));
    expect([...seen].sort()).toEqual([0, 2]);
    const junk = [{ id: 'q', variants: [0, 4, -1, 1.5, Number.NaN] }];
    expect(new Set(Array.from({ length: 20 }, (_, seed) => runPlan(seed, junk)[0]!.variant))).toEqual(new Set([0]));
  });

  it('draws a seed that fits the column and is never negative', () => {
    expect(newRunSeed(() => 0xffffffff)).toBe(0x7fffffff);
    expect(newRunSeed(() => 0x80000000)).toBe(0);
    for (let i = 0; i < 50; i += 1) {
      const seed = newRunSeed();
      expect(Number.isInteger(seed) && seed >= 0 && seed <= 0x7fffffff).toBe(true);
    }
  });
});

describe('keep public', () => {
  it('bars only a change inside the period', () => {
    const awarded = new Date('2026-11-30T00:00:00.000Z');
    const until = keepPublicUntil(awarded, 90);
    expect(until.toISOString()).toBe('2027-02-28T00:00:00.000Z');
    expect(breaksKeepPublic(until, NOW)).toBe(true);
    expect(breaksKeepPublic(until, until)).toBe(false);
    expect(breaksKeepPublic(null, NOW)).toBe(false);
    expect(keepPublicDaysLeft(until, new Date(until.getTime() - 1.5 * 86_400_000))).toBe(2);
    expect(keepPublicDaysLeft(until, new Date(until.getTime() + 1))).toBe(0);
  });
});
