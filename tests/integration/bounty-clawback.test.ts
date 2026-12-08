/**
 * A bounty reward taken back stays taken back (docs/design/bounties.md §5.4):
 * part of it paid toward a Plan or Pack and refunded later, or held by a
 * checkout that is abandoned later, comes back into the reward only to be
 * taken back at once. Where a refund gives earned credits back as a new
 * grant like the reward, that grant keeps the bounty mark, and is taken back
 * too when the reward was.
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const billing = await import('@/lib/services/billing');
const { clawBackReward, grantReward } = await import('@/lib/services/bounty-ledger');
const earnedService = await import('@/lib/services/earned');
const { db, schema } = await import('@/lib/infra/db');
const { BOUNTY_DEFAULTS, budgetOf, deadlineFor } = await import('@/lib/domain/bounty');

const PRICES = { planPriceId: 'pri_test_plan', packPriceId: 'pri_test_pack' };
const CONFIG = {
  apiKey: 'test',
  webhookSecret: 'pdl_ntfset_test_secret',
  clientToken: 'test_client',
  environment: 'sandbox' as const,
  ...PRICES,
  checkoutUrl: 'http://localhost/checkout',
};
const DAY = 86_400_000;
const start = new Date('2026-11-01T00:00:00Z');
const end = new Date('2026-12-01T00:00:00Z');
const during = new Date('2026-11-10T00:00:00Z');
const id = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 26)}`;

async function newUser(): Promise<string> {
  const subject = uniqueName('bclaw');
  return (await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'W', avatarUrl: null }, 'zh', '/')).userId;
}

function transactionEvent(userId: string, options: { kind: 'plan' | 'pack'; transactionId: string; subscriptionId?: string | null; total: string }) {
  return {
    event_id: id('evt'),
    event_type: 'transaction.completed',
    occurred_at: new Date().toISOString(),
    data: {
      id: options.transactionId,
      status: 'completed',
      customer_id: 'ctm_test',
      subscription_id: options.subscriptionId ?? null,
      origin: 'web',
      currency_code: 'USD',
      custom_data: { re0_user_id: userId, re0_kind: options.kind },
      billing_period: options.kind === 'plan' ? { starts_at: start.toISOString(), ends_at: end.toISOString() } : null,
      items: [{ quantity: 1, price: { id: options.kind === 'plan' ? PRICES.planPriceId : PRICES.packPriceId } }],
      details: { totals: { grand_total: options.total } },
    },
  };
}

function refundEvent(transactionId: string, total: string, action: 'refund' | 'chargeback_reverse' = 'refund') {
  return { event_id: id('evt'), event_type: 'adjustment.updated', occurred_at: new Date().toISOString(), data: { id: id('adj'), transaction_id: transactionId, action, status: 'approved', totals: { total } } };
}

/** A Plan for the November period, bought through checkout like a user would. */
async function subscribe(userId: string) {
  const subscriptionId = id('sub');
  const transactionId = id('txn');
  await db().insert(schema.paddleCheckout).values({ paddleTransactionId: transactionId, userId, kind: 'plan', quantity: 1, unitCredits: 50_000, createdAt: during });
  await billing.applyPaddleEvent(
    {
      event_id: id('evt'),
      event_type: 'subscription.created',
      occurred_at: new Date().toISOString(),
      data: {
        id: subscriptionId,
        transaction_id: transactionId,
        status: 'active',
        customer_id: 'ctm_test',
        custom_data: { re0_user_id: userId, re0_kind: 'plan' },
        current_billing_period: { starts_at: start.toISOString(), ends_at: end.toISOString() },
        scheduled_change: null,
        items: [{ price: { id: PRICES.planPriceId } }],
        updated_at: start.toISOString(),
      },
    } as never,
    PRICES,
    during,
  );
  await billing.applyPaddleEvent(transactionEvent(userId, { kind: 'plan', transactionId, subscriptionId, total: '1000' }) as never, PRICES, during);
}

const paddle = {
  config: CONFIG,
  now: during,
  create: async () => ({ id: id('txn') }),
  cancel: async () => {},
};

