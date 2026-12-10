/**
 * The console's users (rebuild-proposal.md 2.5 "用户"): the list with its
 * combined filters, one user's whole account, disabling and restoring, and
 * manual credit adjustments. Every write is audited; a credit adjustment
 * also leaves the user a notice.
 */
import { isConsoleOnlySubject } from '@/lib/domain/admin-create';
import { and, asc, count, desc, eq, gte, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import { parseAdjustment, type AdjustmentBucket } from '@/lib/domain/adjustments';
import { deductFromBucket } from '@/lib/domain/adjustments';
import { periodStart, type UsersView } from '@/lib/domain/admin-lists';
import { clampPage, isUuid, likePattern, type ListResult } from '@/lib/domain/list';
import type { UserRole } from '@/lib/domain/roles';
import { db, schema } from '@/lib/infra/db';
import { AdminInputError, audit } from '@/lib/services/admin';
import { addGrant, grantsOf, moveGrants } from '@/lib/services/credits';
import { debtsOf, planStateOf } from '@/lib/services/billing';
import { settleDisabledAccount } from '@/lib/services/bounty-bans';
import { notify } from '@/lib/services/notices';
import { roleHistory, roleMetrics } from '@/lib/services/roles';
import type { KycState } from '@/lib/domain/kyc';
import { userKycState } from '@/lib/services/kyc';

/* Written qualified: inside drizzle's sql a column renders bare and would bind to the inner table. */
const membership = sql<'active' | 'cancelled' | 'expired' | 'none'>`coalesce((select s.status from ${schema.subscription} s where s.user_id = "user"."id" order by s.updated_at desc limit 1), 'none')`;
const bucket = (source: string) =>
  sql<number>`(select coalesce(sum(g.remaining), 0)::bigint from ${schema.creditGrant} g where g.user_id = "user"."id" and g.source = ${source} and (g.expires_at is null or g.expires_at > now()))`;

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: 'active' | 'disabled';
  membership: 'active' | 'cancelled' | 'expired' | 'none';
  plan: number;
  pack: number;
  earned: number;
  welcome: number;
  /** The newest `kyc_record`'s status, `none` without one (step 6). */
  kyc: KycState;
  createdAt: Date;
  lastLoginAt: Date | null;
  /** How the account signs in: its provider, or `console` for one the console made that nobody can sign in to. */
  signIn: 'github' | 'google' | 'console';
}

function usersWhere(view: UsersView, now: Date): SQL | undefined {
  const conditions: SQL[] = [];
  if (view.status === 'active') conditions.push(isNull(schema.user.disabledAt));
  if (view.status === 'disabled') conditions.push(sql`${schema.user.disabledAt} is not null`);
  if (view.role !== 'all') conditions.push(eq(schema.user.role, view.role));
  if (view.membership !== 'all') conditions.push(sql`${membership} = ${view.membership}`);
  if (view.kyc !== 'all') conditions.push(sql`${userKycState} = ${view.kyc}`);
  const since = periodStart(view.period, now);
  if (since) conditions.push(gte(schema.user.createdAt, since));
  if (view.q) {
    const pattern = likePattern(view.q);
    conditions.push(or(ilike(schema.user.name, pattern), ilike(schema.user.email, pattern), sql`${schema.user.id}::text ilike ${pattern}`)!);
  }
  return conditions.length ? and(...conditions) : undefined;
}

