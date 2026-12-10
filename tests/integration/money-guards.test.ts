/**
 * Guards on the money path (review M5, M10, M15 and the low refund-order
 * item): a Paddle payment is credited only against our own checkout or a
 * subscription we hold, never on `custom_data` alone; a refund that beats
 * its payment is retried, not dropped; a payout is not requested, approved
 * or paid while the user owes a refund or is disabled; a console credit
 * adjustment applies once per idempotency key.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { withKycSubmissionsOpen } from '../fixtures/kyc-submissions';

vi.mock('@/lib/infra/blob-access', () => ({
  blobInfo: async () => ({ size: 200_000, contentType: 'image/png' }),
  signedReadUrl: async (pathname: string) => ({ url: `https://blob.test/${pathname}`, expiresAt: new Date(Date.now() + 60_000) }),
  listByPrefix: async () => ({ blobs: [], cursor: null }),
  deleteBlobs: async () => undefined,
}));
vi.mock('@/lib/infra/blob', () => ({ uploadTicket: async (pathname: string) => ({ pathname, token: 'client-token' }) }));

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

withKycSubmissionsOpen();

const { createSession } = await import('@/lib/services/auth');
const { addGrant, balanceOf, expirePlanGrants, placeHold } = await import('@/lib/services/credits');
const billing = await import('@/lib/services/billing');
const kyc = await import('@/lib/services/kyc');
const payouts = await import('@/lib/services/payouts');
const adminUsers = await import('@/lib/services/admin-users');
const { reportingDate } = await import('@/lib/domain/statistics');
const { db, schema } = await import('@/lib/infra/db');

const PRICES = { planPriceId: 'pri_guard_plan', packPriceId: 'pri_guard_pack' };
const DAY = 24 * 60 * 60 * 1000;
const during = new Date('2026-11-10T00:00:00Z');
const start = new Date('2026-11-01T00:00:00Z');
const end = new Date('2026-12-01T00:00:00Z');

const id = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 26)}`;

async function newUser(prefix = 'guard'): Promise<string> {
  const subject = uniqueName(prefix);
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: prefix, avatarUrl: null }, 'zh', '/');
  return userId;
}

async function newAdministrator(): Promise<string> {
  const [row] = await db()
    .insert(schema.administrator)
    .values({ name: 'Reviewer', email: `${uniqueName('admin')}@example.test`, passwordHash: 'x', totpSecretCipher: 'x' })
    .returning({ id: schema.administrator.id });
  return row!.id;
}

function transaction(userId: string | null, options: { kind: 'plan' | 'pack'; transactionId?: string; subscriptionId?: string | null; origin?: string; priceId?: string; quantity?: number; total?: string }) {
  return {
    event_id: id('evt'),
    event_type: 'transaction.completed',
    occurred_at: during.toISOString(),
    data: {
      id: options.transactionId ?? id('txn'),
      status: 'completed',
      customer_id: 'ctm_test',
      subscription_id: options.subscriptionId ?? null,
      origin: options.origin ?? 'web',
      currency_code: 'USD',
      custom_data: userId ? { re0_user_id: userId, re0_kind: options.kind } : null,
      billing_period: options.kind === 'plan' ? { starts_at: start.toISOString(), ends_at: end.toISOString() } : null,
      items: [{ quantity: options.quantity ?? 1, price: { id: options.priceId ?? (options.kind === 'plan' ? PRICES.planPriceId : PRICES.packPriceId) } }],
      details: { totals: { grand_total: options.total ?? String(1000 * (options.quantity ?? 1)) } },
    },
  };
}

function subscriptionCreated(userId: string, subscriptionId: string, transactionId: string) {
  return {
    event_id: id('evt'),
    event_type: 'subscription.created',
    occurred_at: during.toISOString(),
    data: {
      id: subscriptionId,
      status: 'active',
      customer_id: 'ctm_test',
      custom_data: { re0_user_id: userId, re0_kind: 'plan' },
      current_billing_period: { starts_at: start.toISOString(), ends_at: end.toISOString() },
      scheduled_change: null,
      items: [{ price: { id: PRICES.planPriceId } }],
      updated_at: start.toISOString(),
      transaction_id: transactionId,
    },
  };
}

/** The row `startCheckout` writes when it opens a Paddle checkout for the user. */
async function checkout(userId: string, kind: 'plan' | 'pack', options: { transactionId?: string; priceId?: string; quantity?: number; unitPriceMinor?: number } = {}) {
  const transactionId = options.transactionId ?? id('txn');
  await db()
    .insert(schema.paddleCheckout)
    .values({
      paddleTransactionId: transactionId,
      userId,
      kind,
      quantity: options.quantity ?? 1,
      priceKey: 'test',
      unitPriceMinor: options.unitPriceMinor ?? 1_000,
      unitCredits: kind === 'plan' ? 50_000 : 100_000,
      paddlePriceId: options.priceId ?? (kind === 'plan' ? PRICES.planPriceId : PRICES.packPriceId),
    });
  return transactionId;
}

