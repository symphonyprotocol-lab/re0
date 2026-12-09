/**
 * Review, appeals, payouts, keep-public and takedowns (docs/design/bounties.md
 * §2.2, §4, §5.2–5.4, §11, phase 5), on rows written directly: no model is
 * asked anything here (the fake one stands by for the profile refresh after
 * a takedown). Confirming, rejecting and asking for more; paying once, within
 * the budget; appeals filed and decided, with the place an overturn adds and
 * the clashes it refuses; the keep-public period on the web and over MCP;
 * a takedown for a violation and a second reward taken back; races between
 * them, payout requests included, in both orders; the routes' 401 / 403 /
 * stale; no question in any audit entry or log line.
 */
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { startFakeOpenAi, type FakeOpenAi } from '../fixtures/fake-openai';
import { consoleAdministrator } from '../fixtures/console-administrator';
import type { RunSnapshot } from '@/lib/domain/bounty';

const session = vi.hoisted(() => ({ admin: null as string | null, user: null as string | null }));
vi.mock('next/headers', async () => {
  const { ADMIN_SESSION_COOKIE, SESSION_COOKIE } = await import('@/lib/http/cookies');
  return {
    cookies: async () => ({
      get: (name: string) => (name === ADMIN_SESSION_COOKIE && session.admin ? { value: session.admin } : name === SESSION_COOKIE && session.user ? { value: session.user } : undefined),
    }),
    headers: async () => new Headers(),
  };
});

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { db, schema } = await import('@/lib/infra/db');
const { createSession } = await import('@/lib/services/auth');
const { openAdminSession, AdminInputError } = await import('@/lib/services/admin');
const rees = await import('@/lib/services/rees');
const review = await import('@/lib/services/bounty-review');
const awards = await import('@/lib/services/bounty-awards');
const appeals = await import('@/lib/services/bounty-appeals');
const takedown = await import('@/lib/services/bounty-takedown');
const bans = await import('@/lib/services/bounty-bans');
const { KeepPublicError } = await import('@/lib/services/bounty-keep-public');
const { takeDownRee } = await import('@/lib/services/admin-rees');
const { setUserDisabled } = await import('@/lib/services/admin-users');
const adminBounties = await import('@/lib/services/admin-bounties');
const payouts = await import('@/lib/services/payouts');
const { earnedBalance } = await import('@/lib/services/earned');
const adminUsers = await import('@/lib/services/admin-users');
const { settleLeftovers, sweepHeldPlaces } = await import('@/lib/services/bounty-runs');
const { takeSnapshot } = await import('@/lib/services/bounty-snapshot');
const { addGrant, placeHold, settleHold } = await import('@/lib/services/credits');
const { clawBackReward } = await import('@/lib/services/bounty-ledger');
const apiKeys = await import('@/lib/services/api-keys');
const { deleteReeTool, updateReeTool } = await import('@/lib/services/mcp-rees');
const { publishReeTool } = await import('@/lib/services/mcp-publish');
const { newReeDraft } = await import('@/lib/domain/ree');
const { forgetModelCache } = await import('@/lib/infra/ai/models');
const { BOUNTY_DEFAULTS, budgetOf, deadlineFor } = await import('@/lib/domain/bounty');
const reviewRoute = await import('@/app/api/admin/bounties/entries/[id]/review/route');
const awardRoute = await import('@/app/api/admin/bounties/entries/[id]/award/route');
const duplicateRoute = await import('@/app/api/admin/bounties/entries/[id]/duplicate/route');
const appealRoute = await import('@/app/api/admin/bounties/appeals/[id]/route');
const banRoute = await import('@/app/api/admin/bounty-bans/[id]/route');
const userAppealRoute = await import('@/app/api/bounties/appeals/route');
const publicationRoute = await import('@/app/api/rees/[id]/publication/route');

const SECRET = 'QREVIEWSECRET';
const created: string[] = [];
/** Accounts barred here without an entry, for the clean-up. */
const barred: string[] = [];
const logged: string[] = [];
let fake: FakeOpenAi;
let cap: number | null = null;
let threshold: number | null = null;

beforeAll(async () => {
  if (!TEST_DATABASE_URL) return;
  fake = await startFakeOpenAi();
  pointModelsAt(fake.baseUrl);
  forgetModelCache();
  /* Other files leave live bounties behind; the site-wide cap is not under test here. */
  const [settings] = await db().select({ max: schema.bountySettings.maxOpenBudget, threshold: schema.bountySettings.overlapThresholdPct }).from(schema.bountySettings).where(eq(schema.bountySettings.id, 1));
  cap = settings?.max ?? null;
  threshold = settings?.threshold ?? null;
  await db().update(schema.bountySettings).set({ maxOpenBudget: 1_000_000_000_000 }).where(eq(schema.bountySettings.id, 1));
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    const original = console[level].bind(console);
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => (arg instanceof Error ? `${arg.name} ${arg.message} ${arg.stack ?? ''}` : typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '));
      original(...args);
    });
  }
});
afterEach(() => {
  session.admin = null;
  session.user = null;
  vi.unstubAllEnvs();
});
afterAll(async () => {
  if (!TEST_DATABASE_URL) return;
  vi.restoreAllMocks();
  if (created.length) {
    const entries = (await db().select({ id: schema.bountyEntry.id }).from(schema.bountyEntry).where(inArray(schema.bountyEntry.bountyId, created))).map((row) => row.id);
    if (entries.length) await db().delete(schema.bountyBan).where(inArray(schema.bountyBan.entryId, entries));
    /* Bans written without an entry: other files empty the console, which these would refer to. */
    if (barred.length) await db().delete(schema.bountyBan).where(inArray(schema.bountyBan.userId, barred));
    await db().delete(schema.bountyAppeal).where(inArray(schema.bountyAppeal.bountyId, created));
    await db().update(schema.bountyEntry).set({ passingRunId: null }).where(inArray(schema.bountyEntry.bountyId, created));
    await db().delete(schema.bountyRun).where(inArray(schema.bountyRun.bountyId, created));
    await db().delete(schema.bountyEntry).where(inArray(schema.bountyEntry.bountyId, created));
    await db().delete(schema.bounty).where(inArray(schema.bounty.id, created));
  }
  await db().update(schema.bountySettings).set({ maxOpenBudget: cap ?? BOUNTY_DEFAULTS.maxOpenBudget, overlapThresholdPct: threshold }).where(eq(schema.bountySettings.id, 1));
  await fake?.close();
});

/* ---------------------------------------------------------------- fixtures */

async function person(credits = 0) {
  const subject = uniqueName('brv');
  const { userId, sessionToken: token } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'Rv', avatarUrl: null }, 'en', '/');
  if (credits > 0) await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: credits, reason: 'admin_adjust', refId: userId }));
  return { userId, token };
}

/** A Ree of this person's, public and published unless told otherwise; no knowledge (nothing here answers). */
async function reeOf(userId: string, open = true) {
  await rees.saveDraft(userId, { ...newReeDraft(), name: uniqueName('Marine reptiles'), category: 'technology', step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(userId);
  if (open) await db().update(schema.ree).set({ isPublic: true, isPublished: true }).where(eq(schema.ree.id, ree.id));
  return ree;
}

async function liveBounty(changes: Partial<typeof schema.bounty.$inferInsert> = {}) {
  const reward = changes.rewardCredits ?? BOUNTY_DEFAULTS.rewardCredits;
  const places = changes.maxWinners ?? 3;
  const [row] = await db()
    .insert(schema.bounty)
    .values({
      slug: uniqueName('brv'),
      status: 'live',
      subject: 'paleo',
      title: { zh: '白垩纪海洋爬行动物', en: 'Cretaceous marine reptiles' },
      scope: { zh: '范围', en: 'Scope' },
      brief: { zh: '说明', en: 'Brief' },
      lang: 'en',
      rewardCredits: reward,
      maxWinners: places,
      budgetCredits: budgetOf(reward, places),
      runFeeCredits: 200,
      maxRunsPerUser: 3,
      runCooldownMinutes: 360,
      keepPublicDays: 90,
      passRule: BOUNTY_DEFAULTS.passRule,
      deadlineAt: deadlineFor('2099-12-31')!,
      publishedAt: new Date(),
      ...changes,
    })
    .returning();
  created.push(row!.id);
  const questions = await db()
    .insert(schema.bountyQuestion)
    .values([1, 2, 3, 4, 5].map((n) => ({ bountyId: row!.id, ordinal: n, question: `Question ${n} ${SECRET}`, referenceAnswer: `Answer ${SECRET}`, rubric: [`Line ${SECRET}`] })))
    .returning({ id: schema.bountyQuestion.id });
  return { ...row!, questions: questions.map((q) => q.id) };
}

type Bounty = Awaited<ReturnType<typeof liveBounty>>;
const snapshot: RunSnapshot = { asOf: new Date().toISOString(), systemPromptDigest: '', knowledge: [] };

/** A finished run of this entry: `passed` keeps a place (the caller counts it), `failed` released it. Its answers pass but for `failing`. */
async function runOf(b: Bounty, entry: { id: string; userId: string; reeId: string }, passed: boolean, failing: number[] = [], finishedAt = new Date(), taken: RunSnapshot = snapshot) {
  const [run] = await db()
    .insert(schema.bountyRun)
    .values({
      bountyId: b.id,
      entryId: entry.id,
      reeId: entry.reeId,
      userId: entry.userId,
      status: passed ? 'passed' : 'failed',
      slotState: passed ? 'kept' : 'released',
      feeCredits: 200,
      seed: 1,
      snapshot: taken,
      totalCount: 5,
      passedCount: 5 - failing.length,
      score: 80,
      finishedAt,
      cooldownNotice: passed ? null : 'pending',
    })
    .returning();
  await db()
    .insert(schema.bountyRunAnswer)
    .values(b.questions.map((questionId, at) => ({ runId: run!.id, questionId, position: at, state: 'answered' as const, text: `Said ${SECRET}`, passed: !failing.includes(at), grades: [] })));
  return run!;
}

/** An entry in `status`, with its passing run when it passed (and the place that holds). */
async function entryIn(b: Bounty, status: 'entered' | 'pending_review' | 'approved' | 'awarded' | 'rejected', options: { open?: boolean; userId?: string } = {}) {
  const userId = options.userId ?? (await person()).userId;
  const ree = await reeOf(userId, options.open !== false);
  const [entry] = await db().insert(schema.bountyEntry).values({ bountyId: b.id, userId, reeId: ree.id }).returning();
  if (status === 'entered') return { ...entry!, ree };
  const run = await runOf(b, entry!, true);
  const passed = status !== 'rejected';
  await db()
    .update(schema.bountyEntry)
    .set({ status: status === 'awarded' ? 'approved' : status, passingRunId: run.id, reviewDueAt: new Date(Date.now() + 7 * 86_400_000), ...(status === 'rejected' ? { rejections: 1, reviewedAt: new Date(), reviewNote: 'Not your own notes' } : {}) })
    .where(eq(schema.bountyEntry.id, entry!.id));
  if (passed) await db().update(schema.bounty).set({ slotsTaken: (await bountyRow(b.id)).slotsTaken + 1 }).where(eq(schema.bounty.id, b.id));
  if (status === 'awarded') {
    const admin = await consoleAdministrator();
    await awards.awardEntry(admin.id, entry!.id);
  }
  return { ...(await entryRow(entry!.id)), ree, runId: run.id };
}

const bountyRow = async (id: string) => (await db().select().from(schema.bounty).where(eq(schema.bounty.id, id)))[0]!;
const entryRow = async (id: string) => (await db().select().from(schema.bountyEntry).where(eq(schema.bountyEntry.id, id)))[0]!;
const runRow = async (id: string) => (await db().select().from(schema.bountyRun).where(eq(schema.bountyRun.id, id)))[0]!;
const noticesOf = async (userId: string) => db().select().from(schema.notice).where(eq(schema.notice.userId, userId));
const auditsOf = async (target: string) => db().select().from(schema.adminAudit).where(eq(schema.adminAudit.target, target));
const banOf = async (userId: string) => (await db().select().from(schema.bountyBan).where(eq(schema.bountyBan.userId, userId)))[0] ?? null;

async function refused(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AdminInputError);
  expect((error as InstanceType<typeof AdminInputError>).code).toBe(code);
}

async function appealRefused(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(appeals.AppealError);
  expect((error as InstanceType<typeof appeals.AppealError>).code).toBe(code);
}

/* ------------------------------------------------------------------ review */

describeWithDb('盲测审核', () => {
  it('confirms a pass once, for a public Ree only, and keeps its place', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const hidden = await entryIn(b, 'pending_review', { open: false });
    await refused(review.approveEntry(admin.id, hidden.id), 'ree_not_public');
    const entry = await entryIn(b, 'pending_review');
    const queued = await review.reviewQueue(admin);
    expect(queued.map((item) => item.entryId)).toEqual(expect.arrayContaining([entry.id, hidden.id]));
    const opened = await review.openReview(admin, entry.id);
    expect(opened?.run.answers).toHaveLength(5);
    await review.approveEntry(admin.id, entry.id);
    expect(await entryRow(entry.id)).toMatchObject({ status: 'approved', approvedBy: admin.id, reviewNote: null, slotHeldUntil: null });
    await refused(review.approveEntry(admin.id, entry.id), 'stale');
    expect((await bountyRow(b.id)).slotsTaken).toBe(2);
    expect((await auditsOf(b.id)).map((row) => row.action)).toEqual(expect.arrayContaining(['bounty.approve', 'bounty.run.view']));
  });

  it('rejects with a reason the entrant sees, gives the place back and reopens a full bounty', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty({ maxWinners: 1 });
    const entry = await entryIn(b, 'pending_review');
    await db().update(schema.bounty).set({ status: 'full' }).where(eq(schema.bounty.id, b.id));
    await refused(review.rejectEntry(admin.id, entry.id, 'no'), 'reason');
    await review.rejectEntry(admin.id, entry.id, 'The sources are one copied sheet');
    expect(await entryRow(entry.id)).toMatchObject({ status: 'rejected', rejections: 1, reviewNote: 'The sources are one copied sheet' });
    expect(await bountyRow(b.id)).toMatchObject({ slotsTaken: 0, status: 'live' });
    const notice = (await noticesOf(entry.userId)).find((row) => row.kind === 'bounty_rejected');
    expect(notice).toMatchObject({ text: 'The sources are one copied sheet', params: expect.objectContaining({ reason: 'review' }) });
    await refused(review.rejectEntry(admin.id, entry.id, 'Again, twice'), 'stale');
  });

  it('asks for more: the pass waits with its place held 14 days, and confirming clears the note', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'pending_review');
    const { slotHeldUntil } = await review.requestMore(admin.id, entry.id, 'Add three sample questions');
    expect(slotHeldUntil.getTime() - Date.now()).toBeGreaterThan(13.9 * 86_400_000);
    expect(await entryRow(entry.id)).toMatchObject({ status: 'pending_review', reviewNote: 'Add three sample questions', reviewDueAt: null });
    await review.approveEntry(admin.id, entry.id);
    expect(await entryRow(entry.id)).toMatchObject({ status: 'approved', reviewNote: null, slotHeldUntil: null });
  });
});

