/**
 * The bounty's money and tables (docs/design/bounties.md §5, §6): a run's
 * fee held, then charged or given back, always as a pair of entries; a
 * reward withdrawable at once and marked `bounty_funded`, a mark that
 * survives a query fee and a conversion; a clawback that takes only what is
 * left of the reward's own grant; and the tables' own rules.
 */
import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { db, schema } from '@/lib/infra/db';
import { createSession } from '@/lib/services/auth';
import { addGrant, balanceOf, creditQueryFee, InsufficientCredits, placeHold, settleHold } from '@/lib/services/credits';
import { chargeRunFee, clawBackReward, grantReward, holdRunFee, refundRunFee } from '@/lib/services/bounty-ledger';
import { convertEarned } from '@/lib/services/earned';
import { withdrawable } from '@/lib/services/payouts';
import { BOUNTY_DEFAULTS, budgetOf, deadlineFor } from '@/lib/domain/bounty';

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

const entriesFor = (refId: string) => db().select().from(schema.creditEntry).where(eq(schema.creditEntry.refId, refId)).orderBy(schema.creditEntry.createdAt);
const grantOf = async (id: string) => (await db().select().from(schema.creditGrant).where(eq(schema.creditGrant.id, id)))[0]!;

describeWithDb('bounty tables', () => {
  it('migrate again over existing rows without a change, one statement at a time', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    await db().transaction((tx) => grantReward(tx, { userId, entryId: randomUUID(), reeId: ree.id, amount: 100, bountyTitle: 'B' }));
    await aBounty();
    const text = readFileSync(join(process.cwd(), 'db/migrations/0106_bounties.sql'), 'utf8');
    for (const statement of text.split('--> statement-breakpoint')) {
      const code = statement.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n').trim();
      if (code) await db().execute(sql.raw(code));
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

  it('refuses a bounty mark on credits that are not withdrawable earnings', async () => {
    const userId = await person();
    const bad = [
      { source: 'earned' as const, withdrawableAt: null, bountyFunded: true, inviteFunded: false },
      { source: 'welcome' as const, withdrawableAt: null, bountyFunded: true, inviteFunded: false },
      { source: 'earned' as const, withdrawableAt: new Date(), bountyFunded: true, inviteFunded: true },
    ];
    for (const values of bad) await expect(db().insert(schema.creditGrant).values({ userId, amount: 10, remaining: 10, ...values })).rejects.toThrow();
  });
});

describeWithDb('a run’s fee', () => {
  it('is held from spendable credits, then charged whole: a pair of entries, never earned credits', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    const reward = await db().transaction((tx) => grantReward(tx, { userId, entryId: randomUUID(), reeId: ree.id, amount: 5_000, bountyTitle: 'Earlier bounty' }));
    await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: 300, reason: 'admin_adjust', refId: userId }));
    const before = await balanceOf(db(), userId);
    const runId = randomUUID();
    const holdId = await db().transaction((tx) => holdRunFee(tx, { userId, runId, reeId: ree.id, fee: 200, bountyTitle: 'Cretaceous marine reptiles' }));
    expect(await balanceOf(db(), userId)).toBe(before - 200);
    expect((await grantOf(reward.grantId)).remaining).toBe(5_000);

    expect(await db().transaction((tx) => chargeRunFee(tx, holdId))).toBe(200);
    expect(await db().transaction((tx) => chargeRunFee(tx, holdId))).toBeNull();
    const rows = await entriesFor(runId);
    expect(rows.map((row) => [row.reason, row.delta])).toEqual([
      ['bounty_run_hold', -200],
      ['bounty_run_fee', 0],
    ]);
    expect(rows.every((row) => row.reeId === ree.id)).toBe(true);
    expect(await balanceOf(db(), userId)).toBe(before - 200);
    const [hold] = await db().select().from(schema.creditHold).where(eq(schema.creditHold.id, holdId));
    expect(hold).toMatchObject({ kind: 'bounty_run', status: 'settled', amount: 200 });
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
    expect(await db().transaction((tx) => refundRunFee(tx, holdId, 'model unavailable'))).toBe(200);
    expect(await db().transaction((tx) => refundRunFee(tx, holdId))).toBeNull();
    expect(await remaining()).toEqual(before);
    expect((await entriesFor(runId)).map((row) => [row.reason, row.delta])).toEqual([
      ['bounty_run_hold', -200],
      ['bounty_run_refund', 200],
    ]);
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
  it('is withdrawable the moment it is paid, and marked as re0’s', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    const entryId = randomUUID();
    const before = await withdrawable(db(), userId);
    const { grantId } = await db().transaction((tx) => grantReward(tx, { userId, entryId, reeId: ree.id, amount: 20_000, bountyTitle: 'Cretaceous marine reptiles' }));
    expect(await withdrawable(db(), userId)).toBe(before + 20_000);
    expect(await grantOf(grantId)).toMatchObject({ source: 'earned', bountyFunded: true, inviteFunded: false, fundingPurchaseId: null });
    expect((await entriesFor(entryId)).map((row) => [row.reason, row.delta, row.reeId])).toEqual([['bounty_reward', 20_000, ree.id]]);
  });

  it('keeps its mark through a conversion and a query fee it pays, one hop after another', async () => {
    const [winner, owner, next] = [await person('bw'), await person('bo'), await person('bn')];
    const won = await reeOf(winner);
    await db().transaction((tx) => grantReward(tx, { userId: winner, entryId: randomUUID(), reeId: won.id, amount: 3_000, bountyTitle: 'B' }));
    expect(await convertEarned(winner, { credits: 3_000, rateBp: 10_000 })).toMatchObject({ ok: true, received: 3_000 });
    const pack = await db().select().from(schema.creditGrant).where(and(eq(schema.creditGrant.userId, winner), eq(schema.creditGrant.source, 'pack'), eq(schema.creditGrant.convertedPaid, true)));
    expect(pack.map((grant) => [grant.amount, grant.bountyFunded, grant.inviteFunded])).toEqual([[3_000, true, false]]);

    const hop = async (payer: string, payee: string, fee: number) => {
      const ree = await reeOf(payee, fee);
      const holdId = await db().transaction((tx) => placeHold(tx, { userId: payer, kind: 'post', ledger: 'chat_fee', amount: fee, refId: randomUUID(), reeId: ree.id, sources: ['pack'] }));
      await db().transaction(async (tx) => {
        const paid = await settleHold(tx, holdId, fee, { reeId: ree.id, ledger: 'chat_fee' });
        await creditQueryFee(tx, { ownerId: payee, reeId: ree.id, reeName: 'Hop', replyId: randomUUID(), allocations: paid!.chargedAllocations });
      });
      return db().select().from(schema.creditGrant).where(and(eq(schema.creditGrant.userId, payee), eq(schema.creditGrant.source, 'earned')));
    };
    const first = await hop(winner, owner, 3_000);
    expect(first.map((grant) => [grant.amount, grant.bountyFunded, grant.inviteFunded, grant.withdrawableAt !== null])).toEqual([[3_000, true, false, true]]);

    expect(await convertEarned(owner, { credits: 3_000, rateBp: 10_000 })).toMatchObject({ ok: true });
    const second = await hop(owner, next, 3_000);
    expect(second.map((grant) => [grant.amount, grant.bountyFunded, grant.inviteFunded])).toEqual([[3_000, true, false]]);
    /* Matured, the second owner may withdraw it all. */
    expect(await withdrawable(db(), next, false, new Date(Date.now() + 31 * 86_400_000))).toBe(3_000);
  });
});