async function purchases(userId: string) {
  return db().select().from(schema.purchase).where(eq(schema.purchase.userId, userId));
}

describeWithDb('Paddle payments are credited from our own records (M5)', () => {
  it('a payment for a checkout we opened is credited to that checkout’s buyer', async () => {
    const userId = await newUser();
    const transactionId = await checkout(userId, 'pack');
    expect(await billing.applyPaddleEvent(transaction(userId, { kind: 'pack', transactionId }), PRICES, during)).toBe('credited');
    expect((await purchases(userId)).map((row) => row.credits)).toEqual([100_000]);
  });

  it('a payment opened outside our checkout is recorded, not credited, whoever custom_data names', async () => {
    const userId = await newUser();
    const before = await balanceOf(db(), userId);
    const event = transaction(userId, { kind: 'pack' });
    expect(await billing.applyPaddleEvent(event, PRICES, during)).toBe('unmatched');
    expect(await purchases(userId)).toHaveLength(0);
    expect(await balanceOf(db(), userId)).toBe(before);
    const [recorded] = await db().select().from(schema.billingEvent).where(eq(schema.billingEvent.id, event.event_id));
    expect(recorded).toMatchObject({ outcome: 'unmatched' });
  });

  it('a checkout of one user cannot be credited to another, nor for a price or amount it did not quote', async () => {
    const buyer = await newUser();
    const other = await newUser();
    const forOther = await checkout(buyer, 'pack');
    expect(await billing.applyPaddleEvent(transaction(other, { kind: 'pack', transactionId: forOther }), PRICES, during)).toBe('unmatched');
    /* A replaced (retired) price, still in the catalogue, on a checkout quoted at the current one. */
    await db().insert(schema.billingPrice).values({ environment: 'sandbox', kind: 'pack', priceMinor: 500, credits: 100_000, paddlePriceId: 'pri_guard_old_pack', enabled: false });
    const retired = await checkout(buyer, 'pack');
    expect(await billing.applyPaddleEvent(transaction(buyer, { kind: 'pack', transactionId: retired, priceId: 'pri_guard_old_pack' }), PRICES, during)).toBe('unmatched');
    const cheap = await checkout(buyer, 'pack', { quantity: 1 });
    expect(await billing.applyPaddleEvent(transaction(buyer, { kind: 'pack', transactionId: cheap, quantity: 3, total: '1000' }), PRICES, during)).toBe('unmatched');
    expect(await purchases(buyer)).toHaveLength(0);
    expect(await purchases(other)).toHaveLength(0);
  });

  it('a subscription is mirrored only from our Plan checkout, and its renewals are credited to its holder', async () => {
    const userId = await newUser();
    /* Started outside our checkout: not mirrored, so its renewals have no holder. */
    const stray = id('sub');
    expect(await billing.applyPaddleEvent(subscriptionCreated(userId, stray, id('txn')), PRICES, during)).toBe('unmatched');
    expect(await db().select().from(schema.subscription).where(eq(schema.subscription.paddleSubscriptionId, stray))).toHaveLength(0);

    const subscriptionId = id('sub');
    const first = await checkout(userId, 'plan');
    expect(await billing.applyPaddleEvent(subscriptionCreated(userId, subscriptionId, first), PRICES, during)).toBe('subscription');
    expect(await billing.applyPaddleEvent(transaction(userId, { kind: 'plan', transactionId: first, subscriptionId }), PRICES, during)).toBe('credited');
    /* A renewal has no checkout; the subscription says whose it is, whatever custom_data says. */
    const someoneElse = await newUser();
    expect(await billing.applyPaddleEvent(transaction(someoneElse, { kind: 'plan', subscriptionId, origin: 'subscription_recurring' }), PRICES, during)).toBe('credited');
    expect(await purchases(userId)).toHaveLength(2);
    expect(await purchases(someoneElse)).toHaveLength(0);
  });

  it('a refund that arrives before its payment is retried, and leaves no trace', async () => {
    const event = {
      event_id: id('evt'),
      event_type: 'adjustment.updated',
      occurred_at: during.toISOString(),
      data: { id: id('adj'), transaction_id: id('txn'), action: 'refund', status: 'approved', totals: { total: '1000' } },
    };
    await expect(billing.applyPaddleEvent(event, PRICES, during)).rejects.toBeInstanceOf(billing.RetryLater);
    expect(await db().select().from(schema.billingEvent).where(eq(schema.billingEvent.id, event.event_id))).toHaveLength(0);
  });
});