/* ------------------------------------------------------------------ payouts */

describeWithDb('奖励发放', () => {
  it('pays a confirmed entry once, as withdrawable bounty-funded earned credits, and ends the bounty with its last place', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty({ maxWinners: 1 });
    const waiting = await entryIn(b, 'entered');
    const entry = await entryIn(b, 'approved');
    await awards.holdAward(admin.id, entry.id, 'Checking the second account');
    expect((await entryRow(entry.id)).payoutHoldNote).toBe('Checking the second account');
    const both = await Promise.allSettled([awards.awardEntry(admin.id, entry.id), awards.awardEntry(admin.id, entry.id)]);
    expect(both.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const paid = await entryRow(entry.id);
    expect(paid).toMatchObject({ status: 'awarded', awardedBy: admin.id, payoutHoldNote: null });
    expect(paid.keepPublicUntil!.getTime() - paid.awardedAt!.getTime()).toBe(90 * 86_400_000);
    const [grant] = await db().select().from(schema.creditGrant).where(eq(schema.creditGrant.id, paid.awardGrantId!));
    expect(grant).toMatchObject({ source: 'earned', bountyFunded: true, amount: b.rewardCredits });
    expect(grant!.withdrawableAt).not.toBeNull();
    const rewards = await db().select().from(schema.creditEntry).where(and(eq(schema.creditEntry.refId, entry.id), eq(schema.creditEntry.reason, 'bounty_reward')));
    expect(rewards).toHaveLength(1);
    expect(await bountyRow(b.id)).toMatchObject({ awardedCredits: b.rewardCredits, status: 'ended' });
    /* An entry still waiting for a run closes with the bounty (§2.2). */
    expect(await entryRow(waiting.id)).toMatchObject({ status: 'closed' });
    expect((await noticesOf(entry.userId)).find((row) => row.kind === 'bounty_awarded')?.params).toMatchObject({ reward: b.rewardCredits, minimum: expect.any(Number) });
    /* One paid entry per person in a bounty: a second active entry cannot exist. */
    const other = await reeOf(entry.userId);
    await expect(db().insert(schema.bountyEntry).values({ bountyId: b.id, userId: entry.userId, reeId: other.id })).rejects.toThrow();
  });

  it('checks the budget, the Ree and the ban again before paying', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const short = await entryIn(b, 'approved');
    await db().update(schema.bounty).set({ awardedCredits: b.budgetCredits - b.rewardCredits + 1 }).where(eq(schema.bounty.id, b.id));
    await refused(awards.awardEntry(admin.id, short.id), 'over_budget');
    await db().update(schema.bounty).set({ awardedCredits: 0 }).where(eq(schema.bounty.id, b.id));
    await db().update(schema.ree).set({ isPublished: false }).where(eq(schema.ree.id, short.reeId));
    await refused(awards.awardEntry(admin.id, short.id), 'ree_not_public');
    await db().update(schema.ree).set({ isPublished: true }).where(eq(schema.ree.id, short.reeId));
    await db().insert(schema.bountyBan).values({ userId: short.userId, reason: 'multi_account', entryId: short.id });
    await refused(awards.awardEntry(admin.id, short.id), 'banned');
    expect(await entryRow(short.id)).toMatchObject({ status: 'approved', awardGrantId: null });
    const board = await awards.payoutBoard(admin);
    expect(board.items.find((item) => item.entryId === short.id)).toMatchObject({ status: 'approved', kyc: 'none' });
  });

  it('paying the last place ends the bounty and closes the entries still waiting for a run, freeing their Rees (§2.2)', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty({ maxWinners: 1 });
    const waiting = await entryIn(b, 'entered');
    const failing = await entryIn(b, 'entered');
    const run = await runOf(b, failing, false, [0]);
    const rejected = await entryIn(b, 'rejected');
    const winner = await entryIn(b, 'approved');
    expect((await bountyRow(b.id)).status).toBe('live');
    await awards.awardEntry(admin.id, winner.id);
    expect(await bountyRow(b.id)).toMatchObject({ status: 'ended', awardedCredits: b.rewardCredits });
    expect(await entryRow(waiting.id)).toMatchObject({ status: 'closed' });
    expect(await entryRow(failing.id)).toMatchObject({ status: 'closed' });
    expect(await runRow(run.id)).toMatchObject({ status: 'failed' });
    expect(await entryRow(rejected.id)).toMatchObject({ status: 'rejected' });
    expect(await entryRow(winner.id)).toMatchObject({ status: 'awarded' });
    /* The closed entries no longer hold their Rees: each may enter another bounty. */
    const next = await liveBounty();
    await db().insert(schema.bountyEntry).values({ bountyId: next.id, userId: waiting.userId, reeId: waiting.reeId });
    await db().insert(schema.bountyEntry).values({ bountyId: next.id, userId: failing.userId, reeId: failing.reeId });
  });
});

/* ------------------------------------------------------------------ appeals */

