/**
 * The bounty's money and tables (docs/design/bounties.md §5, §6): a run's
 * fee held, then charged or given back, always as a pair of entries, and
 * counted as spent; a reward paid once, withdrawable at once and marked
 * `bounty_funded`, a mark that survives a query fee and a conversion; a
 * clawback that takes only what is left of the reward's own grant, and
 * whatever comes back into it later; and the tables' own rules.
 */
import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { db, schema } from '@/lib/infra/db';
import { createSession } from '@/lib/services/auth';
import { addGrant, balanceOf, clawBackGrant, creditQueryFee, InsufficientCredits, placeHold, releaseHold, settleHold } from '@/lib/services/credits';
import { chargeRunFee, clawBackReward, grantReward, holdRunFee, refundRunFee } from '@/lib/services/bounty-ledger';
import { deleteBountyQuestion } from '@/lib/services/bounty-questions';
import { listEntries } from '@/lib/services/billing';
import { convertEarned } from '@/lib/services/earned';
import { withdrawable } from '@/lib/services/payouts';
import { BOUNTY_DEFAULTS, budgetOf, deadlineFor } from '@/lib/domain/bounty';
import { consoleAdministrator } from '../fixtures/console-administrator';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

async function person(prefix = 'bt') {
  const subject = uniqueName(prefix);
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'B', avatarUrl: null }, 'en', '/');
  return userId;
}

async function reeOf(ownerId: string, queryFee = 0) {
  const [ree] = await db().insert(schema.ree).values({ ownerId, name: 'Marine reptiles', slug: uniqueName('bree'), queryFee, isPublic: true, isPublished: true }).returning();
  return ree!;
}

async function aBounty(changes: Partial<typeof schema.bounty.$inferInsert> = {}) {
  const reward = BOUNTY_DEFAULTS.rewardCredits;
  const places = BOUNTY_DEFAULTS.maxWinners;
  const [bounty] = await db()
    .insert(schema.bounty)
    .values({
      slug: uniqueName('bounty'),
      status: 'live',
      subject: 'paleo',
      title: { zh: '白垩纪海洋爬行动物', en: 'Cretaceous marine reptiles' },
      scope: { zh: '范围', en: 'Scope' },
      brief: { zh: '说明', en: 'Brief' },
      lang: 'zh',
      rewardCredits: reward,
      maxWinners: places,
      budgetCredits: budgetOf(reward, places),
      runFeeCredits: BOUNTY_DEFAULTS.runFeeCredits,
      maxRunsPerUser: BOUNTY_DEFAULTS.maxRunsPerUser,
      runCooldownMinutes: BOUNTY_DEFAULTS.runCooldownMinutes,
      keepPublicDays: BOUNTY_DEFAULTS.keepPublicDays,
      passRule: BOUNTY_DEFAULTS.passRule,
      deadlineAt: deadlineFor('2099-12-31')!,
      ...changes,
    })
    .returning();
  return bounty!;
}

/** An entry that won: the reward paid and recorded on it, as phase 5's award will. */
async function winner(amount = 20_000) {
  const userId = await person('bwin');
  const ree = await reeOf(userId);
  const bounty = await aBounty();
  const [entry] = await db().insert(schema.bountyEntry).values({ bountyId: bounty.id, reeId: ree.id, userId, status: 'approved' }).returning();
  const reward = await db().transaction(async (tx) => {
    const granted = await grantReward(tx, { userId, entryId: entry!.id, reeId: ree.id, amount, bountyTitle: 'B' });
    await tx.update(schema.bountyEntry).set({ status: 'awarded', awardGrantId: granted.grantId, awardedAt: new Date() }).where(eq(schema.bountyEntry.id, entry!.id));
    return granted;
  });
  return { userId, ree, bounty, entryId: entry!.id, grantId: reward.grantId };
}

/** One query fee from `payer`'s Pack credits to a Ree of `payee`'s, credited as a real answer is; the payee's earned grants after. */
async function hop(payer: string, payee: string, fee: number) {
  const ree = await reeOf(payee, fee);
  const holdId = await db().transaction((tx) => placeHold(tx, { userId: payer, kind: 'post', ledger: 'chat_fee', amount: fee, refId: randomUUID(), reeId: ree.id, sources: ['pack'] }));
  await db().transaction(async (tx) => {
    const paid = await settleHold(tx, holdId, fee, { reeId: ree.id, ledger: 'chat_fee' });
    await creditQueryFee(tx, { ownerId: payee, reeId: ree.id, reeName: 'Hop', replyId: randomUUID(), allocations: paid!.chargedAllocations });
  });
  return db().select().from(schema.creditGrant).where(and(eq(schema.creditGrant.userId, payee), eq(schema.creditGrant.source, 'earned')));
}