/* ------------------------------------------------ refunds and chargebacks */

function adjustment(transactionId: string, action: string, total = '1000') {
  return {
    event_id: id('evt'),
    event_type: 'adjustment.updated',
    occurred_at: during.toISOString(),
    data: { id: id('adj'), transaction_id: transactionId, action, status: 'approved', totals: { total } },
  };
}

/** A Pack bought at `at`; a second one bought later is the newer one, spent after the first (equal times leave the order to the database). */
async function boughtPack(userId: string, at = during) {
  const transactionId = await checkout(userId, 'pack');
  await billing.applyPaddleEvent(transaction(userId, { kind: 'pack', transactionId }), PRICES, at);
  return transactionId;
}

async function spend(userId: string, amount: number, now = during) {
  await db().transaction((tx) => placeHold(tx, { userId, kind: 'knowledge', amount, refId: randomUUID() }, now));
}

async function debts(userId: string) {
  return db().select().from(schema.creditDebt).where(eq(schema.creditDebt.userId, userId));
}

async function packGrant(userId: string, transactionId: string) {
  const [purchase] = await db().select().from(schema.purchase).where(eq(schema.purchase.paddleTransactionId, transactionId));
  const [grant] = await db().select().from(schema.creditGrant).where(eq(schema.creditGrant.purchaseId, purchase!.id));
  return grant!;
}

