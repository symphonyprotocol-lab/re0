/**
 * Acceptance (8.4 step 3), against the database with Paddle's notifications
 * replayed as signed bodies: a Plan payment credits 50,000 credits for its
 * period; a Pack needs an active Plan and 3 Packs credit 300,000 that never
 * expire; credits are spent Plan → welcome → Pack (never earned) and every ledger
 * row names its grants; turning renewal off keeps the period, which then
 * expires while Packs stay; a refund takes credits back without a negative
 * balance, recording a debt the next credits pay off; webhooks are applied
 * once; the ledger pages and filters on the server.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { WELCOME_CREDITS } from '@/lib/constants';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const { balanceOf, placeHold, releaseHold, settleHold, addGrant, reserveKnowledgeUsage } = await import('@/lib/services/credits');
const { chargedFromNote } = await import('@/lib/domain/credits');
const billing = await import('@/lib/services/billing');
const { signPaddleBody } = await import('@/lib/infra/paddle');
const { db, schema } = await import('@/lib/infra/db');

const PRICES = { planPriceId: 'pri_test_plan', packPriceId: 'pri_test_pack' };
const CONFIG = {
  apiKey: 'test',
  webhookSecret: 'pdl_ntfset_test_secret',
  clientToken: 'test_client',
  environment: 'sandbox' as const,
  ...PRICES,
  checkoutUrl: 'http://localhost/checkout',
};

const DAY = 24 * 60 * 60 * 1000;
const start = new Date('2026-11-01T00:00:00Z');
const end = new Date('2026-12-01T00:00:00Z');
const during = new Date('2026-11-10T00:00:00Z');
/*
 * When the checkouts `ours()` leaves behind were made: before every other
 * date here. Tests fix their own "now", so a row made at the real time would
 * count as still open once the real date reached theirs, and `startCheckout`
 * would cancel it in Paddle.
 */
const CHECKOUT_MADE = new Date('2026-09-30T00:00:00Z');

async function newUser(): Promise<string> {
  const subject = uniqueName('buyer');
  const session = await createSession(
    { provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'Buyer', avatarUrl: null },
    'zh',
    '/dashboard',
    new Date('2026-10-01T00:00:00Z'),
  );
  return session.userId;
}