const entriesFor = (refId: string) => db().select().from(schema.creditEntry).where(eq(schema.creditEntry.refId, refId)).orderBy(schema.creditEntry.createdAt);
const grantOf = async (id: string) => (await db().select().from(schema.creditGrant).where(eq(schema.creditGrant.id, id)))[0]!;
const entryOf = async (id: string) => (await db().select().from(schema.bountyEntry).where(eq(schema.bountyEntry.id, id)))[0]!;

describeWithDb('bounty tables', () => {
  it('migrate again over existing rows without a change, one statement at a time, every migration from 0106 on', async () => {
    await winner(100);
    await aBounty();
    /*
     * The migrations after it too, as production has them: EVERY migration
     * numbered 0106 or later is replayed here, so a later one that cannot
     * run twice (each statement on its own, over rows already written)
     * fails this test, not only the bounty tables. A statement on a
     * constraint a later migration sets again (0107 widens the credit
     * reasons) is left to that migration: rows written since may only fit
     * the later rule.
     */
    const folder = join(process.cwd(), 'db/migrations');
    const files = readdirSync(folder).filter((name) => /^\d{4}_.*\.sql$/.test(name) && name >= '0106_bounties.sql').sort();
    const statements = files.map((file) =>
      readFileSync(join(folder, file), 'utf8')
        .split('--> statement-breakpoint')
        .map((statement) => statement.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n').trim())
        .filter(Boolean),
    );
    const constraintOf = (code: string) => /CONSTRAINT (?:IF EXISTS )?"([^"]+)"/.exec(code)?.[1];
    for (const [at, codes] of statements.entries()) {
      const setLater = new Set(statements.slice(at + 1).flat().map(constraintOf).filter(Boolean));
      for (const code of codes) if (!setLater.has(constraintOf(code))) await db().execute(sql.raw(code));
    }
    expect(await db().select().from(schema.bountySettings)).toHaveLength(1);
  });

  it('has its one settings row, with the defaults', async () => {
    const rows = await db().select().from(schema.bountySettings);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 1,
      maxOpenBudget: BOUNTY_DEFAULTS.maxOpenBudget,
      defaultRunFee: BOUNTY_DEFAULTS.runFeeCredits,
      defaultMaxRuns: BOUNTY_DEFAULTS.maxRunsPerUser,
      defaultCooldownMinutes: BOUNTY_DEFAULTS.runCooldownMinutes,
      defaultKeepPublicDays: BOUNTY_DEFAULTS.keepPublicDays,
      termsConfirmedAt: null,
    });
    await expect(db().insert(schema.bountySettings).values({ id: 2 })).rejects.toThrow();
  });

  it('keeps places, budget and the featured bounty within their rules', async () => {
    await expect(aBounty({ slotsTaken: 6 })).rejects.toThrow();
    await expect(aBounty({ budgetCredits: 1 })).rejects.toThrow();
    await expect(aBounty({ awardedCredits: budgetOf(BOUNTY_DEFAULTS.rewardCredits, BOUNTY_DEFAULTS.maxWinners) + 1 })).rejects.toThrow();
    await expect(aBounty({ subject: 'cooking' as never })).rejects.toThrow();
    /* Earlier tests in this database may have featured one already: one at a time. */
    await db().update(schema.bounty).set({ featuredAt: null });
    await aBounty({ featuredAt: new Date() });
    await expect(aBounty({ featuredAt: new Date() })).rejects.toThrow();
  });

  it('holds a question to three wordings and its rubric to single lines of 200 characters', async () => {
    const bounty = await aBounty({ status: 'draft' });
    let ordinal = 0;
    const ask = (changes: Partial<typeof schema.bountyQuestion.$inferInsert>) =>
      db().insert(schema.bountyQuestion).values({ bountyId: bounty.id, ordinal: (ordinal += 1), question: 'Q?', rubric: ['names the genus'], ...changes });
    await ask({ variants: [1, 2, 3].map((n) => ({ text: `Q${n}?`, draft: false })), rubric: ['x'.repeat(200)] });
    await expect(ask({ variants: [1, 2, 3, 4].map((n) => ({ text: `Q${n}?`, draft: false })) })).rejects.toThrow();
    await expect(ask({ rubric: ['x'.repeat(201)] })).rejects.toThrow();
    await expect(ask({ rubric: ['one\ntwo'] })).rejects.toThrow();
    await expect(ask({ rubric: Array.from({ length: 7 }, () => 'x') })).rejects.toThrow();
  });

  it('gives a person one active entry per bounty and a Ree one open entry at a time', async () => {
    const userId = await person();
    const [one, two] = [await reeOf(userId), await reeOf(userId)];
    const [first, second] = [await aBounty(), await aBounty()];
    const enter = (bountyId: string, reeId: string, status: (typeof schema.bountyEntry.$inferInsert)['status'] = 'entered') =>
      db().insert(schema.bountyEntry).values({ bountyId, reeId, userId, status }).returning();
    await enter(first.id, one.id);
    await expect(enter(first.id, two.id)).rejects.toThrow();
    await expect(enter(second.id, one.id)).rejects.toThrow();
    await enter(second.id, two.id);
    /* A withdrawn entry frees the person, never the Ree in that bounty. */
    await db().update(schema.bountyEntry).set({ status: 'withdrawn', withdrawnAt: new Date() }).where(and(eq(schema.bountyEntry.bountyId, first.id), eq(schema.bountyEntry.reeId, one.id)));
    await expect(enter(first.id, one.id)).rejects.toThrow();
    await expect(enter(first.id, two.id)).rejects.toThrow();
    /* An awarded entry must name its grant. */
    await expect(db().update(schema.bountyEntry).set({ status: 'awarded' }).where(eq(schema.bountyEntry.reeId, two.id))).rejects.toThrow();
  });

  it('takes one appeal per rejection, not one per entry', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    const bounty = await aBounty();
    const [entry] = await db().insert(schema.bountyEntry).values({ bountyId: bounty.id, reeId: ree.id, userId, status: 'rejected', rejections: 1 }).returning();
    const appeal = (rejectionNo: number | null) =>
      db().insert(schema.bountyAppeal).values({ bountyId: bounty.id, entryId: entry!.id, userId, kind: 'rejection', rejectionNo, note: 'My own notes.' });
    await appeal(1);
    await expect(appeal(1)).rejects.toThrow();
    await expect(appeal(null)).rejects.toThrow();
    await appeal(2);
  });

  it('runs an admin’s trial with no entry, person, fee or place, and drops it with its draft', async () => {
    const admin = await consoleAdministrator();
    const owner = await person();
    const ree = await reeOf(owner);
    const bounty = await aBounty({ status: 'draft' });
    const [question] = await db().insert(schema.bountyQuestion).values({ bountyId: bounty.id, ordinal: 1, question: 'Q?', rubric: ['x'] }).returning();
    const snapshot = { asOf: new Date().toISOString(), systemPromptDigest: '', knowledge: [] };
    const run = (changes: Partial<typeof schema.bountyRun.$inferInsert>) =>
      db().insert(schema.bountyRun).values({ bountyId: bounty.id, reeId: ree.id, feeCredits: 0, seed: 7, snapshot, totalCount: 1, ...changes }).returning();
    const [trial] = await run({ trialBy: admin.id, slotState: 'none' });
    await db().insert(schema.bountyRunAnswer).values({ runId: trial!.id, questionId: question!.id, position: 0 });
    /* A trial with a fee, a place or a person, and a person's run without an entry, are refused. */
    await expect(run({ trialBy: admin.id, slotState: 'none', feeCredits: 200 })).rejects.toThrow();
    await expect(run({ trialBy: admin.id, slotState: 'held' })).rejects.toThrow();
    await expect(run({ trialBy: admin.id, slotState: 'none', userId: owner })).rejects.toThrow();
    await expect(run({ slotState: 'held' })).rejects.toThrow();
    await expect(run({ trialBy: admin.id, slotState: 'none', seed: -1 })).rejects.toThrow();
    /* Deleting the draft takes its trial runs, their answers and its questions together. */
    await db().delete(schema.bounty).where(eq(schema.bounty.id, bounty.id));
    expect(await db().select().from(schema.bountyRun).where(eq(schema.bountyRun.id, trial!.id))).toHaveLength(0);
    expect(await db().select().from(schema.bountyRunAnswer).where(eq(schema.bountyRunAnswer.runId, trial!.id))).toHaveLength(0);
    expect(await db().select().from(schema.bountyQuestion).where(eq(schema.bountyQuestion.bountyId, bounty.id))).toHaveLength(0);
  });

  it('deletes a question, with its trial answers, only from a draft nobody has entered and no person has run', async () => {
    const admin = await consoleAdministrator();
    const userId = await person();
    const ree = await reeOf(userId);
    const snapshot = { asOf: new Date().toISOString(), systemPromptDigest: '', knowledge: [] };
    const answered = async (bountyId: string, run: Partial<typeof schema.bountyRun.$inferInsert>) => {
      const [question] = await db().insert(schema.bountyQuestion).values({ bountyId, ordinal: 1, question: 'Q?', rubric: ['x'] }).returning();
      const [made] = await db().insert(schema.bountyRun).values({ bountyId, reeId: ree.id, feeCredits: 0, seed: 7, snapshot, totalCount: 1, ...run }).returning();
      await db().insert(schema.bountyRunAnswer).values({ runId: made!.id, questionId: question!.id, position: 0, state: 'answered', text: 'An answer.', passed: true });
      return { questionId: question!.id, runId: made!.id };
    };
    const remove = (questionId: string) => db().transaction((tx) => deleteBountyQuestion(tx, questionId));
    const answersOf = async (runId: string) => db().select().from(schema.bountyRunAnswer).where(eq(schema.bountyRunAnswer.runId, runId));
    const trial = { trialBy: admin.id, slotState: 'none' as const };

    /* A draft: the question goes, and its trial answer with it. */
    const draft = await aBounty({ status: 'draft' });
    const open = await answered(draft.id, trial);
    expect(await remove(open.questionId)).toEqual({ ok: true });
    expect(await answersOf(open.runId)).toHaveLength(0);
    expect(await remove(open.questionId)).toEqual({ ok: false, reason: 'not_found' });

    /* Published, or locked by an entry, or used by a person's run: refused, the graded answer kept. */
    const live = await aBounty();
    const [entry] = await db().insert(schema.bountyEntry).values({ bountyId: live.id, reeId: ree.id, userId }).returning();
    const graded = await answered(live.id, { entryId: entry!.id, userId, slotState: 'kept', status: 'passed' });
    expect(await remove(graded.questionId)).toEqual({ ok: false, reason: 'locked' });
    const locked = await aBounty({ status: 'draft', lockedAt: new Date() });
    const lockedTrial = await answered(locked.id, trial);
    expect(await remove(lockedTrial.questionId)).toEqual({ ok: false, reason: 'locked' });
    const odd = await aBounty({ status: 'draft' });
    const otherRee = await reeOf(userId);
    const [personEntry] = await db().insert(schema.bountyEntry).values({ bountyId: odd.id, reeId: otherRee.id, userId: await person() }).returning();
    const personRun = await answered(odd.id, { entryId: personEntry!.id, userId: personEntry!.userId, slotState: 'released', status: 'failed' });
    expect(await remove(personRun.questionId)).toEqual({ ok: false, reason: 'locked' });
    expect(await answersOf(graded.runId)).toHaveLength(1);
    expect(await answersOf(lockedTrial.runId)).toHaveLength(1);
    expect(await answersOf(personRun.runId)).toHaveLength(1);
    /* The drafts go, with their trial runs: other files delete every administrator. */
    await db().delete(schema.bounty).where(inArray(schema.bounty.id, [draft.id, locked.id]));
    expect(await db().select().from(schema.bountyRun).where(eq(schema.bountyRun.trialBy, admin.id))).toHaveLength(0);
  });

  it('refuses a bounty mark on credits that are not withdrawable earnings, and a clawback mark without one', async () => {
    const userId = await person();
    const bad = [
      { source: 'earned' as const, withdrawableAt: null, bountyFunded: true, inviteFunded: false },
      { source: 'welcome' as const, withdrawableAt: null, bountyFunded: true, inviteFunded: false },
      { source: 'earned' as const, withdrawableAt: new Date(), bountyFunded: true, inviteFunded: true },
      { source: 'earned' as const, withdrawableAt: new Date(), bountyFunded: false, inviteFunded: false, clawedBackEntryId: randomUUID() },
    ];
    for (const values of bad) await expect(db().insert(schema.creditGrant).values({ userId, amount: 10, remaining: 10, ...values })).rejects.toThrow();
  });
});