describeWithDb('a refund takes back from the purchase, then the other balances, then owes (terms s5)', () => {
  it('recovers what the purchase no longer holds from the other balances, with no debt', async () => {
    const userId = await newUser();
    const transactionId = await boughtPack(userId);
    const second = await boughtPack(userId, new Date(during.getTime() + 1000));
    /* Welcome (100,000) is spent first, then 60,000 of the older Pack. */
    await spend(userId, 160_000);
    expect(await balanceOf(db(), userId, during)).toBe(140_000);
    expect(await billing.applyPaddleEvent(adjustment(transactionId, 'refund'), PRICES, during)).toBe('refunded');
    /* Its own 40,000 left, then 60,000 of the second Pack. */
    expect(await balanceOf(db(), userId, during)).toBe(40_000);
    expect((await packGrant(userId, transactionId)).remaining).toBe(0);
    expect((await packGrant(userId, second)).remaining).toBe(40_000);
    expect(await debts(userId)).toEqual([]);
  });

  it('owes what nothing covers, and the balance never goes below zero', async () => {
    const userId = await newUser();
    const transactionId = await boughtPack(userId);
    await spend(userId, 190_000);
    expect(await billing.applyPaddleEvent(adjustment(transactionId, 'refund'), PRICES, during)).toBe('refunded');
    expect(await balanceOf(db(), userId, during)).toBe(0);
    expect((await debts(userId)).map((row) => row.amount)).toEqual([90_000]);
    const [entry] = await db().select().from(schema.creditEntry).where(and(eq(schema.creditEntry.userId, userId), eq(schema.creditEntry.reason, 'refund')));
    expect(entry!.delta).toBe(-10_000);
  });

  it('a partial refund takes back its share, and a second one the rest, owing what is gone', async () => {
    const userId = await newUser();
    const transactionId = await boughtPack(userId);
    /* Welcome first, then 30,000 of the Pack: 70,000 of it left. */
    await spend(userId, 130_000);
    expect(await billing.applyPaddleEvent(adjustment(transactionId, 'refund', '500'), PRICES, during)).toBe('refunded');
    expect((await packGrant(userId, transactionId)).remaining).toBe(20_000);
    expect(await debts(userId)).toEqual([]);
    expect(await billing.applyPaddleEvent(adjustment(transactionId, 'refund', '500'), PRICES, during)).toBe('refunded');
    expect(await balanceOf(db(), userId, during)).toBe(0);
    expect((await debts(userId)).map((row) => row.amount)).toEqual([30_000]);
    const [purchase] = await purchases(userId);
    expect(purchase).toMatchObject({ status: 'refunded', reversedCredits: 100_000 });
  });

  it('a Plan period that ended: what expired unused is taken from nowhere; what was spent comes from the other balances', async () => {
    const userId = await newUser();
    const subscriptionId = id('sub');
    const first = await checkout(userId, 'plan');
    await billing.applyPaddleEvent(subscriptionCreated(userId, subscriptionId, first), PRICES, during);
    await billing.applyPaddleEvent(transaction(userId, { kind: 'plan', transactionId: first, subscriptionId }), PRICES, during);
    /* 10,000 of the Plan's 50,000 spent (Plan credits go first), the other 40,000 expire with the period. */
    await spend(userId, 10_000);
    const after = new Date(end.getTime() + 1000);
    await db().transaction((tx) => expirePlanGrants(tx, { userId, cutoff: after }, after));
    const welcome = await balanceOf(db(), userId, after);
    expect(welcome).toBe(100_000);
    expect(await billing.applyPaddleEvent(adjustment(first, 'refund'), PRICES, after)).toBe('refunded');
    expect(await balanceOf(db(), userId, after)).toBe(welcome - 10_000);
    expect(await debts(userId)).toEqual([]);
    const [entry] = await db().select().from(schema.creditEntry).where(and(eq(schema.creditEntry.userId, userId), eq(schema.creditEntry.reason, 'refund')));
    expect(entry!.note).toContain('40000 expired unused, not owed');
  });

  it('never takes earned credits held for a payout; within earned, what is withdrawable goes last', async () => {
    const userId = await newUser();
    const transactionId = await boughtPack(userId);
    const now = new Date();
    await db().transaction(async (tx) => {
      await addGrant(tx, { userId, source: 'earned', amount: 100_000, reason: 'query_fee_earned', refId: randomUUID(), withdrawableAt: new Date(now.getTime() - DAY) }, now);
      await addGrant(tx, { userId, source: 'earned', amount: 20_000, reason: 'query_fee_earned', refId: randomUUID(), withdrawableAt: new Date(now.getTime() + DAY) }, now);
    });
    await db().transaction((tx) => placeHold(tx, { userId, kind: 'payout', amount: 60_000, refId: randomUUID(), sources: ['earned'], withdrawableOnly: true }, now));
    /* Welcome and the whole Pack spent; 20,000 maturing and 40,000 withdrawable earned left, 60,000 held. */
    await spend(userId, 200_000, now);
    expect(await billing.applyPaddleEvent(adjustment(transactionId, 'refund'), PRICES, now)).toBe('refunded');
    const earned = await db().select().from(schema.creditGrant).where(and(eq(schema.creditGrant.userId, userId), eq(schema.creditGrant.source, 'earned')));
    expect(earned.map((grant) => grant.remaining)).toEqual([0, 0]);
    expect((await debts(userId)).map((row) => row.amount)).toEqual([40_000]);
    const [hold] = await db().select().from(schema.creditHold).where(and(eq(schema.creditHold.userId, userId), eq(schema.creditHold.kind, 'payout')));
    expect(hold).toMatchObject({ status: 'held', amount: 60_000 });
    expect(await payouts.withdrawable(db(), userId, false, now)).toBe(0);
  });

  it('a chargeback and its reversal: taken from the purchase and another Pack, given back to both', async () => {
    const userId = await newUser();
    const transactionId = await boughtPack(userId);
    const second = await boughtPack(userId, new Date(during.getTime() + 1000));
    await spend(userId, 130_000);
    expect(await billing.applyPaddleEvent(adjustment(transactionId, 'chargeback'), PRICES, during)).toBe('charged_back');
    expect(await balanceOf(db(), userId, during)).toBe(70_000);
    expect((await packGrant(userId, second)).remaining).toBe(70_000);
    expect(await debts(userId)).toEqual([]);
    expect(await billing.applyPaddleEvent(adjustment(transactionId, 'chargeback_reverse'), PRICES, during)).toBe('chargeback_reversed');
    expect(await balanceOf(db(), userId, during)).toBe(170_000);
    expect((await packGrant(userId, transactionId)).remaining).toBe(70_000);
    expect((await packGrant(userId, second)).remaining).toBe(100_000);
    const restored = (await purchases(userId)).find((row) => row.paddleTransactionId === transactionId);
    expect(restored).toMatchObject({ status: 'paid', reversedCredits: 0 });
  });

  it('a chargeback the merchant wins gives back what it took: the debt first, then the Pack, once', async () => {
    const userId = await newUser();
    const transactionId = await boughtPack(userId);
    await spend(userId, 130_000);
    expect(await billing.applyPaddleEvent(adjustment(transactionId, 'chargeback'), PRICES, during)).toBe('charged_back');
    expect((await debts(userId)).map((row) => row.remaining)).toEqual([30_000]);
    const [purchase] = await purchases(userId);
    expect(purchase).toMatchObject({ status: 'chargeback', reversedCredits: 100_000 });

    const reverse = adjustment(transactionId, 'chargeback_reverse');
    expect(await billing.applyPaddleEvent(reverse, PRICES, during)).toBe('chargeback_reversed');
    expect((await debts(userId)).map((row) => row.remaining)).toEqual([0]);
    expect(await balanceOf(db(), userId, during)).toBe(70_000);
    const [restored] = await purchases(userId);
    expect(restored).toMatchObject({ status: 'paid', reversedCredits: 0 });
    const entries = await db().select().from(schema.creditEntry).where(and(eq(schema.creditEntry.userId, userId), eq(schema.creditEntry.reason, 'chargeback_reverse')));
    expect(entries.map((entry) => entry.delta)).toEqual([70_000]);
    /* Re-delivered under a new event id: the adjustment id is applied once. */
    expect(await billing.applyPaddleEvent({ ...reverse, event_id: id('evt') }, PRICES, during)).toBe('already_reversed');
  });

  it('a refund delivered again, under the same or a new event id, is applied once', async () => {
    const userId = await newUser();
    const transactionId = await boughtPack(userId);
    await boughtPack(userId, new Date(during.getTime() + 1000));
    await spend(userId, 160_000);
    const refund = adjustment(transactionId, 'refund');
    expect(await billing.applyPaddleEvent(refund, PRICES, during)).toBe('refunded');
    const balance = await balanceOf(db(), userId, during);
    expect(await billing.applyPaddleEvent({ ...refund, event_id: id('evt') }, PRICES, during)).toBe('already_reversed');
    expect(await billing.applyPaddleEvent(refund, PRICES, during)).not.toBe('refunded');
    expect(await balanceOf(db(), userId, during)).toBe(balance);
    const entries = await db().select().from(schema.creditEntry).where(and(eq(schema.creditEntry.userId, userId), eq(schema.creditEntry.reason, 'refund')));
    expect(entries).toHaveLength(1);
  });
});