describeWithDb('申诉', () => {
  it('files one appeal per failed run within 14 days, three per bounty at most', async () => {
    const b = await liveBounty();
    const entry = await entryIn(b, 'entered');
    const runs = [await runOf(b, entry, false, [3]), await runOf(b, entry, false, [2]), await runOf(b, entry, false, [1]), await runOf(b, entry, false, [0])];
    const old = await runOf(b, entry, false, [4], new Date(Date.now() - 15 * 86_400_000));
    await appealRefused(appeals.fileAppeal(entry.userId, { runId: runs[0]!.id, note: '' }), 'invalid_note');
    await appealRefused(appeals.fileAppeal(entry.userId, { runId: runs[0]!.id, note: 'x'.repeat(1001) }), 'invalid_note');
    await appealRefused(appeals.fileAppeal((await person()).userId, { runId: runs[0]!.id, note: 'Mine' }), 'not_found');
    await appealRefused(appeals.fileAppeal(entry.userId, { note: 'Nothing named' }), 'not_found');
    await appealRefused(appeals.fileAppeal(entry.userId, { runId: old.id, note: 'Too late' }), 'too_late');
    await appeals.fileAppeal(entry.userId, { runId: runs[0]!.id, note: 'Question 4 cites the source' });
    await appealRefused(appeals.fileAppeal(entry.userId, { runId: runs[0]!.id, note: 'Again' }), 'already_appealed');
    await appeals.fileAppeal(entry.userId, { runId: runs[1]!.id, note: 'Second' });
    await appeals.fileAppeal(entry.userId, { runId: runs[2]!.id, note: 'Third' });
    await appealRefused(appeals.fileAppeal(entry.userId, { runId: runs[3]!.id, note: 'Fourth' }), 'too_many');
    await appealRefused(appeals.fileAppeal(entry.userId, { entryId: entry.id, note: 'Not rejected' }), 'not_appealable');
  });

  it('marks questions passed: partial while some fail, a pass that takes a free place once all pass', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'entered');
    const run = await runOf(b, entry, false, [1, 3]);
    /* Microseconds, as the database's own clock gives every run: the run is still its own first. */
    await db().execute(sql`update bounty_run set created_at = date_trunc('milliseconds', created_at) + interval '417 microseconds' where id = ${run.id}`);
    const { appealId } = await appeals.fileAppeal(entry.userId, { runId: run.id, note: 'Two were right' });
    const detail = await appeals.openAppeal(admin, appealId);
    expect(detail?.runNo).toBe(1);
    expect(detail?.failed.map((answer) => answer.questionId)).toEqual([b.questions[1], b.questions[3]]);
    expect(detail?.needsPlace).toBe(false);
    await refused(appeals.decideAppeal(admin.id, appealId, { decision: 'overturn', note: 'Checked again', questions: [b.questions[0]] }), 'invalid_questions');
    expect(await appeals.decideAppeal(admin.id, appealId, { decision: 'overturn', note: 'One was graded wrong', questions: [b.questions[1]] })).toEqual({ outcome: 'partial' });
    expect(await runRow(run.id)).toMatchObject({ status: 'failed', passedCount: 4 });
    expect(await entryRow(entry.id)).toMatchObject({ status: 'entered' });
    expect((await bountyRow(b.id)).slotsTaken).toBe(0);
    await refused(appeals.decideAppeal(admin.id, appealId, { decision: 'uphold', note: 'Twice' }), 'stale');

    const second = await runOf(b, entry, false, [2]);
    const filed = await appeals.fileAppeal(entry.userId, { runId: second.id, note: 'Question 3 was right' });
    expect((await appeals.openAppeal(admin, filed.appealId))?.runNo).toBe(2);
    expect(await appeals.decideAppeal(admin.id, filed.appealId, { decision: 'overturn', note: 'It was right', questions: [b.questions[2]] })).toEqual({ outcome: 'passed' });
    expect(await runRow(second.id)).toMatchObject({ status: 'passed', slotState: 'kept', passedCount: 5, cooldownNotice: null });
    expect(await entryRow(entry.id)).toMatchObject({ status: 'pending_review', passingRunId: second.id });
    expect((await bountyRow(b.id)).slotsTaken).toBe(1);
    const decided = (await noticesOf(entry.userId)).filter((row) => row.kind === 'bounty_appeal_decided').map((row) => row.params.outcome);
    expect(decided).toEqual(expect.arrayContaining(['partial', 'passed']));
    for (const row of await noticesOf(entry.userId)) expect(JSON.stringify(row)).not.toContain(SECRET);
  });

  it('adds one place to overturn when every place is taken, and only when asked', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty({ maxWinners: 1 });
    await entryIn(b, 'pending_review');
    await db().update(schema.bounty).set({ status: 'full' }).where(eq(schema.bounty.id, b.id));
    const entry = await entryIn(b, 'entered');
    const run = await runOf(b, entry, false, [4]);
    const { appealId } = await appeals.fileAppeal(entry.userId, { runId: run.id, note: 'Question 5 was right' });
    expect((await appeals.openAppeal(admin, appealId))?.needsPlace).toBe(true);
    const ask = { decision: 'overturn', note: 'It was right', questions: [b.questions[4]] };
    await refused(appeals.decideAppeal(admin.id, appealId, ask), 'places_full');
    expect(await bountyRow(b.id)).toMatchObject({ maxWinners: 1, slotsTaken: 1 });
    expect((await db().select().from(schema.bountyRunAnswer).where(eq(schema.bountyRunAnswer.runId, run.id))).every((answer) => answer.override === null)).toBe(true);
    expect(await appeals.decideAppeal(admin.id, appealId, { ...ask, addPlace: true })).toEqual({ outcome: 'passed' });
    expect(await bountyRow(b.id)).toMatchObject({ maxWinners: 2, slotsTaken: 2, budgetCredits: 2 * b.rewardCredits, status: 'full' });
    const audits = await auditsOf(b.id);
    expect(audits.map((row) => row.action)).toEqual(expect.arrayContaining(['bounty.slot.add', 'bounty.appeal.overturn']));
  });

  it('passes a failed run of an entry closed with its bounty, back to review, unless its Ree has entered another bounty since', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'entered');
    const run = await runOf(b, entry, false, [2]);
    await adminBounties.moveBounty(admin.id, b.id, { move: 'end', revision: (await bountyRow(b.id)).revision });
    expect(await entryRow(entry.id)).toMatchObject({ status: 'closed' });
    const { appealId } = await appeals.fileAppeal(entry.userId, { runId: run.id, note: 'Question 3 was right' });
    expect((await appeals.openAppeal(admin, appealId))?.needsPlace).toBe(false);
    expect(await appeals.decideAppeal(admin.id, appealId, { decision: 'overturn', note: 'It was right', questions: [b.questions[2]] })).toEqual({ outcome: 'passed' });
    expect(await entryRow(entry.id)).toMatchObject({ status: 'pending_review', passingRunId: run.id });
    expect(await bountyRow(b.id)).toMatchObject({ status: 'ended', slotsTaken: 1 });

    /* Closed, then its Ree entered another bounty: the pass would put it in two at once. */
    const c = await liveBounty();
    const moved = await entryIn(c, 'entered');
    const late = await runOf(c, moved, false, [1]);
    await adminBounties.moveBounty(admin.id, c.id, { move: 'cancel', reason: 'Duplicate', revision: (await bountyRow(c.id)).revision });
    expect(await entryRow(moved.id)).toMatchObject({ status: 'closed' });
    const d = await liveBounty();
    await db().insert(schema.bountyEntry).values({ bountyId: d.id, userId: moved.userId, reeId: moved.reeId });
    const filed = await appeals.fileAppeal(moved.userId, { runId: late.id, note: 'Question 2 was right' });
    await refused(appeals.decideAppeal(admin.id, filed.appealId, { decision: 'overturn', note: 'It was right', questions: [c.questions[1]] }), 'ree_in_other_bounty');
    expect(await entryRow(moved.id)).toMatchObject({ status: 'closed' });
    expect(await runRow(late.id)).toMatchObject({ status: 'failed' });
  });

  it('passes a failed run of an entry closed when its bounty was cancelled, back to review', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'entered');
    const run = await runOf(b, entry, false, [4]);
    await adminBounties.moveBounty(admin.id, b.id, { move: 'cancel', reason: 'Scope rewritten', revision: (await bountyRow(b.id)).revision });
    expect(await entryRow(entry.id)).toMatchObject({ status: 'closed' });
    const { appealId } = await appeals.fileAppeal(entry.userId, { runId: run.id, note: 'Question 5 was right' });
    expect(await appeals.decideAppeal(admin.id, appealId, { decision: 'overturn', note: 'It was right', questions: [b.questions[4]] })).toEqual({ outcome: 'passed' });
    expect(await runRow(run.id)).toMatchObject({ status: 'passed', slotState: 'kept', passedCount: 5 });
    expect(await entryRow(entry.id)).toMatchObject({ status: 'pending_review', passingRunId: run.id });
    expect(await bountyRow(b.id)).toMatchObject({ status: 'cancelled', slotsTaken: 1 });
  });

  /* §2.1, `cancelled`: what waits for review is reviewed as usual, so a pass won on appeal after the cancel never keeps its Ree. */
  async function passedAfterCancel(open = true) {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'entered', { open });
    const run = await runOf(b, entry, false, [4]);
    await adminBounties.moveBounty(admin.id, b.id, { move: 'cancel', reason: 'Scope rewritten', revision: (await bountyRow(b.id)).revision });
    const { appealId } = await appeals.fileAppeal(entry.userId, { runId: run.id, note: 'Question 5 was right' });
    expect(await appeals.decideAppeal(admin.id, appealId, { decision: 'overturn', note: 'It was right', questions: [b.questions[4]] })).toEqual({ outcome: 'passed' });
    expect(await entryRow(entry.id)).toMatchObject({ status: 'pending_review' });
    return { admin, b, entry };
  }

  /** Whether the Ree is free again: the open-Ree index takes it into another bounty. */
  async function reeTakenElsewhere(entry: { userId: string; reeId: string }) {
    const d = await liveBounty();
    const [moved] = await db().insert(schema.bountyEntry).values({ bountyId: d.id, userId: entry.userId, reeId: entry.reeId }).returning();
    return moved!;
  }

  it('reviews and pays a pass won on appeal after its bounty was cancelled; the bounty stays cancelled', async () => {
    const { admin, b, entry } = await passedAfterCancel();
    expect((await review.reviewQueue(admin)).map((item) => item.entryId)).toContain(entry.id);
    await review.approveEntry(admin.id, entry.id);
    const { reward } = await awards.awardEntry(admin.id, entry.id);
    expect(reward).toBe(b.rewardCredits);
    expect(await entryRow(entry.id)).toMatchObject({ status: 'awarded' });
    expect(await bountyRow(b.id)).toMatchObject({ status: 'cancelled', awardedCredits: b.rewardCredits });
  });

  it('frees the Ree when a pass won on appeal after the cancel is turned down', async () => {
    const { admin, b, entry } = await passedAfterCancel();
    await review.rejectEntry(admin.id, entry.id, 'The sources are one copied sheet');
    expect(await entryRow(entry.id)).toMatchObject({ status: 'rejected' });
    expect(await bountyRow(b.id)).toMatchObject({ status: 'cancelled' });
    expect((await reeTakenElsewhere(entry)).status).toBe('entered');
  });

  it('frees a private Ree whose place, held after the cancel, lapses', async () => {
    const { b, entry } = await passedAfterCancel(false);
    expect((await entryRow(entry.id)).slotHeldUntil).not.toBeNull();
    await db().update(schema.bountyEntry).set({ slotHeldUntil: new Date(Date.now() - 60_000) }).where(eq(schema.bountyEntry.id, entry.id));
    await sweepHeldPlaces(new Date());
    expect(await entryRow(entry.id)).toMatchObject({ status: 'rejected', slotHeldUntil: null });
    expect(await bountyRow(b.id)).toMatchObject({ status: 'cancelled', slotsTaken: 0 });
    expect((await reeTakenElsewhere(entry)).status).toBe('entered');
  });

  it('refuses to pass a run of a closed entry while its person has another active entry in the bounty', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'entered');
    const run = await runOf(b, entry, false, [3]);
    await adminBounties.moveBounty(admin.id, b.id, { move: 'end', revision: (await bountyRow(b.id)).revision });
    expect(await entryRow(entry.id)).toMatchObject({ status: 'closed' });
    /* The same person's other entry, waiting for review in this bounty. */
    const other = await entryIn(b, 'pending_review', { userId: entry.userId });
    const { appealId } = await appeals.fileAppeal(entry.userId, { runId: run.id, note: 'Question 4 was right' });
    await refused(appeals.decideAppeal(admin.id, appealId, { decision: 'overturn', note: 'It was right', questions: [b.questions[3]] }), 'person_has_other_entry');
    expect(await entryRow(entry.id)).toMatchObject({ status: 'closed' });
    expect(await runRow(run.id)).toMatchObject({ status: 'failed', passedCount: 4 });
    expect(await entryRow(other.id)).toMatchObject({ status: 'pending_review' });
  });

  it('overturns a rejection to 奖励发放, keeps one, and refuses what would clash with another active entry', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'rejected');
    await appealRefused(appeals.fileAppeal(entry.userId, { entryId: entry.id, note: '' }), 'invalid_note');
    const { appealId } = await appeals.fileAppeal(entry.userId, { entryId: entry.id, note: 'These are my own notes' });
    const detail = await appeals.openAppeal(admin, appealId);
    expect(detail?.rejection).toMatchObject({ reason: 'Not your own notes' });
    /* The person entered again with another Ree meanwhile. */
    const other = await reeOf(entry.userId);
    const [again] = await db().insert(schema.bountyEntry).values({ bountyId: b.id, userId: entry.userId, reeId: other.id }).returning();
    await refused(appeals.decideAppeal(admin.id, appealId, { decision: 'overturn', note: 'On checking, fine' }), 'person_has_other_entry');
    expect(await entryRow(entry.id)).toMatchObject({ status: 'rejected' });
    await db().update(schema.bountyEntry).set({ status: 'withdrawn' }).where(eq(schema.bountyEntry.id, again!.id));
    /* Its Ree went into another bounty. */
    const elsewhere = await liveBounty();
    const [moved] = await db().insert(schema.bountyEntry).values({ bountyId: elsewhere.id, userId: entry.userId, reeId: entry.reeId }).returning();
    await refused(appeals.decideAppeal(admin.id, appealId, { decision: 'overturn', note: 'On checking, fine' }), 'ree_in_other_bounty');
    await db().update(schema.bountyEntry).set({ status: 'withdrawn' }).where(eq(schema.bountyEntry.id, moved!.id));
    const before = (await bountyRow(b.id)).slotsTaken;
    expect(await appeals.decideAppeal(admin.id, appealId, { decision: 'overturn', note: 'On checking, fine' })).toEqual({ outcome: 'overturned' });
    expect(await entryRow(entry.id)).toMatchObject({ status: 'approved', approvedBy: admin.id });
    expect((await bountyRow(b.id)).slotsTaken).toBe(before + 1);
  });

  it('keeps the decision, and refuses an overturn for an entry withdrawn meanwhile', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'entered');
    const run = await runOf(b, entry, false, [0]);
    const kept = await appeals.fileAppeal(entry.userId, { runId: run.id, note: 'Please look' });
    expect(await appeals.decideAppeal(admin.id, kept.appealId, { decision: 'uphold', note: 'The grading stands' })).toEqual({ outcome: 'upheld' });
    const later = await runOf(b, entry, false, [1]);
    const left = await appeals.fileAppeal(entry.userId, { runId: later.id, note: 'Please look again' });
    await db().update(schema.bountyEntry).set({ status: 'withdrawn' }).where(eq(schema.bountyEntry.id, entry.id));
    await refused(appeals.decideAppeal(admin.id, left.appealId, { decision: 'overturn', note: 'Would pass', questions: [b.questions[1]] }), 'entry_left');
  });
});

/* ------------------------------------------------------------- keep public */

describeWithDb('保持公开期', () => {
  it('refuses going private, unpublishing and deleting inside the period unless the owner confirms; confirmed, it bars the account', async () => {
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    const owner = winner.userId;
    await expect(rees.setReePublished(owner, winner.reeId, false)).rejects.toBeInstanceOf(KeepPublicError);
    await expect(rees.deleteRee(owner, winner.reeId)).rejects.toBeInstanceOf(KeepPublicError);
    await expect(rees.setReesVisibility(owner, [winner.reeId], false)).rejects.toBeInstanceOf(KeepPublicError);
    const ree = (await db().select().from(schema.ree).where(eq(schema.ree.id, winner.reeId)))[0]!;
    const fields = { name: ree.name, description: ree.description, category: ree.category, tags: ree.tags, systemPrompt: ree.systemPrompt, sampleQuestions: ree.sampleQuestions, queryFee: ree.queryFee, color: ree.color, avatarBlob: null };
    await expect(rees.updateRee(owner, winner.reeId, { ...fields, isPublic: false })).rejects.toBeInstanceOf(KeepPublicError);
    expect((await db().select().from(schema.ree).where(eq(schema.ree.id, winner.reeId)))[0]).toMatchObject({ isPublic: true, isPublished: true, deletedAt: null });
    expect(await banOf(owner)).toBeNull();

    /* The same person waits for review in another bounty: barred, that pass is rejected and its place goes back. */
    const other = await liveBounty();
    const waiting = await entryIn(other, 'pending_review', { userId: owner });
    const ree2 = await rees.setReePublished(owner, winner.reeId, false, 'confirm');
    expect(ree2?.isPublished).toBe(false);
    expect(await banOf(owner)).toMatchObject({ reason: 'keep_public', entryId: winner.id, createdBy: null });
    expect((await entryRow(winner.id)).keepPublicBrokenAt).not.toBeNull();
    expect(await entryRow(waiting.id)).toMatchObject({ status: 'rejected' });
    expect((await bountyRow(other.id)).slotsTaken).toBe(0);
    /* The reward is not taken back. */
    expect((await entryRow(winner.id)).clawedBackCredits).toBe(0);
    /* Once broken, deleting it asks nothing more. */
    expect(await rees.deleteRee(owner, winner.reeId)).toBe(true);
  });

  it('over MCP refuses all three with bounty_keep_public and the end date', async () => {
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    const { secret } = await apiKeys.createApiKey(winner.userId, { name: 'k', canWrite: true });
    const presented = await apiKeys.identifyApiKey(secret);
    if (!('caller' in presented)) throw new Error('key not accepted');
    const { caller } = presented;
    const defer = () => undefined;
    for (const call of [
      () => publishReeTool(caller, { ree: winner.reeId, published: false }, defer),
      () => deleteReeTool(caller, { ree: winner.reeId }, defer),
      () => updateReeTool(caller, { ree: winner.reeId, is_public: false }, defer),
    ]) {
      const error = (await call().then(() => null, (caught: unknown) => caught)) as { code?: string; details?: { until?: string; days_left?: number } } | null;
      expect(error?.code).toBe('bounty_keep_public');
      expect(error?.details?.until).toBe(winner.keepPublicUntil!.toISOString());
      expect(error?.details?.days_left).toBeGreaterThan(0);
    }
    expect(await banOf(winner.userId)).toBeNull();
    expect((await db().select().from(schema.ree).where(eq(schema.ree.id, winner.reeId)))[0]).toMatchObject({ isPublished: true, deletedAt: null });
  });

  it('answers the web 409 bounty_keep_public with what the warning shows, and goes ahead when confirmed', async () => {
    const base = 'http://localhost:3000';
    vi.stubEnv('APP_BASE_URL', base);
    const b = await liveBounty();
    const { userId, token } = await person();
    const winner = await entryIn(b, 'awarded', { userId });
    session.user = token;
    const call = (payload: unknown) =>
      publicationRoute.POST(new NextRequest(`${base}/api/rees/${winner.reeId}/publication`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(payload) }), { params: Promise.resolve({ id: winner.reeId }) });
    const warned = await call({ isPublished: false });
    expect(warned.status).toBe(409);
    expect(await warned.json()).toMatchObject({ error: 'bounty_keep_public', until: winner.keepPublicUntil!.toISOString(), reward: b.rewardCredits, keepPublicDays: 90 });
    expect((await call({ isPublished: false, confirmKeepPublic: true })).status).toBe(200);
    expect(await banOf(userId)).toMatchObject({ reason: 'keep_public' });
  });

  it('lets an administrator lift a ban', async () => {
    const admin = await consoleAdministrator();
    const { userId } = await person();
    await db().insert(schema.bountyBan).values({ userId, reason: 'keep_public' });
    await refused(bans.liftBan(admin.id, userId, 'x'), 'reason');
    await bans.liftBan(admin.id, userId, 'Made private by mistake, restored');
    expect(await banOf(userId)).toBeNull();
    expect((await auditsOf(userId)).map((row) => row.action)).toContain('bounty.unban');
  });
});