/** A subscriber who won a 50,000 reward the day before. */
async function winnerOf(amount = 50_000) {
  const userId = await newUser();
  await subscribe(userId);
  const [ree] = await db().insert(schema.ree).values({ ownerId: userId, name: 'Won', slug: uniqueName('bcree'), isPublic: true, isPublished: true }).returning();
  const [bounty] = await db()
    .insert(schema.bounty)
    .values({
      slug: uniqueName('bcb'),
      status: 'live',
      subject: 'paleo',
      title: { zh: '悬赏', en: 'Bounty' },
      scope: { zh: '', en: '' },
      brief: { zh: '', en: '' },
      lang: 'zh',
      rewardCredits: amount,
      maxWinners: 1,
      budgetCredits: budgetOf(amount, 1),
      runFeeCredits: BOUNTY_DEFAULTS.runFeeCredits,
      maxRunsPerUser: 3,
      runCooldownMinutes: 360,
      keepPublicDays: 90,
      passRule: BOUNTY_DEFAULTS.passRule,
      deadlineAt: deadlineFor('2099-12-31')!,
    })
    .returning();
  const [entry] = await db().insert(schema.bountyEntry).values({ bountyId: bounty!.id, reeId: ree!.id, userId, status: 'approved' }).returning();
  const paidAt = new Date(during.getTime() - DAY);
  const { grantId } = await db().transaction(async (tx) => {
    const granted = await grantReward(tx, { userId, entryId: entry!.id, reeId: ree!.id, amount, bountyTitle: 'Bounty' }, paidAt);
    await tx.update(schema.bountyEntry).set({ status: 'awarded', awardGrantId: granted.grantId, awardedAt: paidAt }).where(eq(schema.bountyEntry.id, entry!.id));
    await tx.update(schema.bounty).set({ awardedCredits: amount }).where(eq(schema.bounty.id, bounty!.id));
    return granted;
  });
  return { userId, entryId: entry!.id, grantId, bountyId: bounty!.id };
}

/** What the bounty has paid out: its rewards less what was taken back from them. */
const awardedOf = async (bountyId: string) => (await db().select().from(schema.bounty).where(eq(schema.bounty.id, bountyId)))[0]!.awardedCredits;

const grantOf = async (grantId: string) => (await db().select().from(schema.creditGrant).where(eq(schema.creditGrant.id, grantId)))[0]!;
const earnedOf = async (userId: string) => earnedService.earnedBalance(db(), userId, during);
const clawedOf = async (entryId: string) => (await db().select().from(schema.bountyEntry).where(eq(schema.bountyEntry.id, entryId)))[0]!.clawedBackCredits;

beforeAll(async () => {
  await db().delete(schema.billingPrice);
  await db().delete(schema.earnedSettings);
});
afterAll(async () => {
  await db().delete(schema.earnedSettings);
});