export async function listUsers(view: UsersView, options: { all?: boolean } = {}, now = new Date()): Promise<ListResult<AdminUserRow>> {
  const database = db();
  const where = usersWhere(view, now);
  const [counted] = await database.select({ total: count() }).from(schema.user).where(where);
  const total = counted?.total ?? 0;
  const page = clampPage(view.page, total, view.size);
  let query = database
    .select({
      id: schema.user.id,
      name: schema.user.name,
      email: schema.user.email,
      role: schema.user.role,
      disabledAt: schema.user.disabledAt,
      membership,
      plan: bucket('plan'),
      pack: bucket('pack'),
      earned: bucket('earned'),
      welcome: bucket('welcome'),
      kyc: userKycState,
      createdAt: schema.user.createdAt,
      lastLoginAt: schema.user.lastLoginAt,
      provider: schema.user.provider,
      providerSubject: schema.user.providerSubject,
    })
    .from(schema.user)
    .where(where)
    .orderBy(view.sort === 'oldest' ? asc(schema.user.createdAt) : desc(schema.user.createdAt), asc(schema.user.id))
    .$dynamic();
  if (!options.all) query = query.limit(view.size).offset((page - 1) * view.size);
  const rows = await query;
  return {
    items: rows.map(({ disabledAt, plan, pack, earned, welcome, provider, providerSubject, ...row }) => ({
      ...row,
      signIn: isConsoleOnlySubject(providerSubject) ? 'console' : provider,
      status: disabledAt ? 'disabled' : 'active',
      plan: Number(plan),
      pack: Number(pack),
      earned: Number(earned),
      welcome: Number(welcome),
    })),
    total,
    page,
    size: view.size,
  };
}

/** The summary cards above the list: whole-catalogue figures, filters ignored. */
export async function userCounts() {
  const [row] = await db()
    .select({
      total: count(),
      disabled: sql<number>`count(*) filter (where ${schema.user.disabledAt} is not null)::int`,
      activePlans: sql<number>`count(*) filter (where ${membership} = 'active')::int`,
      verified: sql<number>`count(*) filter (where ${schema.user.role} = 'verified')::int`,
      official: sql<number>`count(*) filter (where ${schema.user.role} = 'official')::int`,
      kycVerified: sql<number>`count(*) filter (where ${userKycState} = 'verified')::int`,
    })
    .from(schema.user);
  return row ?? { total: 0, disabled: 0, activePlans: 0, verified: 0, official: 0, kycVerified: 0 };
}

export async function adminUser(id: string, now = new Date()) {
  const database = db();
  const [account] = await database.select().from(schema.user).where(eq(schema.user.id, id)).limit(1);
  if (!account) return null;
  const [balances] = await database
    .select({ plan: bucket('plan'), pack: bucket('pack'), earned: bucket('earned'), welcome: bucket('welcome'), membership })
    .from(schema.user)
    .where(eq(schema.user.id, id));
  const [subscription] = await database
    .select()
    .from(schema.subscription)
    .where(eq(schema.subscription.userId, id))
    .orderBy(desc(schema.subscription.updatedAt))
    .limit(1);
  /* Split by kind (review S3): only what a refund or chargeback left holds back payouts. */
  const debt = await debtsOf(database, id);
  const plan = await planStateOf(database, id, now);
  return {
    id: account.id,
    name: account.name,
    email: account.email,
    provider: account.provider,
    providerHandle: account.providerHandle,
    /** Made by the console's 新建用户 as an account nobody can sign in to (lib/domain/admin-create.ts). */
    consoleOnly: isConsoleOnlySubject(account.providerSubject),
    role: account.role,
    roleChangedAt: account.roleChangedAt,
    disabledAt: account.disabledAt,
    /** The account's own payout minimum; null, the site-wide one. */
    payoutMinCredits: account.payoutMinCredits,
    createdAt: account.createdAt,
    lastLoginAt: account.lastLoginAt,
    balances: {
      plan: Number(balances?.plan ?? 0),
      pack: Number(balances?.pack ?? 0),
      earned: Number(balances?.earned ?? 0),
      welcome: Number(balances?.welcome ?? 0),
    },
    debt: debt.refund + debt.usage,
    refundDebt: debt.refund,
    usageDebt: debt.usage,
    membership: balances?.membership ?? 'none',
    subscription: subscription ?? null,
    planActive: plan.active,
    /** Where the Plan comes from (`paddle` or `redeemed`), and how far redeemed Plans reach. */
    planSource: plan.source,
    redeemedUntil: plan.redeemedUntil,
  };
}
export type AdminUserDetail = NonNullable<Awaited<ReturnType<typeof adminUser>>>;