/* ---------------------------------------------------------------- takedown */

/** A payout request drawing `credits` of the winner's withdrawable credits, as `requestPayout` writes it. */
async function payoutOf(userId: string, credits: number, status: 'pending' | 'approved' | 'paid' = 'pending') {
  return db().transaction(async (tx) => {
    const id = crypto.randomUUID();
    const holdId = await placeHold(tx, { userId, kind: 'payout', amount: credits, refId: id, sources: ['earned'], withdrawableOnly: true });
    if (status === 'paid') await settleHold(tx, holdId, credits, { note: 'PayPal' });
    const [row] = await tx
      .insert(schema.payout)
      .values({ id, userId, credits, paypalEmail: 'w@example.test', holdId, status, ...(status === 'paid' ? { paidCents: Math.floor(credits / 100), transferId: uniqueName('T'), feeCredits: credits - Math.floor(credits / 100) * 100 } : {}) })
      .returning();
    return row!;
  });
}

describeWithDb('违规下架', () => {
  it('asks for the reason category and a confirmation before taking down a winner', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    await refused(takeDownRee(admin.id, winner.reeId, 'Copied from a book'), 'category_required');
    await refused(takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), { category: 'violation' }), 'confirm_required');
    expect((await db().select().from(schema.ree).where(eq(schema.ree.id, winner.reeId)))[0]!.moderatedAt).toBeNull();
  });

  it('for a violation rejects the unpaid payout, takes back only what is left, leaves the paid payout, and bars the account', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    const reward = b.rewardCredits;
    const paid = await payoutOf(winner.userId, 8_000, 'paid');
    const open = await payoutOf(winner.userId, 5_000, 'pending');
    const standing = await takedown.rewardStanding(db(), winner.id);
    expect(standing).toMatchObject({ reward, paidOut: 8_000, inPayouts: 5_000, remaining: reward - 13_000, reclaim: reward - 8_000 });
    await takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), { category: 'violation', confirm: true });
    expect((await db().select().from(schema.payout).where(eq(schema.payout.id, open.id)))[0]).toMatchObject({ status: 'rejected' });
    expect((await db().select().from(schema.payout).where(eq(schema.payout.id, paid.id)))[0]).toMatchObject({ status: 'paid' });
    const after = await entryRow(winner.id);
    expect(after.clawedBackCredits).toBe(reward - 8_000);
    const [grant] = await db().select().from(schema.creditGrant).where(eq(schema.creditGrant.id, after.awardGrantId!));
    expect(grant).toMatchObject({ remaining: 0, clawedBackEntryId: winner.id });
    expect(await banOf(winner.userId)).toMatchObject({ reason: 'violation', createdBy: admin.id });
    const notice = (await noticesOf(winner.userId)).find((row) => row.kind === 'takedown');
    expect(notice?.params).toMatchObject({ bountyClawback: reward - 8_000, paidOut: 8_000, payoutRejected: 1, titleEn: 'Cretaceous marine reptiles' });
    expect((await auditsOf(b.id)).map((row) => row.action)).toContain('bounty.takedown_clawback');
  });

  it('for any other reason takes nothing back and bars nobody', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    await takeDownRee(admin.id, winner.reeId, 'The knowledge is outdated', new Date(), { category: 'other' });
    expect((await entryRow(winner.id)).clawedBackCredits).toBe(0);
    expect(await banOf(winner.userId)).toBeNull();
    expect((await auditsOf(b.id)).map((row) => row.action)).toContain('bounty.takedown_keep');
    const [grant] = await db().select().from(schema.creditGrant).where(eq(schema.creditGrant.id, winner.awardGrantId!));
    expect(grant!.remaining).toBe(b.rewardCredits);
  });

  it('disqualifies a taken-down Ree’s open entry and gives back its place', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'pending_review');
    await takeDownRee(admin.id, entry.reeId, 'Not allowed here');
    expect(await entryRow(entry.id)).toMatchObject({ status: 'disqualified' });
    expect((await bountyRow(b.id)).slotsTaken).toBe(0);
  });

  it('takes back a second reward in one bounty found at payout review', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    const open = await payoutOf(winner.userId, 6_000, 'pending');
    expect((await takedown.payoutRewards(open.id)).map((row) => row.entryId)).toEqual([winner.id]);
    await refused(takedown.clawBackDuplicate(admin.id, winner.id, 'x'), 'reason');
    expect(await takedown.clawBackDuplicate(admin.id, winner.id, 'Same person as an earlier winner')).toEqual({ reclaimed: b.rewardCredits, payoutsReleased: 1 });
    expect(await banOf(winner.userId)).toMatchObject({ reason: 'multi_account' });
    await refused(takedown.clawBackDuplicate(admin.id, winner.id, 'Same person again'), 'stale');
    expect((await auditsOf(b.id)).map((row) => row.action)).toContain('bounty.duplicate_clawback');
  });
});

/* ------------------------------------------------------------------ routes */

/* ------------------------------------------------------------------- 查重 */

/** A ready text source in this Ree. */
async function source(reeId: string, content: string) {
  const title = uniqueName('Notes');
  const [row] = await db().insert(schema.knowledge).values({ reeId, kind: 'text', title, originalTitle: title, status: 'ready', content }).returning({ id: schema.knowledge.id });
  return row!.id;
}

/** An entry waiting for review whose passing run snapshots the Ree now; with `between`, a failed run snapshots it first, then `between` changes it. */
async function passWith(b: Bounty, userId: string, reeId: string, between?: () => Promise<unknown>) {
  const [entry] = await db().insert(schema.bountyEntry).values({ bountyId: b.id, userId, reeId }).returning();
  let failed: Awaited<ReturnType<typeof runOf>> | null = null;
  if (between) {
    failed = await runOf(b, entry!, false, [1], new Date(), await takeSnapshot(db(), reeId, ''));
    await between();
  }
  const run = await runOf(b, entry!, true, [], new Date(), await takeSnapshot(db(), reeId, ''));
  await db().update(schema.bountyEntry).set({ status: 'pending_review', passingRunId: run.id, reviewDueAt: new Date(Date.now() + 7 * 86_400_000) }).where(eq(schema.bountyEntry.id, entry!.id));
  await db().update(schema.bounty).set({ slotsTaken: (await bountyRow(b.id)).slotsTaken + 1 }).where(eq(schema.bounty.id, b.id));
  return { entry: entry!, run, failed };
}

describeWithDb('查重', () => {
  it('lists sources whose text is in another entrant’s snapshot or another user’s Ree, not the person’s own', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const shared = `${uniqueName('shared with an entrant')} Tylosaurus had a toothless rostrum.`;
    const elsewhere = `${uniqueName('copied from a Ree')} Ichthyosaurs gave live birth.`;
    const own = `${uniqueName('own notes')} Mosasaurs shed their teeth.`;
    const { userId } = await person();
    const mine = await reeOf(userId);
    const sharedId = await source(mine.id, shared);
    const elsewhereId = await source(mine.id, elsewhere);
    const ownId = await source(mine.id, own);
    /* The same text in this person's other Ree does not count. */
    await source((await reeOf(userId)).id, own);
    /* Another entrant had `shared` in a run of theirs (then deleted it). */
    const other = await person();
    const theirs = await reeOf(other.userId);
    const theirSource = await source(theirs.id, shared);
    const [theirEntry] = await db().insert(schema.bountyEntry).values({ bountyId: b.id, userId: other.userId, reeId: theirs.id }).returning();
    await runOf(b, theirEntry!, false, [0], new Date(), await takeSnapshot(db(), theirs.id, ''));
    await db().update(schema.knowledge).set({ deletedAt: new Date() }).where(eq(schema.knowledge.id, theirSource));
    /* A third user's Ree, in no bounty, holds `elsewhere`. */
    await source((await reeOf((await person()).userId, false)).id, elsewhere);

    const { entry } = await passWith(b, userId, mine.id);
    const opened = await review.openReview(admin, entry.id);
    const flags = new Map(opened!.overlap.map((flag) => [flag.sourceId, flag]));
    expect(flags.get(sharedId)).toMatchObject({ entrants: 1, rees: 0, reference: null });
    expect(flags.get(elsewhereId)).toMatchObject({ entrants: 0, rees: 1, reference: null });
    expect(flags.has(ownId)).toBe(false);
    expect(opened!.addedSinceFailure).toBeNull();
    /* A changed source is not compared any more: it is flagged as changed instead. */
    await db().update(schema.knowledge).set({ content: `${elsewhere} Edited.` }).where(eq(schema.knowledge.id, elsewhereId));
    const again = await review.openReview(admin, entry.id);
    expect(again!.overlap.map((flag) => flag.sourceId)).toEqual([sharedId]);
    expect(again!.changedSince).toBe(1);
  });

  /** The 查重 threshold, through the settings save as the console does it. */
  async function setThreshold(pct: number | null) {
    const admin = await consoleAdministrator();
    const now = (await db().select().from(schema.bountySettings).where(eq(schema.bountySettings.id, 1)))[0]!;
    await adminBounties.saveBountySettings(admin.id, {
      maxOpenBudget: now.maxOpenBudget,
      defaultRunFee: now.defaultRunFee,
      defaultMaxRuns: now.defaultMaxRuns,
      defaultCooldownMinutes: now.defaultCooldownMinutes,
      defaultKeepPublicDays: now.defaultKeepPublicDays,
      overlapThresholdPct: pct,
      termsConfirmed: now.termsConfirmedAt !== null,
      revision: now.revision,
    });
  }

  /** A pass whose run added three sources after a failed one: one holds question 2's reference answer whole, one about two fifths of it, one none. */
  async function addedAfterFailure() {
    const b = await liveBounty();
    const answer = `Tylosaurus differs from Mosasaurus by a long toothless rostrum ${SECRET} and a lighter skull roof.`;
    await db().update(schema.bountyQuestion).set({ referenceAnswer: answer }).where(and(eq(schema.bountyQuestion.bountyId, b.id), eq(schema.bountyQuestion.ordinal, 2)));
    const { userId } = await person();
    const mine = await reeOf(userId);
    /* In the snapshot before the failure: not new, so not measured. */
    const before = await source(mine.id, `${uniqueName('old')} ${answer}`);
    let copied = '';
    let partial = '';
    let reworded = '';
    const { entry, failed } = await passWith(b, userId, mine.id, async () => {
      copied = await source(mine.id, `${uniqueName('new')} Field notes. ${answer.toUpperCase()} More notes.`);
      partial = await source(mine.id, `${uniqueName('new')} Tylosaurus differs from Mosasaurus by a long beak.`);
      reworded = await source(mine.id, `${uniqueName('new')} Marine reptiles of the Niobrara chalk.`);
    });
    expect(failed).not.toBeNull();
    return { b, userId, entry, before, copied, partial, reworded };
  }

  it('flags a source added after a failed run that reaches the threshold, on review and on the appeal', async () => {
    const admin = await consoleAdministrator();
    await setThreshold(40);
    const { userId, entry, before, copied, partial, reworded } = await addedAfterFailure();
    const opened = await review.openReview(admin, entry.id);
    expect(opened!.overlapThresholdSet).toBe(true);
    expect(opened!.addedSinceFailure).toMatchObject({ added: 3, passedCount: 4, totalCount: 5 });
    const flags = new Map(opened!.overlap.map((flag) => [flag.sourceId, flag]));
    expect(flags.get(copied)?.reference).toEqual({ ordinal: 2, share: 1 });
    expect(flags.has(partial)).toBe(false);
    expect(flags.has(reworded)).toBe(false);
    expect(flags.has(before)).toBe(false);
    expect(opened!.overlap[0]!.sourceId).toBe(copied);

    await review.rejectEntry(admin.id, entry.id, 'Copied from the reference');
    const { appealId } = await appeals.fileAppeal(userId, { entryId: entry.id, note: 'These are my notes' });
    const appeal = await appeals.openAppeal(admin, appealId);
    expect(appeal!.overlap.map((flag) => [flag.sourceId, flag.reference])).toEqual([[copied, { ordinal: 2, share: 1 }]]);
    expect(appeal!.overlapThresholdSet).toBe(true);
    /* A lower threshold flags the partial copy too. */
    await setThreshold(30);
    expect((await appeals.openAppeal(admin, appealId))!.overlap.map((flag) => flag.sourceId).sort()).toEqual([copied, partial].sort());
  });

  it('compares nothing with the reference answers while no threshold is set, and says so', async () => {
    const admin = await consoleAdministrator();
    await setThreshold(null);
    expect((await db().select().from(schema.bountySettings))[0]!.overlapThresholdPct).toBeNull();
    const { entry, copied } = await addedAfterFailure();
    const opened = await review.openReview(admin, entry.id);
    expect(opened!.overlapThresholdSet).toBe(false);
    expect(opened!.addedSinceFailure).toMatchObject({ added: 3 });
    expect(opened!.overlap.find((flag) => flag.sourceId === copied)).toBeUndefined();
    expect(opened!.overlap.every((flag) => flag.reference === null)).toBe(true);
    await setThreshold(40);
  });
});

