/**
 * A person's own bounties (docs/design/bounties.md §7.2, §10.2, phase 6):
 * the cooldown-ended notice, case by case of the §10.2 table, sent once
 * however often or however concurrently the sweep runs, and never stuck
 * behind a run's start; then 「我的悬赏」's data, a Ree's mark and bounty,
 * the reward still in a balance, and the bounty on ledger rows. No model is
 * called: failed runs are written directly, knowledge is ready from the start.
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { consoleAdministrator } from '../fixtures/console-administrator';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

const { db, schema } = await import('@/lib/infra/db');
const { createSession } = await import('@/lib/services/auth');
const runs = await import('@/lib/services/bounty-runs');
const mine = await import('@/lib/services/my-bounties');
const rees = await import('@/lib/services/rees');
const { listEntries } = await import('@/lib/services/billing');
const { awardEntry } = await import('@/lib/services/bounty-awards');
const { clawBackReward } = await import('@/lib/services/bounty-ledger');
const { addGrant } = await import('@/lib/services/credits');
const { newReeDraft } = await import('@/lib/domain/ree');
const { BOUNTY_DEFAULTS, COOLDOWN_NOTICE_WAIT_MS, budgetOf, deadlineFor } = await import('@/lib/domain/bounty');

const HOUR = 3_600_000;
const created: string[] = [];

afterAll(async () => {
  const made = (await db().select({ id: schema.bounty.id }).from(schema.bounty).where(inArray(schema.bounty.id, created))).map((row) => row.id);
  if (!made.length) return;
  await db().update(schema.bountyEntry).set({ passingRunId: null }).where(inArray(schema.bountyEntry.bountyId, made));
  await db().delete(schema.bountyRun).where(inArray(schema.bountyRun.bountyId, made));
  await db().delete(schema.bountyEntry).where(inArray(schema.bountyEntry.bountyId, made));
  await db().delete(schema.bounty).where(inArray(schema.bounty.id, made));
});

async function person(credits = 10_000) {
  const subject = uniqueName('bm');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'M', avatarUrl: null }, 'en', '/');
  if (credits > 0) await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: credits, reason: 'admin_adjust', refId: userId }));
  return userId;
}

/** A Ree with one source ready to answer from, written directly (no model). */
async function reeOf(userId: string, name = 'Marine reptiles') {
  await rees.saveDraft(userId, { ...newReeDraft(), name, category: 'technology', step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(userId);
  await db().insert(schema.knowledge).values({ reeId: ree.id, kind: 'text', title: 'Mosasaurs', originalTitle: 'Mosasaurs', status: 'ready', content: 'Mosasaurs swam with their tails.' });
  return ree;
}

async function liveBounty(changes: Partial<typeof schema.bounty.$inferInsert> = {}) {
  const reward = changes.rewardCredits ?? BOUNTY_DEFAULTS.rewardCredits;
  const places = changes.maxWinners ?? BOUNTY_DEFAULTS.maxWinners;
  const [row] = await db()
    .insert(schema.bounty)
    .values({
      slug: uniqueName('bmine'),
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
  await db()
    .insert(schema.bountyQuestion)
    .values([1, 2, 3].map((ordinal) => ({ bountyId: row!.id, ordinal, kind: 'answer' as const, question: `How did mosasaurs swim? ${ordinal}`, variants: [], referenceAnswer: 'With their tails.', rubric: ['Says tails'] })));
  return row!;
}

async function entrant(bountyId: string, status: typeof schema.bountyEntry.$inferInsert.status = 'entered', credits = 10_000) {
  const userId = await person(credits);
  const ree = await reeOf(userId);
  const [entry] = await db().insert(schema.bountyEntry).values({ bountyId, userId, reeId: ree.id, status }).returning();
  return { userId, ree, entry: entry! };
}

type Who = Awaited<ReturnType<typeof entrant>>;

/** A run of `who`'s, written as the runner leaves it; a failed one waits for its cooldown notice. */
async function runOf(bountyId: string, who: Who, { status = 'failed', finishedAt = new Date(Date.now() - 7 * HOUR), createdAt, score = 50, passed = 1 }: { status?: 'failed' | 'passed' | 'error'; finishedAt?: Date; createdAt?: Date; score?: number; passed?: number } = {}) {
  const at = createdAt ?? new Date(finishedAt.getTime() - 10 * 60_000);
  const [run] = await db()
    .insert(schema.bountyRun)
    .values({
      bountyId,
      entryId: who.entry.id,
      reeId: who.ree.id,
      userId: who.userId,
      status,
      slotState: status === 'passed' ? 'kept' : 'released',
      feeCredits: 200,
      seed: 7,
      snapshot: { asOf: at.toISOString(), systemPromptDigest: '', knowledge: [] },
      totalCount: 3,
      passedCount: status === 'error' ? null : passed,
      score: status === 'error' ? null : score,
      createdAt: at,
      finishedAt,
      cooldownNotice: status === 'failed' ? 'pending' : null,
    })
    .returning();
  return run!;
}

const runRow = async (id: string) => (await db().select().from(schema.bountyRun).where(eq(schema.bountyRun.id, id)))[0]!;
const cooldownNotices = async (userId: string) => db().select().from(schema.notice).where(and(eq(schema.notice.userId, userId), eq(schema.notice.kind, 'bounty_cooldown_over')));
const settle = (run: { id: string; bountyId: string }, now = new Date()) => runs.settleCooldownNotice(run.id, run.bountyId, now);

/* ------------------------------------------------ the cooldown notice (§10.2) */

describeWithDb('the cooldown-ended notice', () => {
  it('goes out once when the person may really run again, with the runs left and the fee', async () => {
    const row = await liveBounty();
    const who = await entrant(row.id);
    const run = await runOf(row.id, who);
    expect(await settle(run)).toBe('sent');
    const [notice, ...more] = await cooldownNotices(who.userId);
    expect(more).toHaveLength(0);
    expect(notice).toMatchObject({ refId: run.id, params: { bounty: row.id, titleZh: '白垩纪海洋爬行动物', titleEn: 'Cretaceous marine reptiles', ree: who.ree.name, left: 2, fee: 200 } });
    const after = await runRow(run.id);
    expect(after.cooldownNotice).toBe('sent');
    expect(after.cooldownOverAt).not.toBeNull();
    /* Asked again: nothing more. */
    expect(await settle(run)).toBe('none');
    expect(await cooldownNotices(who.userId)).toHaveLength(1);
  });

  it('goes out for a run whose creation time has microseconds, as every real one has', async () => {
    const row = await liveBounty();
    const who = await entrant(row.id);
    const run = await runOf(row.id, who);
    /* The database keeps microseconds; a Date read back keeps milliseconds, so the run must not count as its own later run. */
    await db().execute(sql`update bounty_run set created_at = created_at + interval '417 microseconds' where id = ${run.id}`);
    const read = await runRow(run.id);
    expect(await settle(read)).toBe('sent');
    expect(await cooldownNotices(who.userId)).toHaveLength(1);
  });

  it('is not sent before the cooldown is over, and the run stays as it was', async () => {
    const row = await liveBounty();
    const who = await entrant(row.id);
    const run = await runOf(row.id, who, { finishedAt: new Date(Date.now() - HOUR) });
    expect(await settle(run)).toBe('none');
    expect(await runRow(run.id)).toMatchObject({ cooldownNotice: 'pending', cooldownOverAt: null });
    expect(await cooldownNotices(who.userId)).toHaveLength(0);
  });

  it('waits while the bounty is paused and goes out when it resumes within 24 hours', async () => {
    const row = await liveBounty({ status: 'paused' });
    const who = await entrant(row.id);
    const run = await runOf(row.id, who);
    const now = new Date();
    expect(await settle(run, now)).toBe('waiting');
    expect(await runRow(run.id)).toMatchObject({ cooldownNotice: 'pending', cooldownOverAt: now });
    /* Waiting again keeps the first time it was seen over. */
    expect(await settle(run, new Date(now.getTime() + HOUR))).toBe('waiting');
    expect((await runRow(run.id)).cooldownOverAt).toEqual(now);
    await db().update(schema.bounty).set({ status: 'live' }).where(eq(schema.bounty.id, row.id));
    expect(await settle(run, new Date(now.getTime() + 23 * HOUR))).toBe('sent');
    expect(await cooldownNotices(who.userId)).toHaveLength(1);
  });

  it('waits while no place is free and goes out when one frees within 24 hours', async () => {
    const row = await liveBounty({ status: 'full', maxWinners: 1, slotsTaken: 1 });
    const who = await entrant(row.id);
    const run = await runOf(row.id, who);
    const now = new Date();
    expect(await settle(run, now)).toBe('waiting');
    await db().update(schema.bounty).set({ status: 'live', slotsTaken: 0 }).where(eq(schema.bounty.id, row.id));
    expect(await settle(run, new Date(now.getTime() + 2 * HOUR))).toBe('sent');
    expect(await cooldownNotices(who.userId)).toHaveLength(1);
  });

  it('is dropped when the bounty is still paused or full 24 hours after the cooldown ended', async () => {
    for (const changes of [{ status: 'paused' as const }, { status: 'full' as const, maxWinners: 1, slotsTaken: 1 }]) {
      const row = await liveBounty(changes);
      const who = await entrant(row.id);
      const run = await runOf(row.id, who);
      const now = new Date();
      expect(await settle(run, now)).toBe('waiting');
      expect(await settle(run, new Date(now.getTime() + COOLDOWN_NOTICE_WAIT_MS))).toBe('skipped');
      expect((await runRow(run.id)).cooldownNotice).toBe('skipped');
      /* Even if it recovers later, nothing goes out. */
      await db().update(schema.bounty).set({ status: 'live', slotsTaken: 0 }).where(eq(schema.bounty.id, row.id));
      expect(await settle(run, new Date(now.getTime() + 25 * HOUR))).toBe('none');
      expect(await cooldownNotices(who.userId)).toHaveLength(0);
    }
  });

  /** Each row of §10.2's 不发 column: the change that rules the next run out, made after the run failed. */
  const skips: [string, (row: { id: string }, who: Who, run: { id: string; createdAt: Date }) => Promise<unknown>, Partial<typeof schema.bounty.$inferInsert>?][] = [
    ['passed in this bounty', async (row, who, run) => runOf(row.id, who, { status: 'passed', createdAt: new Date(run.createdAt.getTime() - HOUR), finishedAt: new Date(run.createdAt.getTime() - 30 * 60_000), score: 100, passed: 3 })],
    ['used up its runs', async () => undefined, { maxRunsPerUser: 1 }],
    ['started a later run', async (row, who, run) => runOf(row.id, who, { status: 'error', createdAt: new Date(run.createdAt.getTime() + 60_000), finishedAt: new Date(run.createdAt.getTime() + 2 * 60_000) })],
    ['withdrew the entry', async (_, who) => db().update(schema.bountyEntry).set({ status: 'withdrawn' }).where(eq(schema.bountyEntry.id, who.entry.id))],
    ['lost the entry to disqualification', async (_, who) => db().update(schema.bountyEntry).set({ status: 'disqualified' }).where(eq(schema.bountyEntry.id, who.entry.id))],
    ['deleted the Ree', async (_, who) => db().update(schema.ree).set({ deletedAt: new Date() }).where(eq(schema.ree.id, who.ree.id))],
    ['had the Ree taken down', async (_, who) => db().update(schema.ree).set({ moderatedAt: new Date() }).where(eq(schema.ree.id, who.ree.id))],
    ['has no ready knowledge left', async (_, who) => db().update(schema.knowledge).set({ enabled: false }).where(eq(schema.knowledge.reeId, who.ree.id))],
    ['was barred from bounties', async (_, who) => db().insert(schema.bountyBan).values({ userId: who.userId, reason: 'violation' })],
    ['had the account disabled', async (_, who) => db().update(schema.user).set({ disabledAt: new Date() }).where(eq(schema.user.id, who.userId))],
    ['became an official account', async (_, who) => db().update(schema.user).set({ role: 'official' }).where(eq(schema.user.id, who.userId))],
    ['saw the bounty end', async (row) => db().update(schema.bounty).set({ status: 'ended', endedAt: new Date() }).where(eq(schema.bounty.id, row.id))],
    ['saw the bounty cancelled', async (row) => db().update(schema.bounty).set({ status: 'cancelled' }).where(eq(schema.bounty.id, row.id))],
    ['saw the deadline pass', async (row) => db().update(schema.bounty).set({ deadlineAt: new Date(Date.now() - 60_000) }).where(eq(schema.bounty.id, row.id))],
  ];
  for (const [what, change, bountyChanges] of skips) {
    it(`is dropped for good when the person ${what}`, async () => {
      const row = await liveBounty(bountyChanges);
      const who = await entrant(row.id);
      const run = await runOf(row.id, who);
      await change(row, who, run);
      expect(await settle(run)).toBe('skipped');
      expect(await runRow(run.id)).toMatchObject({ cooldownNotice: 'skipped' });
      expect(await cooldownNotices(who.userId)).toHaveLength(0);
    });
  }

  it('sends exactly one notice when two sweeps settle the same run at once, or the sweep runs twice', async () => {
    const row = await liveBounty();
    const one = await entrant(row.id);
    const two = await entrant(row.id);
    const first = await runOf(row.id, one);
    const results = await Promise.all([settle(first), settle(first), settle(first)]);
    expect(results.filter((result) => result === 'sent')).toHaveLength(1);
    expect(results.filter((result) => result === 'none')).toHaveLength(2);
    expect(await cooldownNotices(one.userId)).toHaveLength(1);

    /* The cron's own sweep, twice and side by side; an old finish puts this run at the front of the queue. */
    const second = await runOf(row.id, two, { finishedAt: new Date('2001-01-01T00:00:00.000Z') });
    const limits = { limit: 500, ms: 60_000 };
    await Promise.all([runs.sendCooldownNotices(new Date(), limits), runs.sendCooldownNotices(new Date(), limits)]);
    await runs.sendCooldownNotices(new Date(), limits);
    expect(await cooldownNotices(two.userId)).toHaveLength(1);
    expect((await runRow(second.id)).cooldownNotice).toBe('sent');
  });
});

/* ---------------------------------------------- alongside a run's start */

type TxOf = Parameters<Parameters<ReturnType<typeof db>['transaction']>[0]>[0];
type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

const settled = <T,>(promise: Promise<T>): Promise<Settled<T>> =>
  promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );

async function until(check: () => Promise<boolean>, what: string) {
  for (let tries = 0; tries < 400; tries += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

const blockedBy = async (pid: number) => ((await db().execute(sql`select pid::int as pid from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`)).rows as { pid: number }[]).map((row) => Number(row.pid));

/** `hold` keeps a lock; `first` starts and waits on it, then `second` does; then the holder commits (as in bounty-review.test.ts). */
async function inTurn<A, B>(hold: (tx: TxOf) => Promise<unknown>, first: () => Promise<A>, second: () => Promise<B>): Promise<[Settled<A>, Settled<B>]> {
  let one!: Promise<Settled<A>>;
  let two!: Promise<Settled<B>>;
  await db().transaction(async (tx) => {
    const holder = Number(((await tx.execute(sql`select pg_backend_pid()::int as pid`)).rows[0] as { pid: number }).pid);
    await hold(tx);
    one = settled(first());
    let firstPid = 0;
    await until(async () => Boolean((firstPid = (await blockedBy(holder))[0] ?? 0)), 'the first change to wait');
    two = settled(second());
    await until(async () => new Set([...(await blockedBy(holder)), ...(await blockedBy(firstPid))]).size > 1, 'the second change to wait');
  });
  return [await one, await two];
}

describeWithDb('the cooldown notice beside a run starting', () => {
  const lockBounty = (bountyId: string) => (tx: TxOf) => tx.select({ id: schema.bounty.id }).from(schema.bounty).where(eq(schema.bounty.id, bountyId)).for('update');

  it('drops the notice when the start comes first, and neither waits on the other for ever', async () => {
    const row = await liveBounty();
    const who = await entrant(row.id);
    const run = await runOf(row.id, who);
    const [started, notice] = await inTurn(lockBounty(row.id), () => runs.startBountyRun(who.userId, who.entry.id, { feeShown: 200 }), () => settle(run));
    expect(started).toMatchObject({ ok: true, value: { ok: true } });
    expect(notice).toEqual({ ok: true, value: 'skipped' });
    expect(await cooldownNotices(who.userId)).toHaveLength(0);
  });

  it('sends the notice when it comes first, and the start still goes ahead', async () => {
    const row = await liveBounty();
    const who = await entrant(row.id);
    const run = await runOf(row.id, who);
    const [notice, started] = await inTurn(lockBounty(row.id), () => settle(run), () => runs.startBountyRun(who.userId, who.entry.id, { feeShown: 200 }));
    expect(notice).toEqual({ ok: true, value: 'sent' });
    expect(started).toMatchObject({ ok: true, value: { ok: true } });
    expect(await cooldownNotices(who.userId)).toHaveLength(1);
  });
});

/* ------------------------------------------------------- 我的悬赏's data */

describeWithDb('我的悬赏 and a Ree’s bounty', () => {
  it('gives a card per bounty with its runs, the four figures, the marks, the reward in the balance and the bounty on ledger rows', async () => {
    const admin = await consoleAdministrator();
    const userId = await person(10_000);
    const failing = await reeOf(userId, 'Failing Ree');
    const passing = await reeOf(userId, 'Passing Ree');
    const winning = await reeOf(userId, 'Winning Ree');
    const stale = await reeOf(userId, 'Stale Ree');
    const plain = await reeOf(userId, 'Plain Ree');

    /* A: entered, a failed run (cooling down) and an error. */
    const a = await liveBounty({ title: { zh: '悬赏甲', en: 'Bounty A' } });
    const [aEntry] = await db().insert(schema.bountyEntry).values({ bountyId: a.id, userId, reeId: failing.id, createdAt: new Date(Date.now() - 4 * HOUR) }).returning();
    const aWho = { userId, ree: failing, entry: aEntry! };
    const aFailed = await runOf(a.id, aWho, { finishedAt: new Date(Date.now() - HOUR), score: 64, passed: 2 });
    await runOf(a.id, aWho, { status: 'error', createdAt: new Date(Date.now() - 50 * 60_000), finishedAt: new Date(Date.now() - 40 * 60_000) });

    /* B: a run started for real (its fee held), then passed while the Ree is private. */
    const b = await liveBounty({ title: { zh: '悬赏乙', en: 'Bounty B' } });
    const [bEntry] = await db().insert(schema.bountyEntry).values({ bountyId: b.id, userId, reeId: passing.id, createdAt: new Date(Date.now() - 3 * HOUR) }).returning();
    const start = await runs.startBountyRun(userId, bEntry!.id, { feeShown: 200 });
    if (!start.ok) throw new Error(start.reason);
    await db().update(schema.bountyRun).set({ status: 'passed', slotState: 'kept', score: 100, passedCount: 3, finishedAt: new Date() }).where(eq(schema.bountyRun.id, start.runId));
    await db().update(schema.bountyEntry).set({ status: 'pending_review', passingRunId: start.runId, slotHeldUntil: new Date(Date.now() + 14 * 24 * HOUR) }).where(eq(schema.bountyEntry.id, bEntry!.id));

    /* C: approved, then paid by an admin; the Ree is public. */
    const c = await liveBounty({ title: { zh: '悬赏丙', en: 'Bounty C' }, rewardCredits: 5_000 });
    await db().update(schema.ree).set({ isPublic: true, isPublished: true }).where(eq(schema.ree.id, winning.id));
    const [cEntry] = await db().insert(schema.bountyEntry).values({ bountyId: c.id, userId, reeId: winning.id, status: 'approved', createdAt: new Date(Date.now() - 2 * HOUR) }).returning();
    await runOf(c.id, { userId, ree: winning, entry: cEntry! }, { status: 'passed', score: 100, passed: 3 });
    await awardEntry(admin.id, cEntry!.id);

    /* D: entered in a bounty that has ended -- nothing more can happen to it. */
    const d = await liveBounty({ title: { zh: '悬赏丁', en: 'Bounty D' }, status: 'ended', endedAt: new Date() });
    await db().insert(schema.bountyEntry).values({ bountyId: d.id, userId, reeId: stale.id, createdAt: new Date(Date.now() - HOUR) });

    const data = await mine.myBounties(userId);
    expect(data.entries.map((entry) => entry.bounty.id)).toEqual([d.id, c.id, b.id, a.id]);
    const [dCard, cCard, bCard, aCard] = data.entries;
    expect(aCard).toMatchObject({ state: 'failed', ree: { id: failing.id, name: 'Failing Ree' }, runsUsed: 1, runsLeft: 2 });
    expect(aCard!.runs.map((run) => [run.n, run.status, run.score])).toEqual([[1, 'failed', 64], [2, 'error', null]]);
    expect(new Date(aCard!.cooldownEndsAt!).getTime()).toBe(aFailed.finishedAt!.getTime() + 360 * 60_000);
    expect(bCard).toMatchObject({ state: 'pass_private', runsUsed: 1, runs: [{ n: 1, status: 'passed', feeCredits: 200 }] });
    expect(bCard!.snapshotAt).not.toBeNull();
    expect(cCard).toMatchObject({ state: 'awarded', reward: 5_000 });
    expect(cCard!.awardedAt).not.toBeNull();
    expect(dCard).toMatchObject({ state: 'closed', runs: [], snapshotAt: null });
    /* Pending review: B's reward. Paid: C's. Spent: the counted runs' fees (A's failure, B's pass, C's pass), not A's error. Entered: A and B. */
    expect(data.stats).toEqual({ inReview: BOUNTY_DEFAULTS.rewardCredits, paidOut: 5_000, spent: 600, entered: 2 });
    expect(await mine.myBountyCount(userId)).toBe(4);

    /* A Ree's own pages. */
    /* The error after the failure was refunded and counts for nothing: the card still says the failure. */
    expect(await mine.reeBounty(failing.id)).toMatchObject({ kind: 'entered', slug: a.slug, state: 'failed', last: { status: 'failed', passedCount: 2, totalCount: 3 }, runsLeft: 2 });
    expect(await mine.reeBounty(passing.id)).toMatchObject({ kind: 'entered', slug: b.slug, state: 'pass_private' });
    const won = await mine.reeBounty(winning.id);
    expect(won).toMatchObject({ kind: 'won', slug: c.slug, reward: 5_000 });
    expect(won?.kind === 'won' && won.keepPublicUntil).toBeTruthy();
    expect(await mine.reeBounty(stale.id)).toBeNull();
    expect(await mine.reeBounty(plain.id)).toBeNull();

    /* The marks on 我的 Ree. */
    const listed = await rees.listRees(userId, { q: '', visibility: 'all', sort: 'default', size: 50, page: 1 });
    const markOf = (id: string) => listed.items.find((item) => item.id === id)?.bounty;
    expect([markOf(failing.id), markOf(passing.id), markOf(winning.id), markOf(stale.id), markOf(plain.id)]).toEqual(['entered', 'entered', 'won', null, null]);

    /* The reward still in the balance, and the ledger. */
    expect(await mine.rewardsHeld(userId)).toEqual({ amount: 5_000, titles: [{ zh: '悬赏丙', en: 'Bounty C' }] });
    const ledger = await listEntries(userId, { activity: 'all', page: 1, size: 50 });
    expect(ledger.summary.bounty).toBe(5_000);
    const reward = ledger.items.find((item) => item.reason === 'bounty_reward');
    expect(reward).toMatchObject({ delta: 5_000, bountyTitle: { zh: '悬赏丙', en: 'Bounty C' } });
    const hold = ledger.items.find((item) => item.reason === 'bounty_run_hold' && item.refId === start.runId);
    expect(hold).toMatchObject({ delta: -200, bountyTitle: { zh: '悬赏乙', en: 'Bounty B' } });
    expect(ledger.items.filter((item) => item.reason === 'admin_adjust').every((item) => item.bountyTitle === null)).toBe(true);
  });

  it('nets a reward taken back: part of it lowers the figures, all of it drops the win; a run still going has cost nothing yet', async () => {
    const admin = await consoleAdministrator();
    const userId = await person(10_000);
    const partly = await reeOf(userId, 'Partly Ree');
    const wholly = await reeOf(userId, 'Wholly Ree');
    const running = await reeOf(userId, 'Running Ree');
    const won = async (ree: typeof partly, title: string, rewardCredits: number) => {
      const row = await liveBounty({ title: { zh: title, en: title }, rewardCredits });
      await db().update(schema.ree).set({ isPublic: true, isPublished: true }).where(eq(schema.ree.id, ree.id));
      const [entry] = await db().insert(schema.bountyEntry).values({ bountyId: row.id, userId, reeId: ree.id, status: 'approved' }).returning();
      await runOf(row.id, { userId, ree, entry: entry! }, { status: 'passed', score: 100, passed: 3 });
      await awardEntry(admin.id, entry!.id);
      return entry!;
    };

    /* P: 1,500 of its 5,000 had been spent when it was taken back, so only the rest came back. W: all 4,000 taken back. */
    const p = await won(partly, 'Bounty P', 5_000);
    await db().update(schema.bountyEntry).set({ clawedBackCredits: 1_500 }).where(eq(schema.bountyEntry.id, p.id));
    const w = await won(wholly, 'Bounty W', 4_000);
    expect(await db().transaction((tx) => clawBackReward(tx, w.id, 'copied knowledge'))).toBe(4_000);

    /* R: a run still going, its fee held. */
    const r = await liveBounty({ title: { zh: 'Bounty R', en: 'Bounty R' } });
    const [rEntry] = await db().insert(schema.bountyEntry).values({ bountyId: r.id, userId, reeId: running.id }).returning();
    const run = await runOf(r.id, { userId, ree: running, entry: rEntry! }, { status: 'passed' });
    await db().update(schema.bountyRun).set({ status: 'running', slotState: 'held', score: null, passedCount: null, finishedAt: null, cooldownNotice: null }).where(eq(schema.bountyRun.id, run.id));

    const data = await mine.myBounties(userId);
    /* Paid: 3,500 of P's and nothing of W's. Spent: P's and W's graded runs, not R's still running. */
    expect(data.stats).toMatchObject({ paidOut: 3_500, spent: 400 });
    const card = (bountyId: string) => data.entries.find((entry) => entry.bounty.id === bountyId);
    expect(card(p.bountyId)).toMatchObject({ state: 'awarded', reward: 3_500 });
    expect(card(w.bountyId)).toMatchObject({ reward: 0 });

    expect(await mine.reeBounty(partly.id)).toMatchObject({ kind: 'won', reward: 3_500 });
    expect(await mine.reeBounty(wholly.id)).toBeNull();
    const listed = await rees.listRees(userId, { q: '', visibility: 'all', sort: 'default', size: 50, page: 1 });
    const markOf = (id: string) => listed.items.find((item) => item.id === id)?.bounty;
    expect([markOf(partly.id), markOf(wholly.id), markOf(running.id)]).toEqual(['won', null, 'entered']);

    /* The ledger's bounty figure: both rewards, less the one taken back. */
    expect((await listEntries(userId, { activity: 'all', page: 1, size: 50 })).summary.bounty).toBe(5_000);
    expect(await mine.rewardsHeld(userId)).toEqual({ amount: 5_000, titles: [{ zh: 'Bounty P', en: 'Bounty P' }] });
  });

  it('shows nothing for a person who never entered', async () => {
    const userId = await person(0);
    expect(await mine.myBounties(userId)).toEqual({ stats: { inReview: 0, paidOut: 0, spent: 0, entered: 0 }, entries: [] });
    expect(await mine.myBountyCount(userId)).toBe(0);
    expect(await mine.rewardsHeld(userId)).toEqual({ amount: 0, titles: [] });
  });
});