export async function userRoles(id: string, now = new Date()) {
  const database = db();
  const [metrics, events, requests] = await Promise.all([
    roleMetrics(database, id, now),
    roleHistory(database, id),
    database.select().from(schema.verificationRequest).where(eq(schema.verificationRequest.userId, id)).orderBy(desc(schema.verificationRequest.createdAt)),
  ]);
  return { metrics, events, requests };
}

export async function userEntries(id: string, page: number, size: number) {
  const database = db();
  const where = eq(schema.creditEntry.userId, id);
  const [counted] = await database.select({ total: count() }).from(schema.creditEntry).where(where);
  const total = counted?.total ?? 0;
  const current = clampPage(page, total, size);
  const items = await database
    .select()
    .from(schema.creditEntry)
    .where(where)
    .orderBy(desc(schema.creditEntry.createdAt), desc(schema.creditEntry.id))
    .limit(size)
    .offset((current - 1) * size);
  return { items, total, page: current, size };
}

export async function userPurchases(id: string) {
  const database = db();
  const [purchases, subscriptions] = await Promise.all([
    database.select().from(schema.purchase).where(eq(schema.purchase.userId, id)).orderBy(desc(schema.purchase.createdAt)),
    database.select().from(schema.subscription).where(eq(schema.subscription.userId, id)).orderBy(desc(schema.subscription.updatedAt)),
  ]);
  return { purchases, subscriptions };
}

export async function userRees(id: string) {
  return db()
    .select({
      id: schema.ree.id,
      name: schema.ree.name,
      slug: schema.ree.slug,
      avatarBlob: schema.ree.avatarBlob,
      color: schema.ree.color,
      isPublic: schema.ree.isPublic,
      isPublished: schema.ree.isPublished,
      moderatedAt: schema.ree.moderatedAt,
      deletedAt: schema.ree.deletedAt,
      createdAt: schema.ree.createdAt,
      queryFee: schema.ree.queryFee,
      sources: sql<number>`(select count(*)::int from ${schema.knowledge} k where k.ree_id = "ree"."id" and k.deleted_at is null)`,
      readySources: sql<number>`(select count(*)::int from ${schema.knowledge} k where k.ree_id = "ree"."id" and k.deleted_at is null and k.status = 'ready')`,
    })
    .from(schema.ree)
    .where(eq(schema.ree.ownerId, id))
    .orderBy(desc(schema.ree.createdAt));
}

/* --------------------------------------------------------------- writes */

/** Disabling signs the user out everywhere; restoring lets them sign in again. */
export async function setUserDisabled(administratorId: string, id: string, disabled: boolean, now = new Date()): Promise<void> {
  await db().transaction(async (tx) => {
    /* No key update: rows that reference the account (a notice, a grant) may still be written meanwhile, so the bounty locks below never wait on this one in a cycle. */
    const [account] = await tx.select().from(schema.user).where(eq(schema.user.id, id)).for('no key update');
    if (!account) throw new AdminInputError('not_found');
    if (Boolean(account.disabledAt) === disabled) throw new AdminInputError('stale');
    await tx.update(schema.user).set({ disabledAt: disabled ? now : null }).where(eq(schema.user.id, id));
    if (disabled) await tx.delete(schema.session).where(eq(schema.session.userId, id));
    /* §11.3: its passes waiting for review or payout are rejected (bounty, Ree, entry locks). */
    const rejected = disabled ? await settleDisabledAccount(tx, id, now) : 0;
    await audit(tx, {
      administratorId,
      action: disabled ? 'user.disable' : 'user.restore',
      target: id,
      before: { status: disabled ? 'active' : 'disabled' },
      after: { status: disabled ? 'disabled' : 'active', ...(rejected > 0 ? { bountyEntriesRejected: rejected } : {}) },
    });
  });
}