/* --------------------------------------------------------- account disabled */

describeWithDb('停用账号', () => {
  it('rejects the account’s passes waiting for review or payout, gives their places back and tells the owner; a running entry stays', async () => {
    const admin = await consoleAdministrator();
    const { userId } = await person();
    const first = await liveBounty();
    const second = await liveBounty();
    const third = await liveBounty();
    const waiting = await entryIn(first, 'pending_review', { userId });
    const approved = await entryIn(second, 'approved', { userId });
    const running = await entryIn(third, 'entered', { userId });
    expect((await bountyRow(first.id)).slotsTaken).toBe(1);

    await setUserDisabled(admin.id, userId, true);
    expect(await entryRow(waiting.id)).toMatchObject({ status: 'rejected', rejections: 1, reviewDueAt: null, slotHeldUntil: null });
    expect(await entryRow(approved.id)).toMatchObject({ status: 'rejected', rejections: 1 });
    expect((await entryRow(running.id)).status).toBe('entered');
    expect((await bountyRow(first.id)).slotsTaken).toBe(0);
    expect((await bountyRow(second.id)).slotsTaken).toBe(0);
    const notices = (await noticesOf(userId)).filter((row) => row.kind === 'bounty_rejected');
    expect(notices.map((row) => row.refId).sort()).toEqual([waiting.id, approved.id].sort());
    for (const row of notices) expect(row.params).toMatchObject({ reason: 'account_disabled' });
    const [disable] = (await auditsOf(userId)).filter((row) => row.action === 'user.disable');
    expect(disable?.after).toMatchObject({ status: 'disabled', bountyEntriesRejected: 2 });

    /* Restoring the account brings nothing back. */
    await setUserDisabled(admin.id, userId, false);
    expect((await entryRow(waiting.id)).status).toBe('rejected');
    expect((await bountyRow(first.id)).slotsTaken).toBe(0);
  });

  it('leaves the bounties alone for an account with nothing waiting', async () => {
    const admin = await consoleAdministrator();
    const { userId } = await person();
    await setUserDisabled(admin.id, userId, true);
    const [disable] = (await auditsOf(userId)).filter((row) => row.action === 'user.disable');
    expect(disable?.after).toEqual({ status: 'disabled' });
  });
});

/* ------------------------------------------------- races and second looks */

type TxOf = Parameters<Parameters<ReturnType<typeof db>['transaction']>[0]>[0];
type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };
const DAY = 86_400_000;

const settle = <T,>(promise: Promise<T>): Promise<Settled<T>> =>
  promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
const codeOf = (result: Settled<unknown>) => (result.ok ? null : ((result.error as { code?: string }).code ?? String(result.error)));

async function until(check: () => Promise<boolean>, what: string) {
  for (let tries = 0; tries < 400; tries += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

const blockedBy = async (pid: number) => ((await db().execute(sql`select pid::int as pid from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`)).rows as { pid: number }[]).map((row) => Number(row.pid));

/**
 * Two changes in a set order: `hold` takes a lock in a transaction of its
 * own and keeps it; `first` starts and waits on it; `second` starts and
 * waits (on the holder or on `first`); then the holder commits.
 */
async function inTurn<A, B>(hold: (tx: TxOf) => Promise<unknown>, first: () => Promise<A>, second: () => Promise<B>): Promise<[Settled<A>, Settled<B>]> {
  let one!: Promise<Settled<A>>;
  let two!: Promise<Settled<B>>;
  await db().transaction(async (tx) => {
    const holder = Number(((await tx.execute(sql`select pg_backend_pid()::int as pid`)).rows[0] as { pid: number }).pid);
    await hold(tx);
    one = settle(first());
    let firstPid = 0;
    await until(async () => Boolean((firstPid = (await blockedBy(holder))[0] ?? 0)), 'the first change to wait');
    two = settle(second());
    await until(async () => new Set([...(await blockedBy(holder)), ...(await blockedBy(firstPid))]).size > 1, 'the second change to wait');
  });
  return [await one, await two];
}

/** Verified, a PayPal address past its hold, and a minimum of its own low enough for one reward. */
async function payable(userId: string) {
  const [record] = await db()
    .insert(schema.kycRecord)
    .values({ userId, status: 'verified', legalName: 'Mei Lin', country: 'Malaysia', documentKind: 'passport', documentLast4: '2048', documentExpires: '2030-01-01', taxForm: 'W-8BEN', taxDeclaredAt: new Date(), consentAt: new Date() })
    .returning({ id: schema.kycRecord.id });
  await db()
    .update(schema.user)
    .set({ paypalEmail: `${uniqueName('payee')}@example.test`, paypalEmailChangedAt: new Date(Date.now() - 30 * DAY), payoutMinCredits: 1_000 })
    .where(eq(schema.user.id, userId));
  return record!.id;
}

/** Earned credits withdrawable now: a query fee's, or with `bountyFunded` another bounty's reward. Returns the grant. */
async function earned(userId: string, amount: number, bountyFunded = false) {
  const granted = await db().transaction((tx) =>
    addGrant(tx, { userId, source: 'earned', amount, reason: bountyFunded ? 'bounty_reward' : 'query_fee_earned', refId: crypto.randomUUID(), withdrawableAt: new Date(Date.now() - DAY), fundingPurchaseId: null, bountyFunded }),
  );
  return granted.grantId;
}

const payoutsOf = async (userId: string) => db().select().from(schema.payout).where(eq(schema.payout.userId, userId));
const grantRow = async (id: string) => (await db().select().from(schema.creditGrant).where(eq(schema.creditGrant.id, id)))[0]!;
const reeRow = async (id: string) => (await db().select().from(schema.ree).where(eq(schema.ree.id, id)))[0]!;
const violation = { category: 'violation', confirm: true };

/** After a violation takedown raced a payout request: all of the reward taken back, nothing of it left in a payout not rejected. */
async function rewardFullyTakenBack(winner: { id: string; userId: string; awardGrantId: string | null }, reward: number) {
  expect(await grantRow(winner.awardGrantId!)).toMatchObject({ remaining: 0, clawedBackEntryId: winner.id });
  expect((await entryRow(winner.id)).clawedBackCredits).toBe(reward);
  expect(await banOf(winner.userId)).toMatchObject({ reason: 'violation' });
  for (const row of await payoutsOf(winner.userId)) expect(row.status).toBe('rejected');
  const held = await db().select().from(schema.creditHold).where(and(eq(schema.creditHold.userId, winner.userId), eq(schema.creditHold.kind, 'payout'), eq(schema.creditHold.status, 'held')));
  expect(held).toEqual([]);
}

/** The reward taken back to nothing, with its clawback line, and no payout still open holding any of it. */
async function rewardClawed(winner: { id: string; userId: string; awardGrantId: string | null }) {
  expect(await grantRow(winner.awardGrantId!)).toMatchObject({ remaining: 0, clawedBackEntryId: winner.id });
  const lines = await db()
    .select()
    .from(schema.creditEntry)
    .where(and(eq(schema.creditEntry.userId, winner.userId), eq(schema.creditEntry.reason, 'bounty_reward_clawback'), eq(schema.creditEntry.refId, winner.id)));
  expect(lines).toHaveLength(1);
  const held = await db().select().from(schema.creditHold).where(and(eq(schema.creditHold.userId, winner.userId), eq(schema.creditHold.kind, 'payout'), eq(schema.creditHold.status, 'held')));
  for (const hold of held) expect(hold.allocations.map((part) => part.grantId)).not.toContain(winner.awardGrantId);
}

describeWithDb('提现和违规下架同时发生', () => {
  it('a payout request that got the grants first is seen and rejected by the takedown', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    const kycId = await payable(winner.userId);
    const [asked, taken] = await inTurn(
      (tx) => tx.select({ id: schema.kycRecord.id }).from(schema.kycRecord).where(eq(schema.kycRecord.id, kycId)).for('update'),
      () => payouts.requestPayout(winner.userId, b.rewardCredits),
      () => takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation),
    );
    expect(asked).toMatchObject({ ok: true, value: { status: 'pending', credits: b.rewardCredits } });
    expect(taken.ok).toBe(true);
    await rewardFullyTakenBack(winner, b.rewardCredits);
    const notice = (await noticesOf(winner.userId)).find((row) => row.kind === 'takedown');
    expect(notice?.params).toMatchObject({ bountyClawback: b.rewardCredits, payoutRejected: 1 });
  });

  it('a payout request that comes while the takedown holds the payout lock waits, then is refused for the ban', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    await payable(winner.userId);
    /* The stand-in holds the ledger, so the takedown stops at its first ledger line with the account's payout lock and the reward held; the request waits for it. */
    const [taken, asked] = await inTurn(
      (tx) => tx.execute(sql`lock table ${schema.creditEntry} in share mode`),
      () => takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation),
      () => payouts.requestPayout(winner.userId, b.rewardCredits),
    );
    expect(taken.ok).toBe(true);
    expect(asked.ok).toBe(false);
    expect((asked as { error: unknown }).error).toBeInstanceOf(payouts.PayoutRefused);
    expect(codeOf(asked)).toBe('bounty_banned');
    expect(await payoutsOf(winner.userId)).toEqual([]);
    await rewardFullyTakenBack(winner, b.rewardCredits);
  });

  it('at the same moment, either way nothing of the reward leaves and no payout is left waiting', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    await payable(winner.userId);
    const [asked, taken] = await Promise.all([settle(payouts.requestPayout(winner.userId, b.rewardCredits)), settle(takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation))]);
    expect(taken.ok).toBe(true);
    if (!asked.ok) expect(codeOf(asked)).toBe('bounty_banned');
    await rewardFullyTakenBack(winner, b.rewardCredits);
  });

  it('with other earnings, a payout request and a violation takedown in either order: refused, or created and then rejected by the ban; the reward is taken back whole', async () => {
    for (const order of ['request first', 'takedown first'] as const) {
      const admin = await consoleAdministrator();
      const b = await liveBounty();
      const winner = await entryIn(b, 'awarded');
      const kycId = await payable(winner.userId);
      const others = [await earned(winner.userId, 5_000), await earned(winner.userId, 7_000, true)];
      const ask = () => payouts.requestPayout(winner.userId, 10_000);
      const take = () => takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation);
      let asked: Settled<Awaited<ReturnType<typeof ask>>>;
      let taken: Settled<Awaited<ReturnType<typeof take>>>;
      if (order === 'request first') {
        /* The request stops at the payout row with its hold placed; the takedown waits for its payout lock. */
        [asked, taken] = await inTurn((tx) => tx.select({ id: schema.kycRecord.id }).from(schema.kycRecord).where(eq(schema.kycRecord.id, kycId)).for('update'), ask, take);
      } else {
        /* The takedown stops at its first ledger line with the payout lock and the reward held; the request waits for it. */
        [taken, asked] = await inTurn((tx) => tx.execute(sql`lock table ${schema.creditEntry} in share mode`), take, ask);
      }
      expect(taken.ok).toBe(true);
      await rewardClawed(winner);
      /* The other earnings are all back in the balance, and nothing is held. */
      expect((await earnedBalance(db(), winner.userId)).withdrawable).toBe(12_000);
      for (const row of await payoutsOf(winner.userId)) expect(row.status).toBe('rejected');
      if (order === 'takedown first') {
        expect(codeOf(asked)).toBe('bounty_banned');
        expect(await payoutsOf(winner.userId)).toEqual([]);
      } else {
        expect(asked.ok).toBe(true);
        expect((await payoutsOf(winner.userId)).map((row) => row.status)).toEqual(['rejected']);
      }
    }
  });

  it('an account barred for a violation keeps its other earnings, another bounty’s reward included, but withdraws nothing until the ban is lifted', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    await payable(winner.userId);
    const others = [await earned(winner.userId, 5_000), await earned(winner.userId, 7_000, true)];
    expect((await settle(takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation))).ok).toBe(true);
    expect(await banOf(winner.userId)).toMatchObject({ reason: 'violation' });
    const overview = await payouts.payoutOverview(winner.userId);
    expect(overview).toMatchObject({ withdrawable: 12_000, stage: 'bounty_banned' });
    /* The balance page and the payout card show the same figure. */
    expect((await earnedBalance(db(), winner.userId)).withdrawable).toBe(overview.withdrawable);
    expect(codeOf(await settle(payouts.requestPayout(winner.userId, undefined)))).toBe('bounty_banned');
    expect(await payoutsOf(winner.userId)).toEqual([]);

    await bans.liftBan(admin.id, winner.userId, 'Overturned after the owner showed the sources');
    expect(await payouts.payoutOverview(winner.userId)).toMatchObject({ withdrawable: 12_000, stage: 'eligible' });
    const asked = await settle(payouts.requestPayout(winner.userId, undefined));
    expect(asked).toMatchObject({ ok: true, value: { status: 'pending', credits: 12_000 } });
    const [hold] = await db().select().from(schema.creditHold).where(eq(schema.creditHold.id, (asked as { value: { holdId: string } }).value.holdId));
    expect(hold!.allocations.map((part) => part.grantId).sort()).toEqual([...others].sort());
  });

  it('a violation takedown raises a keep-public ban; a later keep-public break does not lower it', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    await db().insert(schema.bountyBan).values({ userId: winner.userId, reason: 'keep_public', entryId: winner.id });
    expect((await settle(takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation))).ok).toBe(true);
    expect(await banOf(winner.userId)).toMatchObject({ reason: 'violation', entryId: winner.id, createdBy: admin.id });
    await db().transaction((tx) => bans.writeBan(tx, { userId: winner.userId, reason: 'keep_public', entryId: winner.id, createdBy: null }, new Date()));
    expect(await banOf(winner.userId)).toMatchObject({ reason: 'violation' });
  });
});