const id = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 26)}`;

function transactionEvent(
  userId: string | null,
  options: { kind: 'plan' | 'pack'; quantity?: number; transactionId?: string; subscriptionId?: string | null; period?: [Date, Date]; total?: string; type?: string; renewal?: boolean },
) {
  const period = options.period;
  return {
    event_id: id('evt'),
    event_type: options.type ?? 'transaction.completed',
    occurred_at: new Date().toISOString(),
    data: {
      id: options.transactionId ?? id('txn'),
      status: 'completed',
      customer_id: 'ctm_test',
      subscription_id: options.subscriptionId ?? null,
      origin: options.renewal ? 'subscription_recurring' : 'web',
      currency_code: 'USD',
      custom_data: userId ? { re0_user_id: userId, re0_kind: options.kind } : null,
      billing_period: period ? { starts_at: period[0].toISOString(), ends_at: period[1].toISOString() } : null,
      items: [{ quantity: options.quantity ?? 1, price: { id: options.kind === 'plan' ? PRICES.planPriceId : PRICES.packPriceId } }],
      details: { totals: { grand_total: options.total ?? String(1000 * (options.quantity ?? 1)) } },
    },
  };
}

function subscriptionEvent(
  userId: string,
  options: { subscriptionId: string; status?: string; period?: [Date, Date]; cancel?: boolean; updatedAt?: Date; type?: string },
) {
  const period = options.period ?? [start, end];
  return {
    event_id: id('evt'),
    event_type: options.type ?? 'subscription.updated',
    occurred_at: new Date().toISOString(),
    data: {
      id: options.subscriptionId,
      status: options.status ?? 'active',
      customer_id: 'ctm_test',
      custom_data: { re0_user_id: userId, re0_kind: 'plan' },
      current_billing_period: { starts_at: period[0].toISOString(), ends_at: period[1].toISOString() },
      scheduled_change: options.cancel ? { action: 'cancel', effective_at: period[1].toISOString() } : null,
      items: [{ price: { id: PRICES.planPriceId } }],
      updated_at: (options.updatedAt ?? start).toISOString(),
    },
  };
}

function adjustmentEvent(transactionId: string, options: { action?: string; total: string; status?: string; adjustmentId?: string }) {
  return {
    event_id: id('evt'),
    event_type: 'adjustment.updated',
    occurred_at: new Date().toISOString(),
    data: {
      id: options.adjustmentId ?? id('adj'),
      transaction_id: transactionId,
      action: options.action ?? 'refund',
      status: options.status ?? 'approved',
      totals: { total: options.total },
    },
  };
}

/**
 * What `startCheckout` leaves behind for these events: the checkout row of a
 * web payment, and the checkout a new subscription started from. A payment
 * or subscription without one is not ours (review M5); tests of that build
 * their events without this.
 */
async function ours(event: { event_type: string; data: unknown }) {
  const data = event.data as {
    id: string;
    origin?: string;
    custom_data?: Record<string, unknown> | null;
    items?: { quantity?: number; price: { id: string } | null }[];
    transaction_id?: string | null;
  };
  const userId = typeof data.custom_data?.re0_user_id === 'string' ? data.custom_data.re0_user_id : null;
  if (!userId) return;
  const kind = data.custom_data?.re0_kind === 'pack' ? 'pack' : 'plan';
  const credits = kind === 'plan' ? 50_000 : 100_000;
  if (event.event_type.startsWith('transaction.') && data.origin === 'web') {
    await db()
      .insert(schema.paddleCheckout)
      .values({ paddleTransactionId: data.id, userId, kind, quantity: data.items?.[0]?.quantity ?? 1, unitCredits: credits, createdAt: CHECKOUT_MADE })
      .onConflictDoNothing();
  }
  if (event.event_type.startsWith('subscription.') && !data.transaction_id) {
    const [held] = await db().select({ id: schema.subscription.id }).from(schema.subscription).where(eq(schema.subscription.paddleSubscriptionId, data.id)).limit(1);
    if (held) return;
    data.transaction_id = id('txn');
    await db().insert(schema.paddleCheckout).values({ paddleTransactionId: data.transaction_id, userId, kind: 'plan', quantity: 1, unitCredits: 50_000, createdAt: CHECKOUT_MADE });
  }
}

async function applyPaddleEvent(event: Parameters<typeof billing.applyPaddleEvent>[0], prices: Parameters<typeof billing.applyPaddleEvent>[1], now?: Date) {
  await ours(event);
  return billing.applyPaddleEvent(event, prices, now);
}

/** Through the webhook entry point, signed like Paddle signs it. */
async function deliver(event: { event_type: string; data: unknown }, now = during) {
  await ours(event);
  const raw = JSON.stringify(event);
  return billing.receivePaddleWebhook(raw, signPaddleBody(raw, CONFIG.webhookSecret), CONFIG, now);
}

/** A Plan for the November period: subscription row and its paid first transaction. */
async function subscribe(userId: string, now = during) {
  const subscriptionId = id('sub');
  const transactionId = id('txn');
  await applyPaddleEvent(subscriptionEvent(userId, { subscriptionId, type: 'subscription.created' }), PRICES, now);
  await applyPaddleEvent(transactionEvent(userId, { kind: 'plan', transactionId, subscriptionId, period: [start, end] }), PRICES, now);
  return { subscriptionId, transactionId };
}

async function grantsOf(userId: string) {
  return db().select().from(schema.creditGrant).where(eq(schema.creditGrant.userId, userId)).orderBy(schema.creditGrant.createdAt);
}

async function entriesOf(userId: string) {
  return db().select().from(schema.creditEntry).where(eq(schema.creditEntry.userId, userId)).orderBy(schema.creditEntry.createdAt);
}

/** Every ledger row's allocations name grants of this user and add up to the row's movement. */
async function expectLedgerTraceable(userId: string) {
  const grants = new Map((await grantsOf(userId)).map((grant) => [grant.id, grant]));
  for (const entry of await entriesOf(userId)) {
    const moved = entry.allocations.reduce((sum, allocation) => sum + allocation.amount, 0);
    expect(moved, `${entry.reason} ${entry.delta}`).toBe(Math.abs(entry.delta));
    for (const allocation of entry.allocations) {
      expect(grants.get(allocation.grantId)?.source).toBe(allocation.source);
    }
  }
  /* Grants only ever hold what their entries put there. */
  const net = new Map<string, number>();
  for (const entry of await entriesOf(userId)) {
    for (const allocation of entry.allocations) {
      net.set(allocation.grantId, (net.get(allocation.grantId) ?? 0) + Math.sign(entry.delta) * allocation.amount);
    }
  }
  for (const [grantId, grant] of grants) expect(net.get(grantId) ?? 0, grant.source).toBe(grant.remaining);
}

describeWithDb('Plan and Pack purchases', () => {
  it('credits a Plan payment with 50,000 credits for its period, once', async () => {
    const userId = await newUser();
    const { transactionId } = await subscribe(userId);
    expect(await balanceOf(db(), userId, during)).toBe(WELCOME_CREDITS + 50_000);
    const [plan] = (await grantsOf(userId)).filter((grant) => grant.source === 'plan');
    expect(plan).toMatchObject({ amount: 50_000, remaining: 50_000 });
    expect(plan!.expiresAt?.toISOString()).toBe(end.toISOString());
    expect(plan!.periodStart?.toISOString()).toBe(start.toISOString());

    /* The same payment told twice (`transaction.paid`, then `.completed`) and an event re-sent. */
    const again = transactionEvent(userId, { kind: 'plan', transactionId, period: [start, end], type: 'transaction.paid' });
    expect(await applyPaddleEvent(again, PRICES, during)).toBe('already_credited');
    expect(await applyPaddleEvent(again, PRICES, during)).toBe('duplicate');
    expect(await balanceOf(db(), userId, during)).toBe(WELCOME_CREDITS + 50_000);

    const summary = await billing.billingSummary(userId, during);
    expect(summary.plan).toMatchObject({ active: true, allowance: 50_000, used: 0, remaining: 50_000 });
    expect(await billing.checkoutState(userId, transactionId)).toEqual({ credited: true, kind: 'plan', credits: 50_000 });
    await expectLedgerTraceable(userId);
  });

  it('refuses a Pack without an active Plan, and bad quantities', async () => {
    const userId = await newUser();
    const create = async () => ({ id: id('txn') });
    expect(await billing.startCheckout(userId, { kind: 'pack', quantity: 1, consent: true }, { config: CONFIG, create })).toEqual({ ok: false, error: 'plan_required' });
    expect(await billing.startCheckout(userId, { kind: 'pack', quantity: 0, consent: true }, { config: CONFIG, create })).toEqual({ ok: false, error: 'invalid_quantity' });
    expect(await billing.startCheckout(userId, { kind: 'pack', quantity: 11, consent: true }, { config: CONFIG, create })).toEqual({ ok: false, error: 'invalid_quantity' });
    expect(await billing.startCheckout(userId, { kind: 'plan', consent: false }, { config: CONFIG, create })).toEqual({ ok: false, error: 'consent_required' });
    const plan = await billing.startCheckout(userId, { kind: 'plan', consent: true }, { config: CONFIG, create });
    expect(plan.ok).toBe(true);
  });

  it('sells Packs to a Plan holder: 3 Packs credit 300,000 that never expire', async () => {
    const userId = await newUser();
    await subscribe(userId);
    let created: unknown;
    const create = async (_config: unknown, order: unknown, buyer: unknown) => {
      created = { order, buyer };
      return { id: id('txn') };
    };
    const checkout = await billing.startCheckout(userId, { kind: 'pack', quantity: 3, consent: true }, { config: CONFIG, create, now: during });
    expect(checkout.ok).toBe(true);
    expect(created).toEqual({ order: { kind: 'pack', quantity: 3 }, buyer: userId });
    expect(await billing.startCheckout(userId, { kind: 'plan', consent: true }, { config: CONFIG, create, now: during })).toEqual({ ok: false, error: 'already_subscribed' });

    await deliver(transactionEvent(userId, { kind: 'pack', quantity: 3, transactionId: checkout.ok ? checkout.transactionId : undefined }));
    const pack = (await grantsOf(userId)).find((grant) => grant.source === 'pack');
    expect(pack).toMatchObject({ amount: 300_000, remaining: 300_000, expiresAt: null });
    const [purchase] = await db().select().from(schema.purchase).where(and(eq(schema.purchase.userId, userId), eq(schema.purchase.kind, 'pack')));
    expect(purchase).toMatchObject({ quantity: 3, credits: 300_000, amountMinor: 3000, status: 'paid' });
    /* Long after every Plan period: the Pack is still there. */
    expect(await balanceOf(db(), userId, new Date('2028-01-01T00:00:00Z'))).toBe(WELCOME_CREDITS + 300_000);
  });

  it('spends Plan, then welcome, then Pack, never earned; refunds walk back', async () => {
    const userId = await newUser();
    await subscribe(userId);
    await applyPaddleEvent(transactionEvent(userId, { kind: 'pack', quantity: 1 }), PRICES, during);
    await db().transaction((tx) => addGrant(tx, { userId, source: 'earned', amount: 5_000, reason: 'admin_adjust', refId: randomUUID() }, during));
    /* Earned credits are not spendable (docs/design/earned-credits.md): one credit more than the rest is refused. */
    await expect(
      db().transaction((tx) => placeHold(tx, { userId, kind: 'knowledge', amount: 50_000 + WELCOME_CREDITS + 100_000 + 1, refId: randomUUID() }, during)),
    ).rejects.toThrow('available');
    const holdId = await db().transaction((tx) =>
      placeHold(tx, { userId, kind: 'knowledge', amount: 50_000 + WELCOME_CREDITS + 100_000, refId: randomUUID() }, during),
    );
    const [hold] = await db().select().from(schema.creditHold).where(eq(schema.creditHold.id, holdId));
    expect(hold!.allocations.map((allocation) => [allocation.source, allocation.amount])).toEqual([
      ['plan', 50_000],
      ['welcome', WELCOME_CREDITS],
      ['pack', 100_000],
    ]);
    expect(await balanceOf(db(), userId, during)).toBe(0);
    await db().transaction((tx) => releaseHold(tx, holdId, {}, during));
    const byKind = Object.fromEntries((await grantsOf(userId)).map((grant) => [grant.source, grant.remaining]));
    expect(byKind).toEqual({ welcome: WELCOME_CREDITS, plan: 50_000, pack: 100_000, earned: 5_000 });
    await expectLedgerTraceable(userId);
  });
});

describeWithDb('one Plan at a time', () => {
  it('reopens an open Plan checkout instead of creating a second one', async () => {
    const userId = await newUser();
    let created = 0;
    const create = async () => {
      created += 1;
      return { id: id('txn') };
    };
    const [first, second] = await Promise.all([
      billing.startCheckout(userId, { kind: 'plan', consent: true }, { config: CONFIG, create, now: during }),
      billing.startCheckout(userId, { kind: 'plan', consent: true }, { config: CONFIG, create, now: during }),
    ]);
    expect(created).toBe(1);
    expect(first.ok && second.ok && first.transactionId === second.transactionId).toBe(true);
    /* An hour later it is a new checkout. */
    const later = await billing.startCheckout(userId, { kind: 'plan', consent: true }, { config: CONFIG, create, now: new Date(during.getTime() + 61 * 60 * 1000) });
    expect(created).toBe(2);
    expect(later.ok && first.ok && later.transactionId !== first.transactionId).toBe(true);
  });

  it('refuses a new Plan while a failed renewal is still being retried', async () => {
    const userId = await newUser();
    const { subscriptionId } = await subscribe(userId);
    const after = new Date(end.getTime() + 60 * 60 * 1000);
    await applyPaddleEvent(
      subscriptionEvent(userId, { subscriptionId, status: 'past_due', period: [end, new Date('2027-01-01T00:00:00Z')], updatedAt: after }),
      PRICES,
      after,
    );
    expect(await billing.hasActivePlan(db(), userId, after)).toBe(false);
    const create = async () => ({ id: id('txn') });
    expect(await billing.startCheckout(userId, { kind: 'plan', consent: true }, { config: CONFIG, create, now: after })).toEqual({ ok: false, error: 'renewal_pending' });
    expect(await billing.startCheckout(userId, { kind: 'pack', quantity: 1, consent: true }, { config: CONFIG, create, now: after })).toEqual({ ok: false, error: 'plan_required' });
    /* Paddle gives up and cancels: a new Plan may start. */
    await applyPaddleEvent(subscriptionEvent(userId, { subscriptionId, status: 'canceled', updatedAt: new Date(after.getTime() + 1000), type: 'subscription.canceled' }), PRICES, after);
    expect((await billing.startCheckout(userId, { kind: 'plan', consent: true }, { config: CONFIG, create, now: after })).ok).toBe(true);
  });
});

describeWithDb('payments as Paddle took them', () => {
  it('credits a Pack quantity beyond the checkout’s ten, and a missing total records the list price', async () => {
    const userId = await newUser();
    await subscribe(userId);
    const big = id('txn');
    await applyPaddleEvent(transactionEvent(userId, { kind: 'pack', quantity: 12, transactionId: big }), PRICES, during);
    const odd = transactionEvent(userId, { kind: 'pack', quantity: 2 });
    (odd.data as { details: unknown }).details = null;
    await applyPaddleEvent(odd, PRICES, during);
    const purchases = await db().select().from(schema.purchase).where(and(eq(schema.purchase.userId, userId), eq(schema.purchase.kind, 'pack')));
    expect(purchases.map((row) => [row.quantity, row.credits, row.amountMinor]).sort()).toEqual([
      [12, 1_200_000, 12_000],
      [2, 200_000, 2_000],
    ]);
    /* A partial refund of the one without a total stays partial. */
    await deliver(adjustmentEvent(odd.data.id, { total: '1000' }));
    const [refunded] = await db().select().from(schema.purchase).where(eq(schema.purchase.paddleTransactionId, odd.data.id));
    expect(refunded!.reversedCredits).toBe(100_000);
  });
});

describeWithDb('the Plan period', () => {
  it('turning renewal off keeps the period; at its end Plan credits expire and Packs stay', async () => {
    const userId = await newUser();
    const { subscriptionId } = await subscribe(userId);
    await applyPaddleEvent(transactionEvent(userId, { kind: 'pack', quantity: 2 }), PRICES, during);

    const cancelled = { ...subscriptionEvent(userId, { subscriptionId, cancel: true }).data };
    const result = await billing.setRenewal(userId, 'cancel', { config: CONFIG, cancel: async () => cancelled, now: during });
    expect(result).toEqual({ ok: true, cancelAtPeriodEnd: true, periodEnd: end.toISOString() });
    expect(await billing.hasActivePlan(db(), userId, during)).toBe(true);
    expect((await billing.billingSummary(userId, during)).plan).toMatchObject({ active: true, cancelAtPeriodEnd: true });

    /* Back on, then off again: the toggle follows Paddle's answer. */
    const resumed = { ...subscriptionEvent(userId, { subscriptionId }).data };
    expect(await billing.setRenewal(userId, 'resume', { config: CONFIG, resume: async () => resumed, now: during })).toMatchObject({ cancelAtPeriodEnd: false });
    const cancelledAgain = { ...subscriptionEvent(userId, { subscriptionId, cancel: true }).data };
    await billing.setRenewal(userId, 'cancel', { config: CONFIG, cancel: async () => cancelledAgain, now: during });

    const after = new Date(end.getTime() + 2 * 60 * 60 * 1000);
    expect(await balanceOf(db(), userId, after)).toBe(WELCOME_CREDITS + 200_000);
    const swept = await billing.expireDuePlans(after);
    expect(swept.grants).toBeGreaterThanOrEqual(1);
    expect(swept.subscriptions).toBeGreaterThanOrEqual(1);
    const byKind = Object.fromEntries((await grantsOf(userId)).map((grant) => [grant.source, grant.remaining]));
    expect(byKind).toEqual({ welcome: WELCOME_CREDITS, plan: 0, pack: 200_000 });
    const expiry = (await entriesOf(userId)).filter((entry) => entry.reason === 'expire');
    expect(expiry.map((entry) => entry.delta)).toEqual([-50_000]);
    expect(await billing.hasActivePlan(db(), userId, after)).toBe(false);
    const create = async () => ({ id: id('txn') });
    expect(await billing.startCheckout(userId, { kind: 'pack', quantity: 1, consent: true }, { config: CONFIG, create, now: after })).toEqual({ ok: false, error: 'plan_required' });

    /* The cron again, and Paddle's own `canceled` notice later: nothing more to do. */
    await billing.expireDuePlans(after);
    await applyPaddleEvent(subscriptionEvent(userId, { subscriptionId, status: 'canceled', type: 'subscription.canceled' }), PRICES, after);
    expect((await entriesOf(userId)).filter((entry) => entry.reason === 'expire')).toHaveLength(1);
    await expectLedgerTraceable(userId);
  });

  it('a renewal starts the next period and writes off what was left of the last', async () => {
    const userId = await newUser();
    const { subscriptionId } = await subscribe(userId);
    await db().transaction((tx) => placeHold(tx, { userId, kind: 'knowledge', amount: 30_000, refId: randomUUID() }, during));
    const next: [Date, Date] = [end, new Date('2027-01-01T00:00:00Z')];
    const renewedAt = new Date(end.getTime() + 5 * 60 * 1000);
    await applyPaddleEvent(subscriptionEvent(userId, { subscriptionId, period: next }), PRICES, renewedAt);
    expect(await applyPaddleEvent(transactionEvent(userId, { kind: 'plan', subscriptionId, period: next, renewal: true }), PRICES, renewedAt)).toBe('credited');
    const plans = (await grantsOf(userId)).filter((grant) => grant.source === 'plan');
    expect(plans.map((grant) => grant.remaining)).toEqual([0, 50_000]);
    const expiry = (await entriesOf(userId)).filter((entry) => entry.reason === 'expire');
    expect(expiry.map((entry) => entry.delta)).toEqual([-20_000]);
    const summary = await billing.billingSummary(userId, renewedAt);
    expect(summary.plan).toMatchObject({ used: 0, remaining: 50_000 });
    expect(summary.plan.periodEnd).toBe(next[1].toISOString());
  });

  it('ignores an older subscription event than the state it holds', async () => {
    const userId = await newUser();
    const { subscriptionId } = await subscribe(userId);
    await applyPaddleEvent(subscriptionEvent(userId, { subscriptionId, cancel: true, updatedAt: new Date('2026-11-05T00:00:00Z') }), PRICES, during);
    expect(
      await applyPaddleEvent(subscriptionEvent(userId, { subscriptionId, updatedAt: new Date('2026-11-04T00:00:00Z') }), PRICES, during),
    ).toBe('stale');
    expect((await billing.subscriptionOf(db(), userId))?.cancelAtPeriodEnd).toBe(true);
  });

  it('a payment that beats its subscription event still unlocks Packs', async () => {
    const userId = await newUser();
    const subscriptionId = id('sub');
    await applyPaddleEvent(transactionEvent(userId, { kind: 'plan', subscriptionId, period: [start, end] }), PRICES, during);
    expect(await billing.hasActivePlan(db(), userId, during)).toBe(true);
    await applyPaddleEvent(subscriptionEvent(userId, { subscriptionId, type: 'subscription.created' }), PRICES, during);
    expect(await db().select().from(schema.subscription).where(eq(schema.subscription.userId, userId))).toHaveLength(1);
  });
});

describeWithDb('refunds and chargebacks', () => {
  it('takes a refund back without a negative balance; the shortfall is a debt the next credits pay', async () => {
    const userId = await newUser();
    await subscribe(userId);
    const packTxn = id('txn');
    await applyPaddleEvent(transactionEvent(userId, { kind: 'pack', quantity: 1, transactionId: packTxn }), PRICES, during);
    /* Spend Plan, welcome and 40,000 of the Pack. */
    await db().transaction((tx) => placeHold(tx, { userId, kind: 'knowledge', amount: 50_000 + WELCOME_CREDITS + 40_000, refId: randomUUID() }, during));
    expect(await balanceOf(db(), userId, during)).toBe(60_000);

    const adjustmentId = id('adj');
    expect(await deliver(adjustmentEvent(packTxn, { total: '1000', adjustmentId }))).toBe('refunded');
    expect(await balanceOf(db(), userId, during)).toBe(0);
    const [debt] = await db().select().from(schema.creditDebt).where(eq(schema.creditDebt.userId, userId));
    expect(debt).toMatchObject({ amount: 40_000, remaining: 40_000 });
    const [refund] = (await entriesOf(userId)).filter((entry) => entry.reason === 'refund');
    expect(refund!.delta).toBe(-60_000);
    const [purchase] = await db().select().from(schema.purchase).where(eq(schema.purchase.paddleTransactionId, packTxn));
    expect(purchase).toMatchObject({ status: 'refunded', reversedCredits: 100_000 });

    /* The same adjustment again (created, then updated): nothing more. */
    expect(await deliver(adjustmentEvent(packTxn, { total: '1000', adjustmentId }))).toBe('already_reversed');
    expect((await billing.billingSummary(userId, during)).debt).toBe(40_000);

    /* Next month's Plan pays the debt first. */
    const next: [Date, Date] = [end, new Date('2027-01-01T00:00:00Z')];
    const subscription = await billing.subscriptionOf(db(), userId);
    await applyPaddleEvent(transactionEvent(userId, { kind: 'plan', subscriptionId: subscription!.paddleSubscriptionId, period: next, renewal: true }), PRICES, end);
    expect(await balanceOf(db(), userId, end)).toBe(10_000);
    const [cleared] = await db().select().from(schema.creditDebt).where(eq(schema.creditDebt.userId, userId));
    expect(cleared!.remaining).toBe(0);
    expect(cleared!.clearedAt).not.toBeNull();
    expect((await entriesOf(userId)).filter((entry) => entry.reason === 'debt_offset').map((entry) => entry.delta)).toEqual([-40_000]);
    await expectLedgerTraceable(userId);
  });

  it('takes back a partial refund pro rata, and marks a chargeback', async () => {
    const userId = await newUser();
    await subscribe(userId);
    const packTxn = id('txn');
    await applyPaddleEvent(transactionEvent(userId, { kind: 'pack', quantity: 4, transactionId: packTxn }), PRICES, during);
    await deliver(adjustmentEvent(packTxn, { total: '1000' }));
    expect((await grantsOf(userId)).find((grant) => grant.source === 'pack')!.remaining).toBe(300_000);
    expect(await deliver(adjustmentEvent(packTxn, { total: '500', status: 'pending_approval' }))).toBe('ignored');
    expect(await deliver(adjustmentEvent(packTxn, { action: 'chargeback', total: '3000' }))).toBe('charged_back');
    const [purchase] = await db().select().from(schema.purchase).where(eq(schema.purchase.paddleTransactionId, packTxn));
    expect(purchase).toMatchObject({ status: 'chargeback', reversedCredits: 400_000 });
    expect((await grantsOf(userId)).find((grant) => grant.source === 'pack')!.remaining).toBe(0);
    await expectLedgerTraceable(userId);
  });
});

describeWithDb('the webhook door', () => {
  it('refuses a body whose signature does not verify', async () => {
    const userId = await newUser();
    const raw = JSON.stringify(transactionEvent(userId, { kind: 'pack', quantity: 1 }));
    await expect(billing.receivePaddleWebhook(raw, signPaddleBody(raw, 'another-secret'), CONFIG)).rejects.toBeInstanceOf(billing.WebhookRejected);
    await expect(billing.receivePaddleWebhook(raw, null, CONFIG)).rejects.toBeInstanceOf(billing.WebhookRejected);
    const stale = signPaddleBody(raw, CONFIG.webhookSecret, Date.now() - 10 * 60 * 1000);
    await expect(billing.receivePaddleWebhook(raw, stale, CONFIG)).rejects.toBeInstanceOf(billing.WebhookRejected);
    expect(await balanceOf(db(), userId)).toBe(WELCOME_CREDITS);
  });

  it('asks for a retry when a renewal’s subscription is not here yet, and leaves no trace', async () => {
    const event = transactionEvent(null, { kind: 'plan', subscriptionId: id('sub'), period: [start, end], renewal: true });
    await expect(applyPaddleEvent(event, PRICES, during)).rejects.toBeInstanceOf(billing.RetryLater);
    expect(await db().select().from(schema.billingEvent).where(eq(schema.billingEvent.id, event.event_id))).toHaveLength(0);
  });

  it('records, without crediting, a payment that names no buyer and no checkout of ours', async () => {
    const event = transactionEvent(null, { kind: 'pack', quantity: 1 });
    expect(await applyPaddleEvent(event, PRICES, during)).toBe('unmatched');
    expect(await db().select().from(schema.purchase).where(eq(schema.purchase.paddleTransactionId, event.data.id))).toHaveLength(0);
  });

  it('ignores what is not ours', async () => {
    const userId = await newUser();
    const foreign = transactionEvent(userId, { kind: 'pack' });
    foreign.data.items = [{ quantity: 1, price: { id: 'pri_someone_else' } }];
    expect(await applyPaddleEvent(foreign, PRICES, during)).toBe('ignored');
    expect(await applyPaddleEvent({ event_id: id('evt'), event_type: 'customer.updated', data: {} }, PRICES, during)).toBe('ignored');
  });
});

describeWithDb('the ledger list', () => {
  it('pages on the server and filters by activity', async () => {
    const userId = await newUser();
    for (let i = 0; i < 23; i += 1) {
      const holdId = await db().transaction((tx) => placeHold(tx, { userId, kind: 'knowledge', amount: 1, refId: randomUUID() }, new Date(during.getTime() + i * DAY / 24)));
      await db().transaction((tx) => releaseHold(tx, holdId, {}, new Date(during.getTime() + i * DAY / 24 + 1000)));
    }
    const all = await billing.listEntries(userId, { activity: 'all', page: 1, size: 20 });
    expect(all.total).toBe(47);
    expect(all.items).toHaveLength(20);
    const spend = await billing.listEntries(userId, { activity: 'spend', page: 3, size: 20 });
    expect(spend.total).toBe(46);
    expect(spend.items).toHaveLength(6);
    expect(spend.items.every((item) => item.reason.startsWith('knowledge_'))).toBe(true);
    /* An out-of-range page comes back as the last one. */
    expect((await billing.listEntries(userId, { activity: 'spend', page: 99, size: 20 })).page).toBe(3);
    expect((await billing.listEntries(userId, { activity: 'income', page: 1, size: 20 })).total).toBe(0);
    expect(all.items[0]!.sources).toEqual([{ source: 'welcome', amount: 1 }]);
  });

  it('shows what a settlement charged even when the caller labels it', async () => {
    const userId = await newUser();
    const holdId = await db().transaction((tx) => placeHold(tx, { userId, kind: 'knowledge', amount: 20, refId: randomUUID() }, during));
    await db().transaction((tx) => settleHold(tx, holdId, 7, { note: 'Handbook.pdf' }, during));
    /* Hold and settlement share a timestamp here, so pick the row by reason, not position. */
    const settle = (await billing.listEntries(userId, { activity: 'spend', page: 1, size: 20 })).items.find((item) => item.reason === 'knowledge_settle');
    expect(chargedFromNote(settle?.note)).toBe(7);
  });

  /* The ledger as the list returns it: [reason, delta, settled, when]. */
  const shape = (rows: Awaited<ReturnType<typeof billing.listEntries>>['items']) => rows.map((row) => [row.reason, row.delta, row.settled, row.createdAt]);
  const at = (minutes: number) => new Date(during.getTime() + minutes * 60_000);
  const iso = (minutes: number) => at(minutes).toISOString();

  it('lists one row per change to the balance: a settlement that gave nothing back is its hold’s row, at its settlement', async () => {
    const userId = await newUser();
    const [ree] = await db().insert(schema.ree).values({ ownerId: userId, name: 'Hakone Travel Guide Assistant', slug: uniqueName('hakone') }).returning();
    const question = (refId: string, minutes: number) => db().transaction((tx) => placeHold(tx, { userId, kind: 'post', ledger: 'post_answer', amount: 20, refId, reeId: ree!.id, note: 'post answer' }, at(minutes)));
    /* Answered: charged all 20, nothing back. */
    const full = await question(randomUUID(), 0);
    await db().transaction((tx) => settleHold(tx, full, 20, { note: 'post answer' }, at(1)));
    /* Charged 15 of 20: 5 came back, a row of its own. */
    const partial = await question(randomUUID(), 2);
    await db().transaction((tx) => settleHold(tx, partial, 15, { note: 'post answer' }, at(3)));
    /* The same thing asked twice: the first went unanswered and was returned, the second was charged in full. */
    const twice = randomUUID();
    const first = await question(twice, 4);
    await db().transaction((tx) => releaseHold(tx, first, {}, at(5)));
    const again = await question(twice, 6);
    await db().transaction((tx) => settleHold(tx, again, 20, { note: 'post answer' }, at(7)));
    /* A knowledge hold topped up before it was charged in full: two rows, one charge. */
    const knowledge = await db().transaction((tx) => placeHold(tx, { userId, kind: 'knowledge', amount: 10, refId: randomUUID(), note: 'Handbook.pdf' }, at(8)));
    await db().transaction((tx) => reserveKnowledgeUsage(tx, knowledge, 15, { reeId: null, note: 'Handbook.pdf' }, at(9)));
    await db().transaction((tx) => settleHold(tx, knowledge, 15, { note: 'Handbook.pdf' }, at(10)));
    /* Still open: a reservation at its own time. */
    await question(randomUUID(), 11);

    const all = await billing.listEntries(userId, { activity: 'all', page: 1, size: 50 });
    const answered = { reason: 'query_base', charged: 20 };
    const processed = { reason: 'knowledge_settle', charged: null };
    expect(shape(all.items)).toEqual([
      ['query_hold', -20, null, iso(11)],
      ['knowledge_hold', -5, processed, iso(10)],
      ['knowledge_hold', -10, processed, iso(10)],
      ['query_hold', -20, answered, iso(7)],
      ['query_refund', 20, null, iso(5)],
      ['query_hold', -20, null, iso(4)],
      ['query_base', 5, null, iso(3)],
      ['query_hold', -20, null, iso(2)],
      ['query_hold', -20, answered, iso(1)],
      ['welcome', WELCOME_CREDITS, null, '2026-10-01T00:00:00.000Z'],
    ]);
    expect(all.items.find((row) => row.reason === 'query_base')!.sources).toEqual([{ source: 'welcome', amount: 5 }]);
    expect(all.total).toBe(10);
    /* The writes keep every settlement (answers are counted by them); the list shows none that moved nothing. */
    expect(await db().select().from(schema.creditEntry).where(and(eq(schema.creditEntry.userId, userId), eq(schema.creditEntry.delta, 0)))).toHaveLength(3);
    expect(all.items.reduce((sum, row) => sum + row.delta, 0)).toBe(await balanceOf(db(), userId, at(12)));

    /* The filters and the figures agree with the rows: spending counts each charge once, at settlement. */
    const spend = await billing.listEntries(userId, { activity: 'spend', page: 1, size: 50 });
    expect(shape(spend.items)).toEqual(shape(all.items.filter((row) => row.reason !== 'welcome')));
    expect(spend.summary.spend).toBe(20 + 15 + 20 + 15);
    expect(all.summary).toEqual(spend.summary);
    expect((await billing.listEntries(userId, { activity: 'income', page: 1, size: 50 })).total).toBe(0);
    /* Search finds a folded row by its hold's note and its Ree. */
    expect(shape((await billing.listEntries(userId, { activity: 'all', page: 1, size: 50, q: 'Handbook' })).items)).toEqual(shape(all.items.filter((row) => row.reason === 'knowledge_hold')));
    expect((await billing.listEntries(userId, { activity: 'all', page: 1, size: 50, q: 'Hakone' })).total).toBe(7);
  });

  it('pairs a resumed run’s hold with its own closing, not the run before it', async () => {
    for (const closedLater of [false, true]) {
      const userId = await newUser();
      const source = randomUUID();
      const hold = (minutes: number) => db().transaction((tx) => placeHold(tx, { userId, kind: 'knowledge', amount: 30, refId: source, note: 'Handbook.pdf' }, at(minutes)));
      /* The stale run's hold; the resumed run holds again, and the stale run's charge lands then or after. */
      const stale = await hold(0);
      const resumed = await hold(10);
      await db().transaction((tx) => settleHold(tx, stale, 30, { note: 'Handbook.pdf' }, at(closedLater ? 12 : 10)));
      const pending = await billing.listEntries(userId, { activity: 'spend', page: 1, size: 50 });
      /* The resumed run's hold is still open: a reservation, whichever came first at one time. */
      expect(shape(pending.items)).toEqual(
        closedLater
          ? [['knowledge_hold', -30, { reason: 'knowledge_settle', charged: 30 }, iso(12)], ['knowledge_hold', -30, null, iso(10)]]
          : [['knowledge_hold', -30, null, iso(10)], ['knowledge_hold', -30, { reason: 'knowledge_settle', charged: 30 }, iso(10)]],
      );
      /* The resumed run then charges in full: its own row becomes its charge. */
      await db().transaction((tx) => settleHold(tx, resumed, 30, { note: 'Handbook.pdf' }, at(20)));
      const done = await billing.listEntries(userId, { activity: 'spend', page: 1, size: 50 });
      expect(done.items.map((row) => [row.settled, row.createdAt])).toEqual([
        [{ reason: 'knowledge_settle', charged: 30 }, iso(20)],
        [{ reason: 'knowledge_settle', charged: 30 }, iso(closedLater ? 12 : 10)],
      ]);
      expect(done.summary.spend).toBe(60);
    }
  });

  it('leaves out holds and returns of nothing, and keeps a row that records a debt', async () => {
    const userId = await newUser();
    /* A run that cost nothing: held 0, then returned 0 or settled at 0. */
    const free = await db().transaction((tx) => placeHold(tx, { userId, kind: 'knowledge', amount: 0, refId: randomUUID(), note: 'Profile' }, at(0)));
    await db().transaction((tx) => releaseHold(tx, free, {}, at(1)));
    const switched = await db().transaction((tx) => placeHold(tx, { userId, kind: 'knowledge', amount: 0, refId: randomUUID(), note: 'Model switch' }, at(2)));
    await db().transaction((tx) => settleHold(tx, switched, 0, { note: 'Model switch' }, at(3)));
    /* What the balance could not cover is owed: a zero row that stays, as written. */
    await db().insert(schema.creditEntry).values([
      { userId, reason: 'knowledge_hold', delta: 0, refId: randomUUID(), note: 'Handbook.pdf: 12 owed', createdAt: at(4) },
      { userId, reason: 'storage_charge', delta: 0, note: 'Knowledge storage: 497 owed', createdAt: at(5) },
    ]);
    const all = await billing.listEntries(userId, { activity: 'all', page: 1, size: 50 });
    expect(shape(all.items)).toEqual([
      ['storage_charge', 0, null, iso(5)],
      ['knowledge_hold', 0, null, iso(4)],
      ['welcome', WELCOME_CREDITS, null, '2026-10-01T00:00:00.000Z'],
    ]);
    expect(all.total).toBe(3);
  });

  it('dates a charge that crosses midnight (UTC+8) on the day it was settled, as the spending figure does', async () => {
    const userId = await newUser();
    const night = (iso: string) => new Date(iso);
    /* 23:58 on 2 November in UTC+8, settled at 00:03 on the 3rd. */
    const crossing = await db().transaction((tx) => placeHold(tx, { userId, kind: 'post', ledger: 'post_answer', amount: 20, refId: randomUUID(), note: 'post answer' }, night('2026-11-02T15:58:00Z')));
    await db().transaction((tx) => settleHold(tx, crossing, 20, { note: 'post answer' }, night('2026-11-02T16:03:00Z')));
    /* Another held at 23:59 and still open stays on the 2nd as a reservation. */
    await db().transaction((tx) => placeHold(tx, { userId, kind: 'post', ledger: 'post_answer', amount: 20, refId: randomUUID(), note: 'post answer' }, night('2026-11-02T15:59:00Z')));
    const day = (date: string) => billing.listEntries(userId, { activity: 'all', page: 1, size: 50, period: 'day', date });
    const second = await day('2026-11-02');
    expect(shape(second.items)).toEqual([['query_hold', -20, null, '2026-11-02T15:59:00.000Z']]);
    expect(second.summary.spend).toBe(0);
    const third = await day('2026-11-03');
    expect(shape(third.items)).toEqual([['query_hold', -20, { reason: 'query_base', charged: 20 }, '2026-11-02T16:03:00.000Z']]);
    expect(third.summary.spend).toBe(20);
    expect((await billing.listEntries(userId, { activity: 'all', page: 1, size: 50, period: 'week', date: '2026-11-03' })).total).toBe(2);
  });

  it('pages folded rows in the order it shows them', async () => {
    const userId = await newUser();
    for (let i = 0; i < 60; i += 1) {
      /* Held in reverse, settled in order: the order shown is by settlement. */
      const hold = await db().transaction((tx) => placeHold(tx, { userId, kind: 'post', ledger: 'post_answer', amount: 1, refId: randomUUID(), note: `question ${i}` }, at(-i)));
      await db().transaction((tx) => settleHold(tx, hold, 1, { note: `question ${i}` }, at(100 + i)));
    }
    const first = await billing.listEntries(userId, { activity: 'spend', page: 1, size: 50 });
    const second = await billing.listEntries(userId, { activity: 'spend', page: 2, size: 50 });
    expect(first.total).toBe(60);
    expect(first.items.map((row) => row.note)).toEqual(Array.from({ length: 50 }, (_, i) => `question ${59 - i}`));
    expect(second.items.map((row) => row.note)).toEqual(Array.from({ length: 10 }, (_, i) => `question ${9 - i}`));
    expect([...first.items, ...second.items].every((row) => row.settled?.charged === 1)).toBe(true);
    expect(first.summary.spend).toBe(60);
  });

  it('counts a query fee when it is settled, and not one that came back', async () => {
    const userId = await newUser();
    const fee = (minutes: number) => db().transaction((tx) => placeHold(tx, { userId, kind: 'post', ledger: 'chat_fee', amount: 7, refId: randomUUID(), note: 'Fee Ree' }, at(minutes)));
    const paid = await fee(0);
    await db().transaction((tx) => settleHold(tx, paid, 7, { ledger: 'chat_fee', note: 'Fee Ree' }, at(1)));
    const returned = await fee(2);
    await db().transaction((tx) => releaseHold(tx, returned, { ledger: 'chat_fee' }, at(3)));
    const all = await billing.listEntries(userId, { activity: 'spend', page: 1, size: 50 });
    expect(shape(all.items)).toEqual([
      ['query_refund', 7, null, iso(3)],
      ['query_fee_paid', -7, null, iso(2)],
      ['query_fee_paid', -7, { reason: 'query_fee_paid', charged: 7 }, iso(1)],
    ]);
    expect(all.summary.spend).toBe(7);
  });

  it('leaves query income out for an official account, server side, so pages stay right', async () => {
    const userId = await newUser();
    for (let i = 0; i < 3; i += 1) {
      const holdId = await db().transaction((tx) => placeHold(tx, { userId, kind: 'knowledge', amount: 1, refId: randomUUID() }, new Date(during.getTime() + i * 1000)));
      await db().transaction((tx) => releaseHold(tx, holdId, {}, new Date(during.getTime() + i * 1000 + 500)));
    }
    await db().insert(schema.creditEntry).values(
      ['query_fee_earned', 'query_fee_earned', 'payout_hold', 'payout_release'].map((reason, i) => ({
        userId,
        delta: reason === 'payout_hold' ? -50 : 50,
        reason: reason as 'query_fee_earned' | 'payout_hold' | 'payout_release',
        createdAt: new Date(during.getTime() + DAY + i * 1000),
      })),
    );
    expect((await billing.listEntries(userId, { activity: 'all', page: 1, size: 20 })).total).toBe(11);
    expect((await billing.listEntries(userId, { activity: 'income', page: 1, size: 20 })).total).toBe(4);
    expect((await billing.billingSummary(userId, during)).official).toBe(false);

    await db().update(schema.user).set({ role: 'official' }).where(eq(schema.user.id, userId));
    expect((await billing.billingSummary(userId, during)).official).toBe(true);
    const all = await billing.listEntries(userId, { activity: 'all', page: 1, size: 20 });
    expect(all.total).toBe(7);
    expect(all.items.some((item) => item.reason === 'query_fee_earned' || item.reason.startsWith('payout_'))).toBe(false);
    /* The income filter falls back to everything else, and paging counts only what is shown. */
    const income = await billing.listEntries(userId, { activity: 'income', page: 2, size: 20 });
    expect(income).toMatchObject({ activity: 'all', total: 7, page: 1 });
    expect((await billing.listEntries(userId, { activity: 'spend', page: 1, size: 20 })).total).toBe(6);
  });
});


describeWithDb('billing reporting periods', () => {
  it('uses UTC+8 inclusive days and exclusive ends for day, week, month and custom ranges', async () => {
    const userId = await newUser();
    const other = await newUser();
    const dates = ['2026-10-31T15:59:59Z', '2026-10-31T16:00:00Z', '2026-11-01T15:59:59Z', '2026-11-01T16:00:00Z'];
    await db().insert(schema.creditEntry).values(dates.map((at) => ({ userId, reason: 'query_fee_paid' as const, delta: -5, note: 'Handbook 100%', createdAt: new Date(at) })));
    await db().insert(schema.creditEntry).values({ userId: other, reason: 'query_fee_paid', delta: -999, note: 'Handbook 100%', createdAt: new Date(dates[1]!) });
    const base = { activity: 'spend' as const, page: 1, size: 20, q: 'Handbook' };
    const day = await billing.listEntries(userId, { ...base, period: 'day', date: '2026-11-01' });
    expect(day.total).toBe(2);
    expect(day.summary.spend).toBe(10);
    expect((await billing.listEntries(userId, { ...base, period: 'week', date: '2026-11-01' })).total).toBe(3);
    expect((await billing.listEntries(userId, { ...base, period: 'month', date: '2026-11-01' })).total).toBe(3);
    expect((await billing.listEntries(userId, { ...base, period: 'custom', date: '2026-11-02', start: '2026-11-01', end: '2026-11-02' })).total).toBe(3);
    expect((await billing.listEntries(userId, { ...base, q: '100%' })).total).toBe(4);
    expect((await billing.listEntries(userId, { ...base, q: 'missing' })).summary).toEqual({ spend: 0, income: 0, purchases: 0, bounty: 0 });
    const page = await billing.listEntries(userId, { ...base, period: 'day', date: '2026-11-01', size: 1, page: 2 });
    expect(page).toMatchObject({ total: 2, page: 2, summary: { spend: 10 } });
    expect(page.items).toHaveLength(1);
  });

  it('counts settled charges once, keeps income separate from payout transfers, and searches Ree names', async () => {
    const userId = await newUser();
    const [ree] = await db().insert(schema.ree).values({ ownerId: userId, name: 'Reporting Ree', slug: uniqueName('reporting') }).returning();
    const holdId = await db().transaction((tx) => placeHold(tx, { userId, kind: 'knowledge', amount: 100, refId: randomUUID() }, new Date('2026-11-02T15:59:59Z')));
    await db().transaction((tx) => settleHold(tx, holdId, 7, { note: 'Boundary settlement', reeId: ree!.id }, new Date('2026-11-02T16:00:00Z')));
    await db().insert(schema.creditEntry).values([
      { userId, reason: 'query_fee_earned', delta: 50 },
      { userId, reason: 'purchase', delta: 1000 },
      { userId, reason: 'payout_hold', delta: -30 },
      { userId, reason: 'payout_release', delta: 30 },
      { userId, reason: 'video_script', delta: -100 },
      { userId, reason: 'video_script', delta: 80, note: 'charged 20 of 100' },
    ].map((row) => ({ ...row, reeId: ree!.id, createdAt: new Date('2026-11-03T01:00:00Z') })) as (typeof schema.creditEntry.$inferInsert)[]);
    const base = { activity: 'all' as const, page: 1, size: 20, period: 'day' as const, date: '2026-11-03', q: 'Reporting Ree' };
    expect((await billing.listEntries(userId, { ...base, date: '2026-11-02', q: '' })).summary.spend).toBe(0);
    const result = await billing.listEntries(userId, base);
    expect(result.summary).toEqual({ spend: 27, income: 50, purchases: 1000, bounty: 0 });
    expect(result.items.every((entry) => entry.reeName === 'Reporting Ree')).toBe(true);
    expect((await billing.listEntries(userId, { ...base, activity: 'income' })).summary).toEqual(result.summary);
    await db().update(schema.user).set({ role: 'official' }).where(eq(schema.user.id, userId));
    const official = await billing.listEntries(userId, { ...base, activity: 'income' });
    expect(official.activity).toBe('all');
    expect(official.summary).toEqual({ spend: 27, income: 0, purchases: 1000, bounty: 0 });
  });
});