describeWithDb('a reward taken back stays taken back', () => {
  it('when the purchase part of it paid for is refunded after the clawback', async () => {
    const { userId, entryId, grantId, bountyId } = await winnerOf(50_000);
    const checkout = await billing.startCheckout(userId, { kind: 'pack', quantity: 1, consent: true, earnedMinor: 300, deductCreditsPerCent: 100 }, paddle);
    expect(checkout.ok).toBe(true);
    const transactionId = (checkout.ok && checkout.transactionId) || '';
    expect(await billing.applyPaddleEvent(transactionEvent(userId, { kind: 'pack', transactionId, total: '700' }) as never, PRICES, during)).toBe('credited');
    expect((await grantOf(grantId)).remaining).toBe(20_000);

    expect(await db().transaction((tx) => clawBackReward(tx, entryId, 'copied knowledge', during))).toBe(20_000);
    /* What was taken back goes back to the bounty's budget. */
    expect(await awardedOf(bountyId)).toBe(30_000);
    /* The Pack refunded in full: the 30,000 it took from the reward come back into it, and are taken back at once, and back to the budget too. */
    await billing.applyPaddleEvent(refundEvent(transactionId, '700') as never, PRICES, during);
    expect((await grantOf(grantId)).remaining).toBe(0);
    expect((await earnedOf(userId)).withdrawable).toBe(0);
    expect(await clawedOf(entryId)).toBe(50_000);
    expect(await awardedOf(bountyId)).toBe(0);
  });

  it('when a checkout that held part of it is abandoned after the clawback', async () => {
    const { userId, entryId, grantId, bountyId } = await winnerOf(50_000);
    const checkout = await billing.startCheckout(userId, { kind: 'pack', quantity: 1, consent: true, earnedMinor: 500, deductCreditsPerCent: 100 }, paddle);
    expect(checkout.ok).toBe(true);
    expect((await grantOf(grantId)).remaining).toBe(0);
    expect(await db().transaction((tx) => clawBackReward(tx, entryId, 'copied knowledge', during))).toBe(0);
    expect(await awardedOf(bountyId)).toBe(50_000);
    /* A day later the sweep releases the checkout's hold: 50,000 back into the reward, taken back at once. */
    expect(await billing.releaseStaleEarnedCheckouts(new Date(during.getTime() + 2 * DAY), { config: CONFIG, cancel: paddle.cancel })).toBeGreaterThanOrEqual(1);
    expect((await grantOf(grantId)).remaining).toBe(0);
    expect((await earnedOf(userId)).withdrawable).toBe(0);
    expect(await clawedOf(entryId)).toBe(50_000);
    expect(await awardedOf(bountyId)).toBe(0);
  });

  it('when a chargeback the merchant won gives back what the chargeback took from it after the clawback: taken back at once, the bounty recounted', async () => {
    const { userId, entryId, grantId, bountyId } = await winnerOf(50_000);
    /* A Pack charged back once its own credits were spent, so the chargeback took 20,000 from the reward: written as the chargeback leaves them. */
    const at = new Date(during.getTime() - DAY / 2);
    const transactionId = id('txn');
    const [purchase] = await db()
      .insert(schema.purchase)
      .values({ userId, kind: 'pack', paddleTransactionId: transactionId, amountMinor: 1_000, credits: 20_000, status: 'chargeback', reversedCredits: 20_000, adjustmentIds: [id('adj')] })
      .returning();
    await db().insert(schema.creditGrant).values({ userId, source: 'pack', amount: 20_000, remaining: 0, purchaseId: purchase!.id, createdAt: at });
    await db().update(schema.creditGrant).set({ remaining: 30_000 }).where(eq(schema.creditGrant.id, grantId));
    await db().insert(schema.creditEntry).values({ userId, delta: -20_000, reason: 'chargeback', refId: purchase!.id, allocations: [{ grantId, source: 'earned', amount: 20_000 }], createdAt: at });

    expect(await db().transaction((tx) => clawBackReward(tx, entryId, 'copied knowledge', during))).toBe(30_000);
    expect(await awardedOf(bountyId)).toBe(20_000);
    /* The merchant wins: the 20,000 go back into the reward, are taken back at once, and back to the budget too. */
    expect(await billing.applyPaddleEvent(refundEvent(transactionId, '1000', 'chargeback_reverse') as never, PRICES, during)).toBe('chargeback_reversed');
    expect((await grantOf(grantId)).remaining).toBe(0);
    expect((await earnedOf(userId)).withdrawable).toBe(0);
    expect(await clawedOf(entryId)).toBe(50_000);
    expect(await awardedOf(bountyId)).toBe(0);
  });

  it('when a refund gives the credits back as a new grant like the reward: marked, and taken back with it', async () => {
    const { userId, entryId, grantId } = await winnerOf(50_000);
    const checkout = await billing.startCheckout(userId, { kind: 'pack', quantity: 1, consent: true, earnedMinor: 300, deductCreditsPerCent: 100 }, paddle);
    const transactionId = (checkout.ok && checkout.transactionId) || '';
    await billing.applyPaddleEvent(transactionEvent(userId, { kind: 'pack', transactionId, total: '700' }) as never, PRICES, during);
    expect(await db().transaction((tx) => clawBackReward(tx, entryId, 'copied knowledge', during))).toBe(20_000);
    /* The reward can take nothing back (as after an earlier return): the refund makes a new grant like it. */
    await db().update(schema.creditGrant).set({ remaining: 50_000 }).where(eq(schema.creditGrant.id, grantId));
    await billing.applyPaddleEvent(refundEvent(transactionId, '700') as never, PRICES, during);
    const returned = (await db().select().from(schema.creditGrant).where(eq(schema.creditGrant.userId, userId))).filter((grant) => grant.source === 'earned' && grant.id !== grantId);
    expect(returned.map((grant) => [grant.amount, grant.bountyFunded, grant.remaining, grant.clawedBackEntryId])).toEqual([[30_000, true, 0, entryId]]);
    expect(await clawedOf(entryId)).toBe(50_000);
  });

  it('a refund of credits from a reward never taken back gives them back with the mark', async () => {
    const { userId, grantId } = await winnerOf(50_000);
    const checkout = await billing.startCheckout(userId, { kind: 'pack', quantity: 1, consent: true, earnedMinor: 300, deductCreditsPerCent: 100 }, paddle);
    const transactionId = (checkout.ok && checkout.transactionId) || '';
    await billing.applyPaddleEvent(transactionEvent(userId, { kind: 'pack', transactionId, total: '700' }) as never, PRICES, during);
    await db().update(schema.creditGrant).set({ remaining: 50_000 }).where(eq(schema.creditGrant.id, grantId));
    await billing.applyPaddleEvent(refundEvent(transactionId, '700') as never, PRICES, during);
    const returned = (await db().select().from(schema.creditGrant).where(eq(schema.creditGrant.userId, userId))).filter((grant) => grant.source === 'earned' && grant.id !== grantId);
    expect(returned.map((grant) => [grant.amount, grant.bountyFunded, grant.inviteFunded, grant.remaining, grant.clawedBackEntryId])).toEqual([[30_000, true, false, 30_000, null]]);
  });
});