describeWithDb('封禁期间不能提现', () => {
  const statusOf = async (payoutId: string) => (await db().select().from(schema.payout).where(eq(schema.payout.id, payoutId)))[0]!;
  const holdOf = async (holdId: string) => (await db().select().from(schema.creditHold).where(eq(schema.creditHold.id, holdId)))[0]!;
  const ban = (userId: string, reason: 'keep_public' | 'violation' | 'multi_account', createdBy: string | null, note = 'Copied from a book') => {
    barred.push(userId);
    return db().transaction((tx) => bans.writeBan(tx, { userId, reason, entryId: null, createdBy, note }, new Date()));
  };

  it('a violation ban rejects a waiting payout, gives the credits back, says why, and refuses new requests until it is lifted', async () => {
    const admin = await consoleAdministrator();
    const { userId } = await person();
    await payable(userId);
    await earned(userId, 5_000);
    const asked = await payouts.requestPayout(userId, 4_000);
    expect(await ban(userId, 'violation', admin.id)).toEqual({ written: true, payoutsReleased: 1 });

    expect(await statusOf(asked.id)).toMatchObject({ status: 'rejected', reviewNote: 'Copied from a book' });
    expect((await holdOf(asked.holdId!)).status).toBe('released');
    expect((await earnedBalance(db(), userId)).withdrawable).toBe(5_000);
    const notice = (await noticesOf(userId)).find((row) => row.kind === 'payout' && row.refId === asked.id && row.params.bountyBanned === 1);
    expect(notice).toMatchObject({ text: 'Copied from a book', params: { status: 'rejected', credits: 4_000 } });
    expect((await auditsOf(asked.id)).map((row) => row.action)).toContain('payout.rejected');

    expect(await payouts.payoutOverview(userId)).toMatchObject({ stage: 'bounty_banned', withdrawable: 5_000, open: null });
    expect(await payouts.payoutStanding(userId)).toMatchObject({ stage: 'bounty_banned' });
    expect(codeOf(await settle(payouts.requestPayout(userId, 4_000)))).toBe('bounty_banned');

    await bans.liftBan(admin.id, userId, 'Lifted on appeal: the sources were the owner’s');
    expect(await payouts.payoutOverview(userId)).toMatchObject({ stage: 'eligible', withdrawable: 5_000 });
    expect(await payouts.requestPayout(userId, 4_000)).toMatchObject({ status: 'pending', credits: 4_000 });
  });

  it('an approved payout survives a ban, still approved with its hold intact, and can still be recorded as paid', async () => {
    const admin = await consoleAdministrator();
    const { userId } = await person();
    await payable(userId);
    await earned(userId, 5_000);
    const asked = await payouts.requestPayout(userId, 4_000);
    await payouts.decidePayout(admin.id, asked.id, 'approved', '');
    expect(await ban(userId, 'violation', admin.id)).toEqual({ written: true, payoutsReleased: 0 });

    expect(await statusOf(asked.id)).toMatchObject({ status: 'approved', failureReason: null });
    expect((await holdOf(asked.holdId!)).status).toBe('held');
    expect((await earnedBalance(db(), userId)).withdrawable).toBe(1_000);
    expect((await noticesOf(userId)).filter((row) => row.kind === 'payout' && row.params.bountyBanned === 1)).toEqual([]);
    expect(await payouts.payoutDetail(asked.id)).toMatchObject({ payable: true, approvable: false, rewardClawedBack: false, user: { bountyBanned: true } });
    /* The card follows the open payout first, as before the ban. */
    expect(await payouts.payoutOverview(userId)).toMatchObject({ stage: 'payment' });

    expect(await payouts.recordPayment(admin.id, asked.id, { transferId: uniqueName('T'), paid: '0.40' })).toMatchObject({ status: 'paid', paidCents: 40 });
    expect((await holdOf(asked.holdId!)).status).toBe('settled');
    expect(await payouts.payoutOverview(userId)).toMatchObject({ stage: 'bounty_banned', withdrawable: 1_000 });
  });

  it('an approved payout can be recorded as failed under a ban: the credits come back, but can’t be requested while it lasts', async () => {
    const admin = await consoleAdministrator();
    const { userId } = await person();
    await payable(userId);
    await earned(userId, 5_000);
    const asked = await payouts.requestPayout(userId, 4_000);
    await payouts.decidePayout(admin.id, asked.id, 'approved', '');
    await ban(userId, 'violation', admin.id);

    expect(await payouts.failPayout(admin.id, asked.id, 'PayPal account limited')).toMatchObject({ status: 'failed', failureReason: 'PayPal account limited' });
    /* Nothing of a reward taken back in it: the usual failed notice. */
    const notice = (await noticesOf(userId)).find((row) => row.kind === 'payout' && row.refId === asked.id && row.params.status === 'failed');
    expect(notice?.params).toEqual({ status: 'failed', credits: 4_000 });
    expect((await holdOf(asked.holdId!)).status).toBe('released');
    expect((await earnedBalance(db(), userId)).withdrawable).toBe(5_000);
    expect(await payouts.payoutOverview(userId)).toMatchObject({ stage: 'bounty_banned', withdrawable: 5_000 });
    expect(codeOf(await settle(payouts.requestPayout(userId, 4_000)))).toBe('bounty_banned');
  });

  it('nothing new is approved under a ban; a request still waiting can be rejected', async () => {
    const admin = await consoleAdministrator();
    const { userId } = await person();
    await payable(userId);
    await earned(userId, 5_000);
    await ban(userId, 'multi_account', admin.id);
    /* Written directly: the ban refuses new requests. */
    const waiting = await payoutOf(userId, 2_000, 'pending');
    await refused(payouts.decidePayout(admin.id, waiting.id, 'approved', ''), 'bounty_banned');
    expect(await payouts.payoutDetail(waiting.id)).toMatchObject({ payable: true, approvable: false });
    expect(await statusOf(waiting.id)).toMatchObject({ status: 'pending' });
    expect(await payouts.decidePayout(admin.id, waiting.id, 'rejected', 'Not while barred')).toMatchObject({ status: 'rejected' });
    expect((await earnedBalance(db(), userId)).withdrawable).toBe(5_000);
  });

  it('a violation takedown fails an approved payout drawing on the reward: the reward comes back whole and is taken back, and the payout is never recorded as paid', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    const reward = b.rewardCredits;
    const approved = await payoutOf(winner.userId, 6_000, 'approved');
    expect((await holdOf(approved.holdId!)).allocations.map((part) => part.grantId)).toEqual([winner.awardGrantId]);
    expect(await takedown.rewardStanding(db(), winner.id)).toMatchObject({ inPayouts: 6_000, reclaim: reward });
    await takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation);

    expect(await statusOf(approved.id)).toMatchObject({ status: 'failed', failureReason: 'Copied from a book' });
    expect((await holdOf(approved.holdId!)).status).toBe('released');
    expect(await grantRow(winner.awardGrantId!)).toMatchObject({ remaining: 0, clawedBackEntryId: winner.id });
    expect((await entryRow(winner.id)).clawedBackCredits).toBe(reward);
    expect((await bountyRow(b.id)).awardedCredits).toBe(0);
    const notice = (await noticesOf(winner.userId)).find((row) => row.kind === 'payout' && row.refId === approved.id);
    expect(notice).toMatchObject({ text: 'Copied from a book', params: { status: 'failed', credits: 6_000, bountyBanned: 1 } });
    expect((await noticesOf(winner.userId)).find((row) => row.kind === 'takedown')?.params).toMatchObject({ bountyClawback: reward, payoutRejected: 1 });
    expect((await auditsOf(approved.id)).map((row) => row.action)).toContain('payout.failed');
    await refused(payouts.recordPayment(admin.id, approved.id, { transferId: uniqueName('T'), paid: '0.60' }), 'stale');
  });

  it('a payout drawing on a reward taken back is refused as paid and can only fail; what comes back is taken back again', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    const reward = b.rewardCredits;
    await payable(winner.userId);
    const approved = await payoutOf(winner.userId, 6_000, 'approved');
    /* A takeback that left the payout alone: only what was not held is taken. */
    expect(await db().transaction((tx) => clawBackReward(tx, winner.id, 'copied knowledge'))).toBe(reward - 6_000);

    expect(await payouts.payoutDetail(approved.id)).toMatchObject({ payable: false, approvable: false, rewardClawedBack: true });
    await refused(payouts.recordPayment(admin.id, approved.id, { transferId: uniqueName('T'), paid: '0.60' }), 'reward_clawed_back');
    expect(await statusOf(approved.id)).toMatchObject({ status: 'approved', transferId: null });
    expect(await payouts.failPayout(admin.id, approved.id, 'Reward taken back')).toMatchObject({ status: 'failed' });
    const notice = (await noticesOf(winner.userId)).find((row) => row.kind === 'payout' && row.refId === approved.id);
    expect(notice).toMatchObject({ text: 'Reward taken back', params: { status: 'failed', credits: 6_000, rewardClawedBack: 1 } });
    expect((await auditsOf(approved.id)).find((row) => row.action === 'payout.failed')?.after).toMatchObject({ rewardClawedBack: true });
    expect(await grantRow(winner.awardGrantId!)).toMatchObject({ remaining: 0, clawedBackEntryId: winner.id });
    expect((await entryRow(winner.id)).clawedBackCredits).toBe(reward);
    expect((await earnedBalance(db(), winner.userId)).withdrawable).toBe(0);
  });

  it('a second reward taken back (multi_account) stops payouts too', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    await payable(winner.userId);
    await earned(winner.userId, 5_000);
    await takedown.clawBackDuplicate(admin.id, winner.id, 'Same person as an earlier winner');
    expect(await banOf(winner.userId)).toMatchObject({ reason: 'multi_account' });
    expect(await payouts.payoutOverview(winner.userId)).toMatchObject({ stage: 'bounty_banned', withdrawable: 5_000 });
    expect(codeOf(await settle(payouts.requestPayout(winner.userId, 5_000)))).toBe('bounty_banned');
  });

  it('a keep-public ban leaves payouts alone; raising it to a violation rejects the waiting one', async () => {
    const admin = await consoleAdministrator();
    const { userId } = await person();
    await payable(userId);
    await earned(userId, 5_000);
    expect(await ban(userId, 'keep_public', null)).toEqual({ written: true, payoutsReleased: 0 });
    expect(await payouts.payoutOverview(userId)).toMatchObject({ stage: 'eligible' });
    const asked = await payouts.requestPayout(userId, 3_000);
    expect(await ban(userId, 'keep_public', null)).toEqual({ written: false, payoutsReleased: 0 });
    expect((await statusOf(asked.id)).status).toBe('pending');

    expect(await ban(userId, 'violation', admin.id)).toEqual({ written: true, payoutsReleased: 1 });
    expect(await banOf(userId)).toMatchObject({ reason: 'violation' });
    expect((await statusOf(asked.id)).status).toBe('rejected');
    expect((await earnedBalance(db(), userId)).withdrawable).toBe(5_000);
  });

  it('touches nobody else: another person’s query-fee earnings and bounty reward stay withdrawable, their waiting payout goes on', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    await payable(winner.userId);
    const other = (await person()).userId;
    await payable(other);
    await earned(other, 5_000);
    await earned(other, 7_000, true);
    const theirs = await payouts.requestPayout(other, 5_000);
    const third = await entryIn(await liveBounty(), 'awarded');
    await payable(third.userId);

    expect((await settle(takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation))).ok).toBe(true);
    expect(await payouts.payoutOverview(winner.userId)).toMatchObject({ stage: 'bounty_banned' });

    expect((await statusOf(theirs.id)).status).toBe('pending');
    expect(await payouts.payoutOverview(other)).toMatchObject({ stage: 'review', withdrawable: 7_000 });
    expect(await payouts.decidePayout(admin.id, theirs.id, 'approved', '')).toMatchObject({ status: 'approved' });
    /* Another winner's reward, bounty-funded, is withdrawable as before. */
    expect(await payouts.payoutOverview(third.userId)).toMatchObject({ stage: 'eligible', withdrawable: b.rewardCredits });
    expect(await payouts.requestPayout(third.userId, undefined)).toMatchObject({ status: 'pending', credits: b.rewardCredits });
  });

  it('what is taken back goes back to the bounty’s budget; the winner’s place stays taken (§2.2), so another pass is paid from a free place only', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty({ maxWinners: 2 });
    const winner = await entryIn(b, 'awarded');
    const reward = b.rewardCredits;
    expect(await bountyRow(b.id)).toMatchObject({ awardedCredits: reward, slotsTaken: 1, status: 'live' });
    await payoutOf(winner.userId, 8_000, 'paid');
    await takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation);
    expect(await bountyRow(b.id)).toMatchObject({ awardedCredits: 8_000, slotsTaken: 1, status: 'live' });
    /* The second place pays a full reward, and paying it ends the bounty: the first place is not given back. */
    const second = await entryIn(b, 'approved');
    expect(await awards.awardEntry(admin.id, second.id)).toMatchObject({ reward });
    expect(await bountyRow(b.id)).toMatchObject({ awardedCredits: 8_000 + reward, slotsTaken: 2, status: 'ended' });
    /* Taking it back again takes nothing and lowers nothing. */
    await refused(takedown.clawBackDuplicate(admin.id, winner.id, 'Same person again'), 'stale');
    expect((await bountyRow(b.id)).awardedCredits).toBe(8_000 + reward);
  });
});