describeWithDb('unmatched payments for the console (M5 follow-up)', () => {
  it('lists the payments that were recorded but not credited, newest first, with the count', async () => {
    const userId = await newUser();
    const event = transaction(userId, { kind: 'pack' });
    expect(await billing.applyPaddleEvent(event, PRICES, during)).toBe('unmatched');
    const listed = await billing.unmatchedBillingEvents(200);
    expect(listed.total).toBeGreaterThanOrEqual(1);
    expect(listed.items.find((item) => item.id === event.event_id)).toMatchObject({ eventType: 'transaction.completed', transactionId: event.data.id, userId, priceIds: [PRICES.packPriceId] });
  });
});

/* ---------------------------------------------------------------- payouts */

function kycForm(userId: string) {
  return {
    legalName: 'Mei Lin',
    country: 'Malaysia',
    documentKind: 'passport',
    documentLast4: '2048',
    documentExpires: reportingDate(Date.now() + 365 * DAY),
    taxForm: 'W-8BEN',
    declared: true,
    consent: true,
    documentBlob: `kyc/${userId}/${randomUUID()}.png`,
    selfieBlob: `kyc/${userId}/${randomUUID()}.png`,
  };
}

/** Verified, with a PayPal address and `earned` credits that are paid for and matured. */
async function payableCreator(reviewer: string, earned = 700_000): Promise<string> {
  const userId = await newUser('creator');
  const record = await kyc.submitKyc(userId, kycForm(userId));
  await kyc.decideKyc(reviewer, record.id, 'verified', { matched: true });
  await payouts.setPaypalEmail(userId, 'creator@example.com');
  await db().transaction((tx) => addGrant(tx, { userId, source: 'earned', amount: earned, reason: 'query_fee_earned', refId: randomUUID(), withdrawableAt: new Date(Date.now() - DAY) }));
  return userId;
}