/**
 * Holds the bounty's row while `change` runs: the change must stop at the
 * bounty with the reward's grant not locked yet (the bounty before the
 * grants, as a takedown takes them, so the two never cross), then finish
 * once the bounty is free.
 */
async function bountyFirst<T>(bountyId: string, grantId: string, change: () => Promise<T>): Promise<T> {
  let running!: Promise<{ ok: true; value: T } | { ok: false; error: unknown }>;
  let grantFree = false;
  await db().transaction(async (tx) => {
    const holder = Number(((await tx.execute(sql`select pg_backend_pid()::int as pid`)).rows[0] as { pid: number }).pid);
    await tx.select({ id: schema.bounty.id }).from(schema.bounty).where(eq(schema.bounty.id, bountyId)).for('update');
    running = change().then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    for (let tries = 0; ; tries += 1) {
      const waiting = (await db().execute(sql`select pid from pg_stat_activity where ${holder}::int = any(pg_blocking_pids(pid))`)).rows;
      if (waiting.length > 0) break;
      if (tries > 400) throw new Error('the change never waited for the bounty');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    grantFree = await db()
      .transaction(async (other) => {
        await other.execute(sql`select id from credit_grant where id = ${grantId} for update nowait`);
        return true;
      })
      .catch(() => false);
  });
  expect(grantFree).toBe(true);
  const done = await running;
  if (!done.ok) throw done.error;
  return done.value;
}

describeWithDb('credits coming back into a reward taken back lock its bounty before any grant', () => {
  it('a refund of a purchase its deduction paid', async () => {
    const { userId, entryId, grantId, bountyId } = await winnerOf(50_000);
    const checkout = await billing.startCheckout(userId, { kind: 'pack', quantity: 1, consent: true, earnedMinor: 300, deductCreditsPerCent: 100 }, paddle);
    const transactionId = (checkout.ok && checkout.transactionId) || '';
    await billing.applyPaddleEvent(transactionEvent(userId, { kind: 'pack', transactionId, total: '700' }) as never, PRICES, during);
    expect(await db().transaction((tx) => clawBackReward(tx, entryId, 'copied knowledge', during))).toBe(20_000);
    expect(await bountyFirst(bountyId, grantId, () => billing.applyPaddleEvent(refundEvent(transactionId, '700') as never, PRICES, during))).toBe('refunded');
    expect((await grantOf(grantId)).remaining).toBe(0);
    expect(await clawedOf(entryId)).toBe(50_000);
    expect(await awardedOf(bountyId)).toBe(0);
  });

  it('a new checkout replacing one that held it', async () => {
    const { userId, entryId, grantId, bountyId } = await winnerOf(50_000);
    const first = await billing.startCheckout(userId, { kind: 'pack', quantity: 1, consent: true, earnedMinor: 500, deductCreditsPerCent: 100 }, paddle);
    expect(first.ok).toBe(true);
    expect(await db().transaction((tx) => clawBackReward(tx, entryId, 'copied knowledge', during))).toBe(0);
    await bountyFirst(bountyId, grantId, () => billing.startCheckout(userId, { kind: 'pack', quantity: 1, consent: true, earnedMinor: 500, deductCreditsPerCent: 100 }, paddle));
    /* The first checkout's hold went back into the reward and was taken back at once, its bounty recounted. */
    const replaced = await db().select().from(schema.paddleCheckout).where(eq(schema.paddleCheckout.paddleTransactionId, (first.ok && first.transactionId) || ''));
    expect(replaced[0]!.supersededAt).not.toBeNull();
    expect((await grantOf(grantId)).remaining).toBe(0);
    expect(await clawedOf(entryId)).toBe(50_000);
    expect(await awardedOf(bountyId)).toBe(0);
  });
});