describeWithDb('封禁和批准、登记打款同时发生（在提现申请行上相遇）', () => {
  const statusOf = async (payoutId: string) => (await db().select().from(schema.payout).where(eq(schema.payout.id, payoutId)))[0]!;
  /** The stand-in: the payout row, held, so both changes queue on it in the order they came. */
  const rowOf = (payoutId: string) => (tx: TxOf) => tx.select({ id: schema.payout.id }).from(schema.payout).where(eq(schema.payout.id, payoutId)).for('update');
  const ban = (userId: string, createdBy: string) => {
    barred.push(userId);
    return db().transaction((tx) => bans.writeBan(tx, { userId, reason: 'violation', entryId: null, createdBy, note: 'Copied from a book' }, new Date()));
  };

  it('a ban and an approval, in either order: approved first, it stays approved; the ban first, it is rejected and the approval is stale', async () => {
    const admin = await consoleAdministrator();
    for (const order of ['approve first', 'ban first'] as const) {
      const { userId } = await person();
      await payable(userId);
      await earned(userId, 5_000);
      const asked = await payouts.requestPayout(userId, 4_000);
      const approve = () => payouts.decidePayout(admin.id, asked.id, 'approved', '');
      const bar = () => ban(userId, admin.id);
      if (order === 'approve first') {
        const [approved, barredNow] = await inTurn(rowOf(asked.id), approve, bar);
        expect(approved).toMatchObject({ ok: true, value: { status: 'approved' } });
        expect(barredNow).toMatchObject({ ok: true, value: { written: true, payoutsReleased: 0 } });
        expect(await statusOf(asked.id)).toMatchObject({ status: 'approved' });
        expect((await earnedBalance(db(), userId)).withdrawable).toBe(1_000);
      } else {
        const [barredNow, approved] = await inTurn(rowOf(asked.id), bar, approve);
        expect(barredNow).toMatchObject({ ok: true, value: { written: true, payoutsReleased: 1 } });
        expect(codeOf(approved)).toBe('stale');
        expect(await statusOf(asked.id)).toMatchObject({ status: 'rejected' });
        expect((await earnedBalance(db(), userId)).withdrawable).toBe(5_000);
      }
    }
  });

  it('a ban and recording an approved payout as paid, in either order: it is paid', async () => {
    const admin = await consoleAdministrator();
    for (const order of ['paid first', 'ban first'] as const) {
      const { userId } = await person();
      await payable(userId);
      await earned(userId, 5_000);
      const asked = await payouts.requestPayout(userId, 4_000);
      await payouts.decidePayout(admin.id, asked.id, 'approved', '');
      const pay = () => payouts.recordPayment(admin.id, asked.id, { transferId: uniqueName('T'), paid: '0.40' });
      const bar = () => ban(userId, admin.id);
      const [first, second] = order === 'paid first' ? await inTurn(rowOf(asked.id), pay, bar) : await inTurn(rowOf(asked.id), bar, pay);
      expect(first.ok).toBe(true);
      expect(second.ok).toBe(true);
      expect(await statusOf(asked.id)).toMatchObject({ status: 'paid', paidCents: 40 });
      expect((await earnedBalance(db(), userId)).withdrawable).toBe(1_000);
      expect(await payouts.payoutOverview(userId)).toMatchObject({ stage: 'bounty_banned' });
    }
  });

  it('a violation takedown and recording a payout drawing on the reward as paid, in either order: paid and the rest taken back, or failed and all of it taken back', async () => {
    const admin = await consoleAdministrator();
    for (const order of ['paid first', 'takedown first'] as const) {
      const b = await liveBounty();
      const winner = await entryIn(b, 'awarded');
      const reward = b.rewardCredits;
      await payable(winner.userId);
      const approved = await payoutOf(winner.userId, 6_000, 'approved');
      const pay = () => payouts.recordPayment(admin.id, approved.id, { transferId: uniqueName('T'), paid: '0.60' });
      const take = () => takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation);
      if (order === 'paid first') {
        const [paid, taken] = await inTurn(rowOf(approved.id), pay, take);
        expect(paid.ok).toBe(true);
        expect(taken.ok).toBe(true);
        expect(await statusOf(approved.id)).toMatchObject({ status: 'paid' });
        expect((await entryRow(winner.id)).clawedBackCredits).toBe(reward - 6_000);
        expect((await bountyRow(b.id)).awardedCredits).toBe(6_000);
      } else {
        const [taken, paid] = await inTurn(rowOf(approved.id), take, pay);
        expect(taken.ok).toBe(true);
        expect(codeOf(paid)).toBe('stale');
        expect(await statusOf(approved.id)).toMatchObject({ status: 'failed' });
        expect((await entryRow(winner.id)).clawedBackCredits).toBe(reward);
        expect((await bountyRow(b.id)).awardedCredits).toBe(0);
      }
      expect(await grantRow(winner.awardGrantId!)).toMatchObject({ remaining: 0, clawedBackEntryId: winner.id });
    }
  });
});

describeWithDb('扣回后的预算', () => {
  it('the console’s rewards-paid figure is net of what was taken back', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    await payoutOf(winner.userId, 8_000, 'paid');
    const before = (await adminBounties.bountyFigures(admin)).rewardsPaid;
    await takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation);
    expect(before - (await adminBounties.bountyFigures(admin)).rewardsPaid).toBe(b.rewardCredits - 8_000);
  });

  it('0112 sets awarded_credits from the entries, and leaves a bounty with a missing reward grant or a figure out of range alone', async () => {
    const won: { b: Bounty; entry: Awaited<ReturnType<typeof entryIn>> }[] = [];
    for (let n = 0; n < 5; n += 1) {
      const b = await liveBounty();
      won.push({ b, entry: await entryIn(b, 'awarded') });
    }
    const [taken, missing, negative, over, untouched] = won;
    const reward = taken!.b.rewardCredits;
    const ids = won.map((one) => one.b.id);
    const update = readFileSync('db/migrations/0112_bounty_clawback_budget.sql', 'utf8');
    expect(update.match(/^UPDATE/gm)).toHaveLength(1);
    const rollback = new Error('rollback');
    let seen: Record<string, number> = {};
    let again: Record<string, number> = {};
    const awarded = async (executor: Pick<TxOf, 'select'>) =>
      Object.fromEntries((await executor.select({ id: schema.bounty.id, n: schema.bounty.awardedCredits }).from(schema.bounty).where(inArray(schema.bounty.id, ids))).map((row) => [row.id, row.n]));
    await expect(
      db().transaction(async (tx) => {
        const clawed = (entryId: string, n: number) => tx.update(schema.bountyEntry).set({ clawedBackCredits: n }).where(eq(schema.bountyEntry.id, entryId));
        await clawed(taken!.entry.id, 3_000);
        /* A reward grant gone: only with the check that ties it to `awarded` dropped, rolled back with the rest. */
        await tx.execute(sql.raw(`alter table "bounty_entry" drop constraint "bounty_entry_award_check"`));
        await clawed(missing!.entry.id, 3_000);
        await tx.update(schema.bountyEntry).set({ awardGrantId: null }).where(eq(schema.bountyEntry.id, missing!.entry.id));
        /* Below 0, and above the budget. */
        await clawed(negative!.entry.id, reward + 1_000);
        await tx.update(schema.creditGrant).set({ amount: over!.b.budgetCredits + 10_000 }).where(eq(schema.creditGrant.id, over!.entry.awardGrantId!));
        await clawed(over!.entry.id, 1_000);
        await tx.execute(sql.raw(update));
        seen = await awarded(tx);
        await tx.execute(sql.raw(update));
        again = await awarded(tx);
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    expect(seen).toEqual({ [taken!.b.id]: reward - 3_000, [missing!.b.id]: reward, [negative!.b.id]: reward, [over!.b.id]: reward, [untouched!.b.id]: reward });
    expect(again).toEqual(seen);
    /* Nothing of it stayed. */
    expect(await awarded(db())).toEqual(Object.fromEntries(ids.map((id) => [id, reward])));
    expect((await entryRow(taken!.entry.id)).clawedBackCredits).toBe(0);
  });
});

describeWithDb('违规下架和其他动用 credits 的改动同时发生', () => {
  it('a payout rejected from the console while the takedown waits for it: one releases it, the reward is taken back whole', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    const open = await payoutOf(winner.userId, 6_000, 'pending');
    /* The stand-in holds the ledger: the rejection stops at its release line with the payout and its grants held. */
    const [rejected, taken] = await inTurn(
      (tx) => tx.execute(sql`lock table ${schema.creditEntry} in share mode`),
      () => payouts.decidePayout(admin.id, open.id, 'rejected', 'Address does not match'),
      () => takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation),
    );
    expect(rejected.ok).toBe(true);
    expect(taken.ok).toBe(true);
    expect((await payoutsOf(winner.userId))[0]).toMatchObject({ status: 'rejected', reviewNote: 'Address does not match' });
    await rewardFullyTakenBack(winner, b.rewardCredits);
  });

  it('a payout rejected from the console while the takedown releases it: the second is stale', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    const open = await payoutOf(winner.userId, 6_000, 'pending');
    const [taken, rejected] = await inTurn(
      (tx) => tx.execute(sql`lock table ${schema.creditEntry} in share mode`),
      () => takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation),
      () => payouts.decidePayout(admin.id, open.id, 'rejected', 'Address does not match'),
    );
    expect(taken.ok).toBe(true);
    expect(codeOf(rejected)).toBe('stale');
    expect((await payoutsOf(winner.userId))[0]).toMatchObject({ status: 'rejected', reviewNote: 'Copied from a book' });
    await rewardFullyTakenBack(winner, b.rewardCredits);
  });

  it('a console deduction that comes while the takedown holds the reward waits, then goes through', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const winner = await entryIn(b, 'awarded');
    await db().transaction((tx) => addGrant(tx, { userId: winner.userId, source: 'pack', amount: 5_000, reason: 'admin_adjust', refId: winner.userId }));
    /* The takedown stops at its first ledger line holding the reward; the deduction locks the account, then waits for the grants. */
    const [taken, deducted] = await inTurn(
      (tx) => tx.execute(sql`lock table ${schema.creditEntry} in share mode`),
      () => takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation),
      () => adminUsers.adjustCredits(admin.id, winner.userId, { bucket: 'pack', direction: 'deduct', amount: 2_000, reason: 'Duplicate support credit', requestId: crypto.randomUUID() }),
    );
    expect(taken.ok).toBe(true);
    expect(deducted).toMatchObject({ ok: true, value: { delta: -2_000 } });
    await rewardFullyTakenBack(winner, b.rewardCredits);
  });

  it('a query-fee hold and a takedown, in either order: both done, the reward taken back whole', async () => {
    for (const order of ['hold first', 'takedown first'] as const) {
      const admin = await consoleAdministrator();
      const b = await liveBounty();
      const winner = await entryIn(b, 'awarded');
      await db().transaction((tx) => addGrant(tx, { userId: winner.userId, source: 'pack', amount: 5_000, reason: 'admin_adjust', refId: winner.userId }));
      const hold = (): Promise<unknown> => db().transaction((tx) => placeHold(tx, { userId: winner.userId, kind: 'post', ledger: 'chat_fee', amount: 300, refId: crypto.randomUUID(), note: 'post answer' }));
      const take = (): Promise<unknown> => takeDownRee(admin.id, winner.reeId, 'Copied from a book', new Date(), violation);
      /* The stand-in holds the ledger: the first stops at its first ledger line with the account's grants (or the reward) held, the second waits for them. */
      const [first, second] = await inTurn((tx) => tx.execute(sql`lock table ${schema.creditEntry} in share mode`), order === 'hold first' ? hold : take, order === 'hold first' ? take : hold);
      expect(first.ok).toBe(true);
      expect(second.ok).toBe(true);
      await rewardFullyTakenBack(winner, b.rewardCredits);
    }
  });
});