/** A refund debt: it names the refunded purchase. A usage debt (no purchase) never holds back a payout (review S3). */
async function owe(userId: string, amount: number) {
  const [purchase] = await db()
    .insert(schema.purchase)
    .values({ userId, kind: 'pack', paddleTransactionId: `txn_${randomUUID().replace(/-/g, '')}`, amountMinor: 1_000, credits: amount, status: 'refunded', reversedCredits: amount })
    .returning({ id: schema.purchase.id });
  await db().insert(schema.creditDebt).values({ userId, amount, remaining: amount, purchaseId: purchase!.id });
}

describeWithDb('payouts wait for refund debts and stop for disabled accounts (M10)', () => {
  it('refuses a request while a refund is owed', async () => {
    const reviewer = await newAdministrator();
    const userId = await payableCreator(reviewer);
    await owe(userId, 100_000);
    await expect(payouts.requestPayout(userId, 600_000)).rejects.toMatchObject({ code: 'debt_open' });
  });

  it('refuses approval and payment once a debt or a disabled account appears; rejection still works', async () => {
    const reviewer = await newAdministrator();
    const userId = await payableCreator(reviewer);
    const payout = await payouts.requestPayout(userId, 600_000);
    await owe(userId, 100_000);
    await expect(payouts.decidePayout(reviewer, payout.id, 'approved', '')).rejects.toMatchObject({ code: 'debt_open' });
    expect((await payouts.payoutDetail(payout.id))).toMatchObject({ payable: false, user: { debt: 100_000 } });
    await db().update(schema.creditDebt).set({ remaining: 0 }).where(eq(schema.creditDebt.userId, userId));
    await payouts.decidePayout(reviewer, payout.id, 'approved', '');
    await db().update(schema.user).set({ disabledAt: new Date() }).where(eq(schema.user.id, userId));
    await expect(payouts.recordPayment(reviewer, payout.id, { transferId: uniqueName('PP'), paid: '59.00' })).rejects.toMatchObject({ code: 'disabled' });
    const failed = await payouts.failPayout(reviewer, payout.id, 'account disabled');
    expect(failed.status).toBe('failed');
  });

  it('only matured, paid-for earned credits count as withdrawable', async () => {
    const userId = await newUser('earner');
    const now = new Date();
    await db().transaction(async (tx) => {
      await addGrant(tx, { userId, source: 'earned', amount: 300_000, reason: 'query_fee_earned', refId: randomUUID(), withdrawableAt: new Date(now.getTime() - DAY) });
      await addGrant(tx, { userId, source: 'earned', amount: 200_000, reason: 'query_fee_earned', refId: randomUUID(), withdrawableAt: new Date(now.getTime() + DAY) });
      await addGrant(tx, { userId, source: 'earned', amount: 100_000, reason: 'query_fee_earned', refId: randomUUID(), withdrawableAt: null });
    });
    expect(await payouts.withdrawable(db(), userId, false, now)).toBe(300_000);
    expect(await payouts.withdrawable(db(), userId, false, new Date(now.getTime() + 2 * DAY))).toBe(500_000);
  });
});