/**
 * A grant or deduction on the Pack or Plan bucket. A Plan grant expires with
 * the current period, so it needs an active Plan; a deduction takes only
 * what the bucket has.
 *
 * `requestId` is the form's idempotency key (review M15): the same key for
 * the same user applies once, and a double submit or a retry after a
 * timeout gets the first result back. The user row's lock orders the two.
 */
export async function adjustCredits(administratorId: string, id: string, raw: Record<string, unknown>, now = new Date()) {
  const input = parseAdjustment(raw);
  if ('error' in input) throw new AdminInputError(input.error);
  const refId = typeof raw.requestId === 'string' && isUuid(raw.requestId) ? raw.requestId.toLowerCase() : null;
  if (!refId) throw new AdminInputError('request_id');
  return db().transaction(async (tx) => {
    /* `no key update` orders two adjustments without blocking the ledger lines other changes write for the account while they hold its grants. */
    const [account] = await tx.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.id, id)).for('no key update');
    if (!account) throw new AdminInputError('not_found');
    const [done] = await tx
      .select({ after: schema.adminAudit.after })
      .from(schema.adminAudit)
      .where(and(eq(schema.adminAudit.action, 'user.credits.adjust'), eq(schema.adminAudit.target, id), sql`${schema.adminAudit.after}->>'entry' = ${refId}`))
      .limit(1);
    if (done) {
      const first = done.after as { bucket: AdjustmentBucket; credits: number; adjustment: number; debtPaid: number };
      /* The same key with another adjustment is not a retry. */
      if (first.bucket !== input.bucket || first.adjustment !== (input.direction === 'grant' ? input.amount : -input.amount)) throw new AdminInputError('stale');
      return { delta: first.adjustment - first.debtPaid, debtPaid: first.debtPaid, bucket: first.bucket, balance: first.credits, replayed: true };
    }
    const grants = await grantsOf(tx, id, true);
    const before = grants.filter((grant) => grant.source === input.bucket && (grant.expiresAt === null || grant.expiresAt > now)).reduce((sum, grant) => sum + grant.remaining, 0);
    /* A grant pays open debts first (addGrant): the bucket grows by what is left. */
    let debtPaid = 0;
    if (input.direction === 'grant') {
      let expiresAt: Date | null = null;
      let periodStartAt: Date | null = null;
      if (input.bucket === 'plan') {
        /* Paid or redeemed: the grant lasts to the end of the current period either way. */
        const plan = await planStateOf(tx, id, now);
        if (!plan.active) throw new AdminInputError('no_plan');
        expiresAt = plan.periodEnd;
        periodStartAt = plan.periodStart;
      }
      const granted = await addGrant(
        tx,
        { userId: id, source: input.bucket, amount: input.amount, reason: 'admin_adjust', refId, expiresAt, periodStart: periodStartAt, note: input.reason },
        now,
      );
      debtPaid = granted.offset;
    } else {
      const allocations = deductFromBucket(grants, input.bucket, input.amount, now);
      if (!allocations) throw new AdminInputError('insufficient');
      await moveGrants(tx, allocations, -1);
      await tx.insert(schema.creditEntry).values({
        userId: id,
        delta: -input.amount,
        reason: 'admin_adjust',
        refId,
        note: input.reason,
        allocations,
        createdAt: now,
      });
    }
    const adjustment = input.direction === 'grant' ? input.amount : -input.amount;
    const delta = adjustment - debtPaid;
    await audit(tx, {
      administratorId,
      action: 'user.credits.adjust',
      target: id,
      before: { bucket: input.bucket, credits: before },
      after: { bucket: input.bucket, credits: before + delta, adjustment, debtPaid, reason: input.reason, entry: refId },
    });
    await notify(tx, { userId: id, kind: 'credits_adjust', text: input.reason, params: { bucket: input.bucket, delta, debtPaid }, refId });
    return { delta, debtPaid, bucket: input.bucket, balance: before + delta, replayed: false };
  });
}