describeWithDb('taking a reward back', () => {
  it('takes only what is left of the reward’s own grant', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    const bounty = await aBounty();
    const [entry] = await db().insert(schema.bountyEntry).values({ bountyId: bounty.id, reeId: ree.id, userId, status: 'approved' }).returning();
    const reward = await db().transaction(async (tx) => {
      const granted = await grantReward(tx, { userId, entryId: entry!.id, reeId: ree.id, amount: 20_000, bountyTitle: 'B' });
      await tx.update(schema.bountyEntry).set({ status: 'awarded', awardGrantId: granted.grantId, awardedAt: new Date() }).where(eq(schema.bountyEntry.id, entry!.id));
      return granted;
    });
    /* Other earnings, untouched by the clawback. */
    const other = await db().transaction((tx) => addGrant(tx, { userId, source: 'earned', amount: 7_000, reason: 'invite_reward', refId: randomUUID(), withdrawableAt: new Date(), inviteFunded: true }));
    /* Part of the reward converted to Pack (O18) and part held by a payout: neither is taken here. */
    await db().update(schema.creditGrant).set({ remaining: 15_000 }).where(eq(schema.creditGrant.id, reward.grantId));
    const payoutHold = await db().transaction((tx) =>
      placeHold(tx, { userId, kind: 'payout', amount: 4_000, refId: randomUUID(), sources: ['earned'], withdrawableOnly: true }),
    );
    const [held] = await db().select().from(schema.creditHold).where(eq(schema.creditHold.id, payoutHold));
    const fromReward = held!.allocations.filter((part) => part.grantId === reward.grantId).reduce((sum, part) => sum + part.amount, 0);
    const left = 15_000 - fromReward;

    expect(await db().transaction((tx) => clawBackReward(tx, entry!.id, 'copied knowledge'))).toBe(left);
    expect((await grantOf(reward.grantId)).remaining).toBe(0);
    expect((await grantOf(other.grantId)).remaining).toBe(7_000 - (4_000 - fromReward));
    const [after] = await db().select().from(schema.bountyEntry).where(eq(schema.bountyEntry.id, entry!.id));
    expect(after!.clawedBackCredits).toBe(left);
    const rows = await db()
      .select()
      .from(schema.creditEntry)
      .where(and(eq(schema.creditEntry.refId, entry!.id), inArray(schema.creditEntry.reason, ['bounty_reward', 'bounty_reward_clawback'])))
      .orderBy(schema.creditEntry.createdAt);
    expect(rows.map((row) => [row.reason, row.delta])).toEqual([
      ['bounty_reward', 20_000],
      ['bounty_reward_clawback', -left],
    ]);
    expect(rows[1]!.allocations).toEqual([{ grantId: reward.grantId, source: 'earned', amount: left }]);

    /* Again: nothing left, nothing written. */
    expect(await db().transaction((tx) => clawBackReward(tx, entry!.id))).toBe(0);
    expect(await entriesFor(entry!.id)).toHaveLength(2);
  });

  it('takes nothing from an entry with no reward', async () => {
    const userId = await person();
    const ree = await reeOf(userId);
    const bounty = await aBounty();
    const [entry] = await db().insert(schema.bountyEntry).values({ bountyId: bounty.id, reeId: ree.id, userId }).returning();
    expect(await db().transaction((tx) => clawBackReward(tx, entry!.id))).toBe(0);
    expect(await entriesFor(entry!.id)).toHaveLength(0);
  });
});