/* ------------------------------------- two reversals that cross accounts */

/**
 * A Pack charged back that took 1,000 from its buyer's earnings (paid for by
 * the other account's Pack) and, leaving the buyer owing, voided 1,000 of
 * the other account's earnings it had paid for. Written as the chargeback
 * leaves them, so two such purchases point at each other's grants.
 */
async function chargedBackAcross(buyer: string) {
  const at = new Date(during.getTime() - DAY);
  const [purchase] = await db()
    .insert(schema.purchase)
    .values({ userId: buyer, kind: 'pack', paddleTransactionId: id('txn'), amountMinor: 1_000, credits: 10_000, status: 'chargeback', reversedCredits: 10_000, adjustmentIds: [id('adj')] })
    .returning();
  await db().insert(schema.creditGrant).values({ userId: buyer, source: 'pack', amount: 10_000, remaining: 0, purchaseId: purchase!.id, createdAt: at });
  return purchase!;
}

async function earnedFrom(userId: string, fundingPurchaseId: string) {
  const [grant] = await db()
    .insert(schema.creditGrant)
    .values({ userId, source: 'earned', amount: 2_000, remaining: 0, fundingPurchaseId, withdrawableAt: new Date(during.getTime() + 10 * DAY), createdAt: new Date(during.getTime() - 2 * DAY) })
    .returning({ id: schema.creditGrant.id });
  return grant!.id;
}

async function ledgerOf(purchase: { id: string; userId: string }, taken: string, owner: string, voided: string) {
  const at = new Date(during.getTime() - DAY);
  await db().insert(schema.creditEntry).values([
    { userId: purchase.userId, delta: -1_000, reason: 'chargeback', refId: purchase.id, allocations: [{ grantId: taken, source: 'earned', amount: 1_000 }], createdAt: at },
    { userId: owner, delta: -1_000, reason: 'earned_void', refId: purchase.id, allocations: [{ grantId: voided, source: 'earned', amount: 1_000 }], createdAt: at },
  ]);
  await db().insert(schema.creditDebt).values({ userId: purchase.userId, amount: 9_000, remaining: 9_000, purchaseId: purchase.id, createdAt: at });
}