describeWithDb('a run’s fee', () => {
  it('is held from spendable credits, then charged whole: a pair of entries, never earned credits, counted as spent', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    const reward = await db().transaction((tx) => grantReward(tx, { userId, entryId: randomUUID(), reeId: ree.id, amount: 5_000, bountyTitle: 'Earlier bounty' }));
    await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: 300, reason: 'admin_adjust', refId: userId }));
    const before = await balanceOf(db(), userId);
    const spentBefore = (await listEntries(userId, { activity: 'all', page: 1, size: 20 })).summary.spend;
    const runId = randomUUID();
    const holdId = await db().transaction((tx) => holdRunFee(tx, { userId, runId, reeId: ree.id, fee: 200, bountyTitle: 'Cretaceous marine reptiles' }));
    expect(await balanceOf(db(), userId)).toBe(before - 200);
    expect((await grantOf(reward.grantId)).remaining).toBe(5_000);
    /* A run holds its fee once. */
    await expect(db().transaction((tx) => holdRunFee(tx, { userId, runId, reeId: ree.id, fee: 200, bountyTitle: 'B' }))).rejects.toThrow();

    const hold = { holdId, runId, reeId: ree.id, bountyTitle: 'Cretaceous marine reptiles' };
    expect(await db().transaction((tx) => chargeRunFee(tx, hold))).toBe(200);
    expect(await db().transaction((tx) => chargeRunFee(tx, hold))).toBeNull();
    const rows = await entriesFor(runId);
    expect(rows.map((row) => [row.reason, row.delta])).toEqual([
      ['bounty_run_hold', -200],
      ['bounty_run_fee', 0],
    ]);
    expect(rows.every((row) => row.reeId === ree.id)).toBe(true);
    expect(rows[1]!.note).toBe('Cretaceous marine reptiles · charged 200 of 200');
    expect(await balanceOf(db(), userId)).toBe(before - 200);
    expect((await listEntries(userId, { activity: 'all', page: 1, size: 20 })).summary.spend).toBe(spentBefore + 200);
    const [closed] = await db().select().from(schema.creditHold).where(eq(schema.creditHold.id, holdId));
    expect(closed).toMatchObject({ kind: 'bounty_run', status: 'settled', amount: 200 });
  });

  it('comes back whole when re0 could not finish the run, to the grants it came from', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: 250, reason: 'admin_adjust', refId: userId }));
    const remaining = async () =>
      Object.fromEntries((await db().select().from(schema.creditGrant).where(eq(schema.creditGrant.userId, userId))).map((grant) => [grant.id, grant.remaining]));
    const before = await remaining();
    const runId = randomUUID();
    const holdId = await db().transaction((tx) => holdRunFee(tx, { userId, runId, reeId: ree.id, fee: 200, bountyTitle: 'B' }));
    const sum = (values: Record<string, number>) => Object.values(values).reduce((total, value) => total + value, 0);
    expect(sum(await remaining())).toBe(sum(before) - 200);
    const hold = { holdId, runId, reeId: ree.id, bountyTitle: 'B' };
    expect(await db().transaction((tx) => refundRunFee(tx, hold))).toBe(200);
    expect(await db().transaction((tx) => refundRunFee(tx, hold))).toBeNull();
    expect(await remaining()).toEqual(before);
    expect((await entriesFor(runId)).map((row) => [row.reason, row.delta])).toEqual([
      ['bounty_run_hold', -200],
      ['bounty_run_refund', 200],
    ]);
  });

  it('is charged or given back once when both are tried at once', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: 500, reason: 'admin_adjust', refId: userId }));
    const runId = randomUUID();
    const holdId = await db().transaction((tx) => holdRunFee(tx, { userId, runId, reeId: ree.id, fee: 200, bountyTitle: 'B' }));
    const hold = { holdId, runId, reeId: ree.id, bountyTitle: 'B' };
    const results = await Promise.all([db().transaction((tx) => chargeRunFee(tx, hold)), db().transaction((tx) => refundRunFee(tx, hold))]);
    expect(results.filter((result) => result !== null)).toEqual([200]);
    const rows = await entriesFor(runId);
    expect(rows).toHaveLength(2);
    expect(['bounty_run_fee', 'bounty_run_refund']).toContain(rows[1]!.reason);
  });

  it('touches only the run’s own fee hold', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: 500, reason: 'admin_adjust', refId: userId }));
    const other = randomUUID();
    const postHold = await db().transaction((tx) => placeHold(tx, { userId, kind: 'post', amount: 100, refId: other }));
    const runId = randomUUID();
    const runHold = await db().transaction((tx) => holdRunFee(tx, { userId, runId, reeId: ree.id, fee: 200, bountyTitle: 'B' }));
    await expect(db().transaction((tx) => chargeRunFee(tx, { holdId: postHold, runId: other, reeId: ree.id, bountyTitle: 'B' }))).rejects.toThrow();
    await expect(db().transaction((tx) => refundRunFee(tx, { holdId: runHold, runId: randomUUID(), reeId: ree.id, bountyTitle: 'B' }))).rejects.toThrow();
    const holds = await db().select().from(schema.creditHold).where(inArray(schema.creditHold.id, [postHold, runHold]));
    expect(holds.map((hold) => hold.status)).toEqual(['held', 'held']);
  });

  it('holds nothing when the balance is short', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    const runId = randomUUID();
    const before = await balanceOf(db(), userId);
    await expect(db().transaction((tx) => holdRunFee(tx, { userId, runId, reeId: ree.id, fee: before + 1, bountyTitle: 'B' }))).rejects.toBeInstanceOf(InsufficientCredits);
    expect(await entriesFor(runId)).toHaveLength(0);
  });
});

