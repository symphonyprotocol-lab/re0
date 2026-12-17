/**
 * The Redeem tab's History against the database: only the signed-in
 * user's own redemptions, newest first, a page at a time; a Plan's months
 * credited and every redemption's credits added, read from its grants; and
 * nothing at all for someone who has redeemed nothing.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { TEST_DATABASE_URL, uniqueName } from './setup';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const redeem = await import('@/lib/services/redeem');
const adminRedeem = await import('@/lib/services/admin-redeem');
const { redeemedPlanProgress } = await import('@/lib/domain/redeem');
const { db, schema } = await import('@/lib/infra/db');

const HOUR = 3_600_000;
const t0 = new Date('2027-08-10T08:00:00Z');
let administratorId = '';

async function newUser(): Promise<string> {
  const subject = uniqueName('history');
  const session = await createSession(
    { provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'History', avatarUrl: null },
    'en',
    '/dashboard',
    new Date('2027-01-01T00:00:00Z'),
  );
  return session.userId;
}

async function code(raw: Record<string, unknown>): Promise<{ code: string; credits: number }> {
  const { batch, codes } = await adminRedeem.createBatch(administratorId, { name: uniqueName('history-batch'), codeCount: 1, ...raw }, t0);
  return { code: codes[0]!, credits: batch.credits };
}

async function use(userId: string, value: string, now: Date) {
  const result = await redeem.redeemCode(userId, { code: value }, { now, ip: `10.9.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`, userAgent: 'vitest', cancelCheckout: async () => {} });
  if (!result.ok) throw new Error(result.error);
  return result;
}

describeWithDb('the Redeem history', () => {
  beforeAll(async () => {
    const [admin] = await db()
      .insert(schema.administrator)
      .values({ email: `${uniqueName('history-admin')}@example.test`, name: 'History admin', role: 'owner', passwordHash: 'test', totpSecretCipher: 'test' })
      .returning();
    administratorId = admin!.id;
  });

  it('is empty for someone who has redeemed nothing', async () => {
    const userId = await newUser();
    expect(await redeem.redemptionHistory(userId, { page: 1, size: 20 })).toEqual({ items: [], total: 0, page: 1, size: 20 });
    expect(await redeem.redemptionHistory(userId, { page: 4, size: 20 })).toMatchObject({ items: [], total: 0, page: 1 });
  });

  it('lists only the user’s own redemptions, newest first, with what each gave and added', async () => {
    const me = await newUser();
    const someoneElse = await newUser();
    const plan = await code({ kind: 'plan', planMonths: 3 });
    const packs = await code({ kind: 'pack', packQuantity: 2 });
    const shared = await code({ kind: 'pack', packQuantity: 1, maxRedemptions: 5 });
    await use(me, plan.code, t0);
    await use(me, packs.code, new Date(t0.getTime() + HOUR));
    await use(someoneElse, shared.code, new Date(t0.getTime() + 2 * HOUR));
    await use(me, shared.code, new Date(t0.getTime() + 3 * HOUR));

    const history = await redeem.redemptionHistory(me, { page: 1, size: 20 });
    expect(history.total).toBe(3);
    expect(history.items.map((row) => row.last4)).toEqual([shared.code.slice(-4), packs.code.slice(-4), plan.code.slice(-4)]);
    expect(history.items.map((row) => row.createdAt)).toEqual([3, 1, 0].map((hours) => new Date(t0.getTime() + hours * HOUR).toISOString()));
    const [one, two, months] = history.items;
    expect(one).toMatchObject({ kind: 'pack', packQuantity: 1, credits: shared.credits, plan: null, creditsAdded: shared.credits });
    expect(two).toMatchObject({ kind: 'pack', packQuantity: 2, credits: packs.credits, plan: null, creditsAdded: packs.credits });
    expect(months).toMatchObject({
      kind: 'plan',
      packQuantity: null,
      credits: plan.credits,
      plan: { months: 3, startsAt: t0.toISOString(), endsAt: '2027-11-10T08:00:00.000Z', revokedAt: null, credited: 1 },
      creditsAdded: plan.credits,
    });
    /* Nothing that would give the code away or speaks of the batch. */
    for (const row of history.items) expect(Object.keys(row).sort()).toEqual(['createdAt', 'credits', 'creditsAdded', 'id', 'kind', 'last4', 'packQuantity', 'plan']);

    /* The other person sees only their own, not the same code's other use. */
    const theirs = await redeem.redemptionHistory(someoneElse, { page: 1, size: 20 });
    expect(theirs.total).toBe(1);
    expect(theirs.items.map((row) => row.id)).not.toContain(one!.id);
  });

  it('follows a Plan month by month, and a queued one from its start', async () => {
    const userId = await newUser();
    const first = await code({ kind: 'plan', planMonths: 2 });
    const second = await code({ kind: 'plan', planMonths: 1 });
    await use(userId, first.code, t0);
    await use(userId, second.code, new Date(t0.getTime() + HOUR));
    const rows = async (at: Date) => {
      const { items } = await redeem.redemptionHistory(userId, { page: 1, size: 20 });
      return items.map((row) => ({ last4: row.last4, added: row.creditsAdded, ...redeemedPlanProgress({ startsAt: new Date(row.plan!.startsAt), endsAt: new Date(row.plan!.endsAt), months: row.plan!.months, revokedAt: null }, row.plan!.credited, at) }));
    };

    expect(await rows(new Date(t0.getTime() + 2 * HOUR))).toEqual([
      { last4: second.code.slice(-4), added: 0, state: 'queued', credited: 0, months: 1, startsAt: new Date('2027-10-10T08:00:00Z') },
      { last4: first.code.slice(-4), added: first.credits, state: 'running', credited: 1, months: 2, nextAt: new Date('2027-09-10T08:00:00Z'), endsAt: new Date('2027-10-10T08:00:00Z') },
    ]);

    const september = new Date('2027-09-10T08:00:30Z');
    await redeem.issueRedeemedPlanMonths(september);
    expect((await rows(september))[1]).toMatchObject({ state: 'running', credited: 2, nextAt: null, added: first.credits * 2 });

    const october = new Date('2027-10-10T08:00:30Z');
    await redeem.issueRedeemedPlanMonths(october);
    expect(await rows(october)).toMatchObject([
      { state: 'running', credited: 1, added: second.credits },
      { state: 'finished', credited: 2, added: first.credits * 2 },
    ]);
  });

  it('pages newest first, and shows the last page for one past the end', async () => {
    const userId = await newUser();
    const codes = [];
    for (let i = 0; i < 5; i += 1) codes.push(await code({ kind: 'pack', packQuantity: 1 }));
    /* Two at the same instant: the order is still fixed. */
    const at = [0, 1, 2, 2, 3].map((hours) => new Date(t0.getTime() + hours * HOUR));
    for (const [index, item] of codes.entries()) await use(userId, item.code, at[index]!);

    const first = await redeem.redemptionHistory(userId, { page: 1, size: 2 });
    const second = await redeem.redemptionHistory(userId, { page: 2, size: 2 });
    const third = await redeem.redemptionHistory(userId, { page: 3, size: 2 });
    expect([first, second, third].map((page) => [page.page, page.total, page.items.length])).toEqual([
      [1, 5, 2],
      [2, 5, 2],
      [3, 5, 1],
    ]);
    const all = [...first.items, ...second.items, ...third.items];
    expect(new Set(all.map((row) => row.id)).size).toBe(5);
    expect(all.map((row) => row.createdAt)).toEqual([...all.map((row) => row.createdAt)].sort().reverse());
    expect(all.at(-1)!.last4).toBe(codes[0]!.code.slice(-4));
    expect(await redeem.redemptionHistory(userId, { page: 9, size: 2 })).toMatchObject({ page: 3, items: third.items });
  });
});