describeWithDb('并发', () => {
  it('two awards of one entry pay once', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'approved');
    const both = await Promise.all([settle(awards.awardEntry(admin.id, entry.id)), settle(awards.awardEntry(admin.id, entry.id))]);
    expect(both.filter((result) => result.ok)).toHaveLength(1);
    expect(both.map(codeOf).filter(Boolean)).toEqual(['stale']);
    const grants = await db().select().from(schema.creditGrant).where(and(eq(schema.creditGrant.userId, entry.userId), eq(schema.creditGrant.bountyFunded, true)));
    expect(grants.map((grant) => grant.amount)).toEqual([b.rewardCredits]);
    expect(await entryRow(entry.id)).toMatchObject({ status: 'awarded', awardGrantId: grants[0]!.id });
    expect(await bountyRow(b.id)).toMatchObject({ awardedCredits: b.rewardCredits, slotsTaken: 1 });
  });

  it('an award that gets the Ree first makes a takedown started before it ask for the reason category', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'approved');
    const [awarded, taken] = await inTurn(
      (tx) => tx.select({ id: schema.ree.id }).from(schema.ree).where(eq(schema.ree.id, entry.reeId)).for('update'),
      () => awards.awardEntry(admin.id, entry.id),
      () => takeDownRee(admin.id, entry.reeId, 'Copied from a book'),
    );
    expect(awarded.ok).toBe(true);
    expect(codeOf(taken)).toBe('category_required');
    expect(await entryRow(entry.id)).toMatchObject({ status: 'awarded' });
    expect((await reeRow(entry.reeId)).moderatedAt).toBeNull();
    expect((await bountyRow(b.id)).awardedCredits).toBe(b.rewardCredits);
  });

  it('a takedown that gets the Ree first refuses the award waiting behind it, and the entry is disqualified', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'approved');
    const [taken, awarded] = await inTurn(
      (tx) => tx.select({ id: schema.ree.id }).from(schema.ree).where(eq(schema.ree.id, entry.reeId)).for('update'),
      () => takeDownRee(admin.id, entry.reeId, 'Copied from a book'),
      () => awards.awardEntry(admin.id, entry.id),
    );
    expect(taken.ok).toBe(true);
    expect(codeOf(awarded)).toBe('ree_not_public');
    expect(await entryRow(entry.id)).toMatchObject({ status: 'disqualified', awardGrantId: null });
    expect(await bountyRow(b.id)).toMatchObject({ awardedCredits: 0, slotsTaken: 0 });
    expect((await reeRow(entry.reeId)).moderatedAt).not.toBeNull();
  });

  it('an appeal decided while another entry is awarded: both done, the places counted once each', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty({ maxWinners: 2 });
    const winner = await entryIn(b, 'approved');
    const rejected = await entryIn(b, 'rejected');
    const { appealId } = await appeals.fileAppeal(rejected.userId, { entryId: rejected.id, note: 'These are my own notes' });
    const [awarded, decided] = await Promise.all([settle(awards.awardEntry(admin.id, winner.id)), settle(appeals.decideAppeal(admin.id, appealId, { decision: 'overturn', note: 'On checking, fine' }))]);
    expect(awarded.ok).toBe(true);
    expect(decided).toMatchObject({ ok: true, value: { outcome: 'overturned' } });
    expect(await entryRow(winner.id)).toMatchObject({ status: 'awarded' });
    expect(await entryRow(rejected.id)).toMatchObject({ status: 'approved' });
    expect(await bountyRow(b.id)).toMatchObject({ slotsTaken: 2, maxWinners: 2, awardedCredits: b.rewardCredits, status: 'full' });
  });

  it('one appeal decided twice at once: one decision stands, the other is stale', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'rejected');
    const { appealId } = await appeals.fileAppeal(entry.userId, { entryId: entry.id, note: 'These are my own notes' });
    const both = await Promise.all([
      settle(appeals.decideAppeal(admin.id, appealId, { decision: 'overturn', note: 'On checking, fine' })),
      settle(appeals.decideAppeal(admin.id, appealId, { decision: 'uphold', note: 'The rejection stands' })),
    ]);
    expect(both.filter((result) => result.ok)).toHaveLength(1);
    expect(both.map(codeOf).filter(Boolean)).toEqual(['stale']);
    const [appeal] = await db().select().from(schema.bountyAppeal).where(eq(schema.bountyAppeal.id, appealId));
    const overturned = both[0]!.ok;
    expect(appeal).toMatchObject({ status: overturned ? 'overturned' : 'upheld' });
    expect(await entryRow(entry.id)).toMatchObject({ status: overturned ? 'approved' : 'rejected' });
    expect((await bountyRow(b.id)).slotsTaken).toBe(overturned ? 1 : 0);
    expect((await auditsOf(b.id)).filter((row) => row.action.startsWith('bounty.appeal.'))).toHaveLength(1);
  });

  it('two overturns for the last place: one takes it, the other is told the places are full', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty({ maxWinners: 1 });
    const one = await entryIn(b, 'rejected');
    const two = await entryIn(b, 'rejected');
    const first = await appeals.fileAppeal(one.userId, { entryId: one.id, note: 'These are my own notes' });
    const second = await appeals.fileAppeal(two.userId, { entryId: two.id, note: 'These are mine too' });
    const both = await Promise.all([
      settle(appeals.decideAppeal(admin.id, first.appealId, { decision: 'overturn', note: 'On checking, fine' })),
      settle(appeals.decideAppeal(admin.id, second.appealId, { decision: 'overturn', note: 'On checking, fine' })),
    ]);
    expect(both.filter((result) => result.ok)).toHaveLength(1);
    expect(both.map(codeOf).filter(Boolean)).toEqual(['places_full']);
    const statuses = [(await entryRow(one.id)).status, (await entryRow(two.id)).status].sort();
    expect(statuses).toEqual(['approved', 'rejected']);
    expect(await bountyRow(b.id)).toMatchObject({ slotsTaken: 1, maxWinners: 1, status: 'full' });
  });
});

describeWithDb('改判前再查一遍', () => {
  it('refuses to overturn a rejection for a disabled account', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'pending_review');
    await setUserDisabled(admin.id, entry.userId, true);
    const rejected = await entryRow(entry.id);
    expect(rejected).toMatchObject({ status: 'rejected', rejections: 1 });
    const [appeal] = await db()
      .insert(schema.bountyAppeal)
      .values({ bountyId: b.id, entryId: entry.id, userId: entry.userId, kind: 'rejection', rejectionNo: rejected.rejections, note: 'I was disabled by mistake' })
      .returning();
    await refused(appeals.decideAppeal(admin.id, appeal!.id, { decision: 'overturn', note: 'On checking, fine' }), 'disabled');
    expect(await entryRow(entry.id)).toMatchObject({ status: 'rejected' });
    expect((await bountyRow(b.id)).slotsTaken).toBe(0);
    expect(await appeals.decideAppeal(admin.id, appeal!.id, { decision: 'uphold', note: 'The account stays disabled' })).toEqual({ outcome: 'upheld' });
  });

  it('refuses to overturn a rejection once the Ree was taken down, and a run for a disabled account', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'rejected');
    const { appealId } = await appeals.fileAppeal(entry.userId, { entryId: entry.id, note: 'These are my own notes' });
    await db().update(schema.ree).set({ moderatedAt: new Date(), isPublic: false, isPublished: false }).where(eq(schema.ree.id, entry.reeId));
    await refused(appeals.decideAppeal(admin.id, appealId, { decision: 'overturn', note: 'On checking, fine' }), 'ree_gone');
    expect(await entryRow(entry.id)).toMatchObject({ status: 'rejected' });

    const running = await entryIn(b, 'entered');
    const run = await runOf(b, running, false, [2]);
    const filed = await appeals.fileAppeal(running.userId, { runId: run.id, note: 'Question 3 was right' });
    await setUserDisabled(admin.id, running.userId, true);
    await refused(appeals.decideAppeal(admin.id, filed.appealId, { decision: 'overturn', note: 'It was right', questions: [b.questions[2]] }), 'disabled');
    expect(await entryRow(running.id)).toMatchObject({ status: 'entered' });
    expect(await runRow(run.id)).toMatchObject({ status: 'failed' });
    expect((await bountyRow(b.id)).slotsTaken).toBe(0);
  });

  it('asking for more again keeps the first deadline and only changes the note', async () => {
    const admin = await consoleAdministrator();
    const b = await liveBounty();
    const entry = await entryIn(b, 'pending_review');
    const asked = new Date();
    const first = await review.requestMore(admin.id, entry.id, 'Add three sample questions', asked);
    expect(first.slotHeldUntil.getTime()).toBe(asked.getTime() + 14 * DAY);
    const again = await review.requestMore(admin.id, entry.id, 'And a longer introduction', new Date(asked.getTime() + 10 * DAY));
    expect(again.slotHeldUntil.getTime()).toBe(first.slotHeldUntil.getTime());
    expect(await entryRow(entry.id)).toMatchObject({ status: 'pending_review', reviewNote: 'And a longer introduction' });
    expect((await entryRow(entry.id)).slotHeldUntil!.getTime()).toBe(first.slotHeldUntil.getTime());
    const requests = (await auditsOf(b.id)).filter((row) => row.action === 'bounty.request_more');
    expect(requests.map((row) => (row.after as { again?: boolean }).again ?? false).sort()).toEqual([false, true]);
  });
});

describeWithDb('补上没处理完的', () => {
  it('the cron settles entries left standing for a barred account or a Ree taken down', async () => {
    const b = await liveBounty();
    const barred = await entryIn(b, 'pending_review');
    const gone = await entryIn(b, 'entered');
    const stays = await entryIn(b, 'pending_review');
    /* Written as if the process stopped right after the ban and the takedown committed. */
    await db().insert(schema.bountyBan).values({ userId: barred.userId, reason: 'violation', entryId: null });
    await db().update(schema.ree).set({ moderatedAt: new Date(), isPublic: false, isPublished: false }).where(eq(schema.ree.id, gone.reeId));
    expect((await bountyRow(b.id)).slotsTaken).toBe(2);
    expect(await settleLeftovers()).toBeGreaterThanOrEqual(2);
    expect(await entryRow(barred.id)).toMatchObject({ status: 'rejected', rejections: 1 });
    expect(await entryRow(gone.id)).toMatchObject({ status: 'disqualified' });
    expect(await entryRow(stays.id)).toMatchObject({ status: 'pending_review' });
    expect((await bountyRow(b.id)).slotsTaken).toBe(1);
    /* Again, it does nothing to them. */
    await settleLeftovers();
    expect((await bountyRow(b.id)).slotsTaken).toBe(1);
    await db().delete(schema.bountyBan).where(eq(schema.bountyBan.userId, barred.userId));
  });
});

describeWithDb('the routes', () => {
  const base = 'http://localhost:3000';
  const request = (path: string, method: string, payload?: unknown, origin = base) =>
    new NextRequest(`${base}${path}`, { method, headers: { origin, 'content-type': 'application/json' }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
  const params = (id: string) => ({ params: Promise.resolve({ id }) });

  it('answers 401 without a console session and 403 from another origin, changing nothing', async () => {
    vi.stubEnv('APP_BASE_URL', base);
    const b = await liveBounty();
    const entry = await entryIn(b, 'pending_review');
    const calls = (origin?: string) => [
      reviewRoute.POST(request(`/x`, 'POST', { action: 'approve' }, origin), params(entry.id)),
      awardRoute.POST(request(`/x`, 'POST', { action: 'award' }, origin), params(entry.id)),
      duplicateRoute.POST(request(`/x`, 'POST', { reason: 'Same person here' }, origin), params(entry.id)),
      appealRoute.POST(request(`/x`, 'POST', { decision: 'uphold', note: 'Keep it' }, origin), params(crypto.randomUUID())),
      banRoute.DELETE(request(`/x`, 'DELETE', { reason: 'Lift it now' }, origin), params(entry.userId)),
    ];
    expect((await Promise.all(calls())).map((response) => response.status)).toEqual([401, 401, 401, 401, 401]);
    const admin = await consoleAdministrator();
    session.admin = (await openAdminSession(admin.id)).token;
    expect((await Promise.all(calls('https://attacker.test'))).map((response) => response.status)).toEqual([403, 403, 403, 403, 403]);
    expect(await entryRow(entry.id)).toMatchObject({ status: 'pending_review' });
    /* Signed in: the decision goes through once, then it is stale. */
    expect((await reviewRoute.POST(request('/x', 'POST', { action: 'approve' }), params(entry.id))).status).toBe(200);
    const again = await reviewRoute.POST(request('/x', 'POST', { action: 'approve' }), params(entry.id));
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: 'stale' });
    expect((await reviewRoute.POST(request('/x', 'POST', { action: 'approve' }), params('nope'))).status).toBe(404);
  });

  it('files an appeal for a signed-in entrant only', async () => {
    vi.stubEnv('APP_BASE_URL', base);
    const b = await liveBounty();
    const { userId, token } = await person();
    const entry = await entryIn(b, 'entered', { userId });
    const run = await runOf(b, entry, false, [0]);
    const send = (payload: unknown, origin?: string) => userAppealRoute.POST(request('/api/bounties/appeals', 'POST', payload, origin));
    expect((await send({ runId: run.id, note: 'Please look' })).status).toBe(401);
    session.user = token;
    expect((await send({ runId: run.id, note: 'Please look' }, 'https://attacker.test')).status).toBe(403);
    expect((await send({ runId: run.id, note: '' })).status).toBe(422);
    const made = await send({ runId: run.id, note: 'Please look' });
    expect(made.status).toBe(201);
    expect(await made.json()).toMatchObject({ appealId: expect.any(String) });
    const twice = await send({ runId: run.id, note: 'Please look' });
    expect(twice.status).toBe(409);
    expect(await twice.json()).toMatchObject({ error: 'already_appealed' });
    expect((await send({ runId: crypto.randomUUID(), note: 'Not mine' })).status).toBe(404);
  });
});

describeWithDb('nothing hidden leaks', () => {
  it('no audit entry of these bounties and no log line carries a question', async () => {
    const rows = await db().select().from(schema.adminAudit).where(inArray(schema.adminAudit.target, created));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(JSON.stringify(row)).not.toContain(SECRET);
    for (const line of logged) expect(line).not.toContain(SECRET);
  });
});