describeWithDb('a reward', () => {
  it('is withdrawable the moment it is paid, marked as re0’s, and paid once', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    const entryId = randomUUID();
    const before = await withdrawable(db(), userId);
    const input = { userId, entryId, reeId: ree.id, amount: 20_000, bountyTitle: 'Cretaceous marine reptiles' };
    const first = await db().transaction((tx) => grantReward(tx, input));
    expect(first.created).toBe(true);
    expect(await withdrawable(db(), userId)).toBe(before + 20_000);
    expect(await grantOf(first.grantId)).toMatchObject({ source: 'earned', bountyFunded: true, inviteFunded: false, fundingPurchaseId: null });
    /* Again: the same grant, nothing new; for someone else: refused. */
    expect(await db().transaction((tx) => grantReward(tx, input))).toEqual({ grantId: first.grantId, offset: 0, created: false });
    await expect(db().transaction((tx) => grantReward(tx, { ...input, userId: randomUUID() }))).rejects.toThrow();
    expect(await withdrawable(db(), userId)).toBe(before + 20_000);
    expect((await entriesFor(entryId)).map((row) => [row.reason, row.delta, row.reeId])).toEqual([['bounty_reward', 20_000, ree.id]]);
    /* Two writers past the check cannot both pay: one reward entry per entry. */
    await expect(
      db().insert(schema.creditEntry).values({ userId, delta: 1, reason: 'bounty_reward', refId: entryId, allocations: [{ grantId: first.grantId, source: 'earned', amount: 1 }] }),
    ).rejects.toThrow();
  });

  it('pays an open refund debt first, like any earnings', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    const [purchase] = await db()
      .insert(schema.purchase)
      .values({ userId, kind: 'pack', paddleTransactionId: `txn_${randomUUID().replace(/-/g, '')}`, amountMinor: 1000, credits: 5_000 })
      .returning();
    await db().insert(schema.creditDebt).values({ userId, amount: 5_000, remaining: 5_000, purchaseId: purchase!.id });
    const reward = await db().transaction((tx) => grantReward(tx, { userId, entryId: randomUUID(), reeId: ree.id, amount: 20_000, bountyTitle: 'B' }));
    expect(reward).toMatchObject({ offset: 5_000, created: true });
    expect((await grantOf(reward.grantId)).remaining).toBe(15_000);
    const [debt] = await db().select().from(schema.creditDebt).where(eq(schema.creditDebt.userId, userId));
    expect(debt!.remaining).toBe(0);
  });

  it('keeps its mark through a conversion and a query fee it pays, one hop after another', async () => {
    const [won, owner, next] = [await person('bw'), await person('bo'), await person('bn')];
    const wonRee = await reeOf(won);
    await db().transaction((tx) => grantReward(tx, { userId: won, entryId: randomUUID(), reeId: wonRee.id, amount: 3_000, bountyTitle: 'B' }));
    expect(await convertEarned(won, { credits: 3_000, rateBp: 10_000 })).toMatchObject({ ok: true, received: 3_000 });
    const pack = await db().select().from(schema.creditGrant).where(and(eq(schema.creditGrant.userId, won), eq(schema.creditGrant.source, 'pack'), eq(schema.creditGrant.convertedPaid, true)));
    expect(pack.map((grant) => [grant.amount, grant.bountyFunded, grant.inviteFunded])).toEqual([[3_000, true, false]]);

    const first = await hop(won, owner, 3_000);
    expect(first.map((grant) => [grant.amount, grant.bountyFunded, grant.inviteFunded, grant.withdrawableAt !== null])).toEqual([[3_000, true, false, true]]);

    expect(await convertEarned(owner, { credits: 3_000, rateBp: 10_000 })).toMatchObject({ ok: true });
    const second = await hop(owner, next, 3_000);
    expect(second.map((grant) => [grant.amount, grant.bountyFunded, grant.inviteFunded])).toEqual([[3_000, true, false]]);
    /* Matured, the second owner may withdraw it all. */
    expect(await withdrawable(db(), next, false, new Date(Date.now() + 31 * 86_400_000))).toBe(3_000);
  });

  it('splits one fee paid from invitation and bounty Packs into earnings that keep each mark', async () => {
    const [payer, owner] = [await person('bmix'), await person('bmo')];
    const payerRee = await reeOf(payer);
    await db().transaction(async (tx) => {
      await addGrant(tx, { userId: payer, source: 'earned', amount: 2_000, reason: 'invite_reward', refId: randomUUID(), withdrawableAt: new Date(), inviteFunded: true });
      await grantReward(tx, { userId: payer, entryId: randomUUID(), reeId: payerRee.id, amount: 3_000, bountyTitle: 'B' });
    });
    expect(await convertEarned(payer, { credits: 5_000, rateBp: 10_000 })).toMatchObject({ ok: true, received: 5_000 });
    const earned = await hop(payer, owner, 5_000);
    const marks = earned.map((grant) => [grant.amount, grant.inviteFunded, grant.bountyFunded]).sort((a, b) => Number(a[0]) - Number(b[0]));
    expect(marks).toEqual([
      [2_000, true, false],
      [3_000, false, true],
    ]);
  });
});