const blockedBy = async (pid: number) => ((await db().execute(sql`select pid::int as pid from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`)).rows as { pid: number }[]).map((row) => Number(row.pid));

async function until(check: () => Promise<boolean>, what: string) {
  for (let tries = 0; tries < 400; tries += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

describeWithDb('two chargeback reversals whose buyers paid each other', () => {
  it('wait for each other and both complete', async () => {
    const x = await newUser();
    const y = await newUser();
    const px = await chargedBackAcross(x);
    const py = await chargedBackAcross(y);
    /* X's earnings paid by Y's Pack; Y's paid by X's. Each chargeback took from its buyer's and voided the other's. */
    const ex = await earnedFrom(x, py.id);
    const ey = await earnedFrom(y, px.id);
    await ledgerOf(px, ex, y, ey);
    await ledgerOf(py, ey, x, ex);
    const reverse = (purchase: typeof px) => billing.applyPaddleEvent(adjustment(purchase.paddleTransactionId!, 'chargeback_reverse'), PRICES, during).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    let one!: ReturnType<typeof reverse>;
    let two!: ReturnType<typeof reverse>;
    /* The stand-in holds the ledger: each reversal stops at its first ledger line with what it locked so far, then both go on. */
    await db().transaction(async (tx) => {
      const holder = Number(((await tx.execute(sql`select pg_backend_pid()::int as pid`)).rows[0] as { pid: number }).pid);
      await tx.execute(sql`lock table ${schema.creditEntry} in share mode`);
      one = reverse(px);
      let first = 0;
      await until(async () => Boolean((first = (await blockedBy(holder))[0] ?? 0)), 'the first reversal to wait');
      two = reverse(py);
      await until(async () => new Set([...(await blockedBy(holder)), ...(await blockedBy(first))]).size > 1, 'the second reversal to wait');
    });
    expect(await one).toEqual({ ok: true, value: 'chargeback_reversed' });
    expect(await two).toEqual({ ok: true, value: 'chargeback_reversed' });
    /* Each grant got back what its buyer's chargeback took and what the other's void took. */
    const grants = await db().select().from(schema.creditGrant).where(sql`${schema.creditGrant.id} in (${ex}, ${ey})`);
    expect(grants.map((grant) => grant.remaining)).toEqual([2_000, 2_000]);
    expect((await debts(x)).map((row) => row.remaining)).toEqual([0]);
    expect((await debts(y)).map((row) => row.remaining)).toEqual([0]);
  });
});

/* ------------------------------------------------- console credit adjust */

describeWithDb('a console credit adjustment applies once per key (M15)', () => {
  it('a double submit grants once and answers the first result', async () => {
    const reviewer = await newAdministrator();
    const userId = await newUser();
    const before = await balanceOf(db(), userId);
    const requestId = randomUUID();
    const input = { bucket: 'pack', direction: 'grant', amount: 5_000, reason: 'support credit', requestId };
    const [one, two] = await Promise.all([adminUsers.adjustCredits(reviewer, userId, input), adminUsers.adjustCredits(reviewer, userId, input)]);
    expect([one.replayed, two.replayed].sort()).toEqual([false, true]);
    expect(one.delta).toBe(5_000);
    expect(two.delta).toBe(5_000);
    expect(await balanceOf(db(), userId)).toBe(before + 5_000);
    const entries = await db().select().from(schema.creditEntry).where(and(eq(schema.creditEntry.userId, userId), eq(schema.creditEntry.reason, 'admin_adjust')));
    expect(entries).toHaveLength(1);
    /* The same key for another adjustment is refused; a key is required. */
    await expect(adminUsers.adjustCredits(reviewer, userId, { ...input, amount: 6_000 })).rejects.toMatchObject({ code: 'stale' });
    await expect(adminUsers.adjustCredits(reviewer, userId, { ...input, requestId: undefined })).rejects.toMatchObject({ code: 'request_id' });
  });
});