describeWithDb('taking a reward back', () => {
  it('takes only what is left of the reward’s own grant: not what was converted, not what a payout holds, not other earnings', async () => {
    const { userId, entryId, grantId } = await winner(20_000);
    /* 5,000 of the reward converted to Pack credits (O18): not pursued. */
    expect(await convertEarned(userId, { credits: 5_000, rateBp: 10_000 })).toMatchObject({ ok: true, received: 5_000 });
    const packs = await db().select().from(schema.creditGrant).where(and(eq(schema.creditGrant.userId, userId), eq(schema.creditGrant.source, 'pack'), eq(schema.creditGrant.convertedPaid, true)));
    expect(packs.map((grant) => [grant.remaining, grant.bountyFunded])).toEqual([[5_000, true]]);
    /* Other earnings, untouched by the clawback, and a payout holding 4,000 of the earnings: not taken here. */
    const other = await db().transaction((tx) => addGrant(tx, { userId, source: 'earned', amount: 7_000, reason: 'invite_reward', refId: randomUUID(), withdrawableAt: new Date(), inviteFunded: true }));
    const payoutHold = await db().transaction((tx) => placeHold(tx, { userId, kind: 'payout', amount: 4_000, refId: randomUUID(), sources: ['earned'], withdrawableOnly: true }));
    const [held] = await db().select().from(schema.creditHold).where(eq(schema.creditHold.id, payoutHold));
    const fromReward = held!.allocations.filter((part) => part.grantId === grantId).reduce((sum, part) => sum + part.amount, 0);
    const left = 15_000 - fromReward;

    expect(await db().transaction((tx) => clawBackReward(tx, entryId, 'copied knowledge'))).toBe(left);
    expect(await grantOf(grantId)).toMatchObject({ remaining: 0, clawedBackEntryId: entryId });
    expect((await grantOf(other.grantId)).remaining).toBe(7_000 - (4_000 - fromReward));
    expect((await grantOf(packs[0]!.id)).remaining).toBe(5_000);
    expect((await entryOf(entryId)).clawedBackCredits).toBe(left);
    const rows = await db()
      .select()
      .from(schema.creditEntry)
      .where(and(eq(schema.creditEntry.refId, entryId), inArray(schema.creditEntry.reason, ['bounty_reward', 'bounty_reward_clawback'])))
      .orderBy(schema.creditEntry.createdAt);
    expect(rows.map((row) => [row.reason, row.delta])).toEqual([
      ['bounty_reward', 20_000],
      ['bounty_reward_clawback', -left],
    ]);
    expect(rows[1]!.allocations).toEqual([{ grantId, source: 'earned', amount: left }]);

    /* Again: nothing left, nothing written. */
    expect(await db().transaction((tx) => clawBackReward(tx, entryId))).toBe(0);
    expect(await entriesFor(entryId)).toHaveLength(2);
  });

  it('takes back what a released hold puts into the reward later, so it never comes back', async () => {
    const { userId, entryId, grantId } = await winner(20_000);
    const payoutHold = await db().transaction((tx) => placeHold(tx, { userId, kind: 'payout', amount: 20_000, refId: randomUUID(), sources: ['earned'], withdrawableOnly: true }));
    expect(await db().transaction((tx) => clawBackReward(tx, entryId, 'copied knowledge'))).toBe(0);
    expect((await grantOf(grantId)).clawedBackEntryId).toBe(entryId);
    /* The payout rejected after the clawback: its 20,000 come back into the reward and are taken back at once. */
    expect(await db().transaction((tx) => releaseHold(tx, payoutHold, { note: 'rejected' }))).toBe(20_000);
    expect((await grantOf(grantId)).remaining).toBe(0);
    expect(await withdrawable(db(), userId)).toBe(0);
    expect((await entryOf(entryId)).clawedBackCredits).toBe(20_000);
    expect((await entriesFor(entryId)).filter((row) => row.reason === 'bounty_reward_clawback').map((row) => row.delta)).toEqual([-20_000]);
  });

  it('a clawback and a payout release into the same reward, at once, wait for each other and never deadlock', async () => {
    const { userId, entryId, grantId } = await winner(20_000);
    const payoutHold = await db().transaction((tx) => placeHold(tx, { userId, kind: 'payout', amount: 20_000, refId: randomUUID(), sources: ['earned'], withdrawableOnly: true }));
    expect(await db().transaction((tx) => clawBackReward(tx, entryId, 'copied knowledge'))).toBe(0);
    /*
     * The entry is held by a third transaction while a second clawback and the
     * release both start: the clawback takes the grant and waits for the entry,
     * the release waits for the grant. Were the clawback to take the entry
     * first, the release would take the grant and both would then want what
     * the other holds.
     */
    const blocked = async (count: number) => {
      for (let tries = 0; tries < 400; tries += 1) {
        const { rows } = await db().execute(sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and cardinality(pg_blocking_pids(pid)) > 0`);
        if (Number((rows[0] as { n: number }).n) >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(`fewer than ${count} transactions waited`);
    };
    let locked!: () => void;
    let release!: () => void;
    const hasLock = new Promise<void>((resolve) => (locked = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    const holder = db().transaction(async (tx) => {
      await tx.select({ id: schema.bountyEntry.id }).from(schema.bountyEntry).where(eq(schema.bountyEntry.id, entryId)).for('update');
      locked();
      await gate;
    });
    await hasLock;
    const again = db().transaction((tx) => clawBackReward(tx, entryId, 'again'));
    const settledAgain = again.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error: String(error) }),
    );
    await blocked(1);
    const released = db().transaction((tx) => releaseHold(tx, payoutHold, { note: 'rejected' }));
    const settledRelease = released.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error: String(error) }),
    );
    await blocked(2);
    release();
    await holder;
    expect(await Promise.all([settledAgain, settledRelease])).toEqual([
      { ok: true, value: 0 },
      { ok: true, value: 20_000 },
    ]);
    /* The release put 20,000 back into the reward; they were taken back at once. */
    expect((await grantOf(grantId)).remaining).toBe(0);
    expect((await entryOf(entryId)).clawedBackCredits).toBe(20_000);
    expect(await withdrawable(db(), userId)).toBe(0);
  });

  it('takes nothing from an entry with no reward, and refuses a grant that is not the entry’s reward', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    const bounty = await aBounty();
    const [entry] = await db().insert(schema.bountyEntry).values({ bountyId: bounty.id, reeId: ree.id, userId }).returning();
    expect(await db().transaction((tx) => clawBackReward(tx, entry!.id))).toBe(0);
    expect(await entriesFor(entry!.id)).toHaveLength(0);

    const won = await winner(1_000);
    const elsewhere = await db().transaction((tx) => addGrant(tx, { userId: won.userId, source: 'earned', amount: 500, reason: 'invite_reward', refId: randomUUID(), withdrawableAt: new Date(), inviteFunded: true }));
    await expect(db().transaction((tx) => clawBackGrant(tx, elsewhere.grantId, won.entryId))).rejects.toThrow();
    await expect(db().transaction((tx) => clawBackGrant(tx, won.grantId, entry!.id))).rejects.toThrow();
    expect((await grantOf(elsewhere.grantId)).remaining).toBe(500);
    expect((await grantOf(won.grantId)).remaining).toBe(1_000);
  });
});
