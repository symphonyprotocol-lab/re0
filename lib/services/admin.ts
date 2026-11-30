/**
 * The console's own authority (rebuild-proposal.md 2.5), ported from the old
 * administration module: Argon2id passwords, TOTP with replay protection and
 * lockout, sessions keyed by a digest, and an audit row for every write.
 *
 * An empty installation bootstraps itself: the first visitor of
 * `/admin/login` registers the owner. The insert is guarded by an advisory
 * lock and `where not exists`, so a second registration -- even a direct POST
 * racing the first -- is refused.
 */
import { and, eq, gt, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { ADMIN_LOCKOUT_MS, ADMIN_MAX_FAILED_ATTEMPTS, ADMIN_PASSWORD_MIN, ADMIN_SESSION_IDLE_MS, ADMIN_SESSION_LIFETIME_MS, ADMIN_SESSION_TOUCH_MS } from '@/lib/constants';
import type { AuditAction } from '@/lib/domain/audit';
import { exportFilters, type ExportName, type ExportView } from '@/lib/domain/export-filters';
import { randomTotpSecret, verifyTotpCounter } from '@/lib/domain/totp';
import { openCredential, sealCredential } from '@/lib/infra/crypto/credentials';
import { authSecret } from '@/lib/infra/crypto/secrets';
import { seal, unseal } from '@/lib/infra/crypto/sealed';
import { hmacSha256, randomToken } from '@/lib/infra/crypto/tokens';
import { db, schema, type Executor } from '@/lib/infra/db';
import { takeRateSlots } from '@/lib/services/rate-limit';
import { argon2id, argon2Verify } from 'hash-wasm';

export type Administrator = typeof schema.administrator.$inferSelect;

/* ---------------------------------------------------------------- password */

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  return argon2id({ password, salt, parallelism: 1, iterations: 2, memorySize: 19 * 1024, hashLength: 32, outputType: 'encoded' });
}

async function verifyPassword(password: string, hash: string): Promise<boolean> {
  try {
    return await argon2Verify({ password, hash });
  } catch {
    return false;
  }
}

/** Spent on unknown emails so a miss costs what a hit costs. */
let decoy: Promise<string> | undefined;
function decoyHash(): Promise<string> {
  decoy ??= hashPassword(`decoy:${crypto.randomUUID()}`);
  return decoy;
}

/* ------------------------------------------------------------------- audit */

export async function audit(
  executor: Executor,
  entry: { administratorId: string | null; action: AuditAction; target?: string | null; before?: unknown; after?: unknown },
): Promise<void> {
  await executor.insert(schema.adminAudit).values({
    administratorId: entry.administratorId,
    action: entry.action,
    target: entry.target ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
  });
}

/** A console export: which list, how many rows, and what `exportFilters` keeps of its view. */
export async function recordExport(administratorId: string, name: ExportName, rows: number, view: ExportView): Promise<void> {
  await audit(db(), { administratorId, action: 'admin.export', target: name, after: { rows, query: exportFilters(name, view) } });
}

/**
 * The console's read services take the administrator a session check
 * returned (`requireAdministrator()` / `apiAdministrator()`), so a caller
 * without one does not compile; a disabled or unenrolled row is refused here too.
 */
export function assertConsole(administrator: Administrator): void {
  if (!administrator || administrator.disabledAt || administrator.passwordHash === '') throw new AdminInputError('unauthorized');
}

/* --------------------------------------------------------------- bootstrap */

export async function hasAdministrator(): Promise<boolean> {
  const [row] = await db().select({ id: schema.administrator.id }).from(schema.administrator).limit(1);
  return Boolean(row);
}

/** The secret shown on the first-run form, sealed so the browser cannot choose its own. */
export async function bootstrapChallenge(): Promise<{ secret: string; sealed: string }> {
  const secret = randomTotpSecret();
  return { secret, sealed: await seal('admin-bootstrap-totp', { secret, issuedAt: Date.now() }) };
}

/**
 * Who may register the first administrator, or null for anyone.
 *
 * An empty installation lets its first visitor become the owner. A database
 * cut over from the old app (scripts/database-cutover.mts) goes live with an
 * empty administrator table straight from the production build, so there the
 * old console's archived accounts decide: its active super administrators, or
 * every active administrator when it had no super one. Each comes with its
 * old Argon2id hash -- the same encoding this module writes -- because an
 * email alone is guessable: whoever registers must also know that account's
 * old password. A fresh install (no archive, or nobody active in it) stays open.
 */
export async function bootstrapAllowlist(executor: Executor = db()): Promise<{ email: string; passwordHash: string }[] | null> {
  const archive = await executor.execute<{ administrators: boolean; roles: boolean }>(sql`
    select to_regclass('legacy_main.administrator') is not null as administrators,
           to_regclass('legacy_main.administrator_role') is not null as roles`);
  if (!archive.rows[0]?.administrators) return null;
  const rows = await executor.execute<{ email: string; password_hash: string; super: boolean }>(
    archive.rows[0].roles
      ? sql`select lower(btrim(a.email)) as email, a.password_hash,
                   exists (select 1 from legacy_main.administrator_role r where r.administrator_id = a.id and r.role_id = 'super') as super
            from legacy_main.administrator a where a.status = 'active' and a.password_hash is not null`
      : sql`select lower(btrim(a.email)) as email, a.password_hash, false as super
            from legacy_main.administrator a where a.status = 'active' and a.password_hash is not null`,
  );
  const active = rows.rows;
  if (!active.length) return null;
  const supers = active.filter((row) => row.super);
  return (supers.length ? supers : active).map((row) => ({ email: row.email, passwordHash: row.password_hash }));
}

export class AdminInputError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'AdminInputError';
  }
}

export async function bootstrapFirstAdministrator(input: {
  name: string;
  email: string;
  password: string;
  sealedSecret: string;
  code: string;
}): Promise<Administrator> {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!name || name.length > 40) throw new AdminInputError('name');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new AdminInputError('email');
  if (input.password.length < ADMIN_PASSWORD_MIN || input.password.length > 256) throw new AdminInputError('password');
  /* Sealed for this purpose only: no other ticket (an enrolment challenge, say) opens here. */
  const challenge = await unseal<{ secret: string; issuedAt: number }>('admin-bootstrap-totp', input.sealedSecret);
  if (!challenge || typeof challenge.secret !== 'string' || Date.now() - challenge.issuedAt > 60 * 60 * 1000) {
    throw new AdminInputError('totp');
  }
  const counter = await verifyTotpCounter(challenge.secret, input.code);
  if (counter === null) throw new AdminInputError('totp');
  const passwordHash = await hashPassword(input.password);
  const totpSecretCipher = await sealCredential(challenge.secret, 'totp');

  return db().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('re0:admin-bootstrap'))`);
    const allowed = await bootstrapAllowlist(tx);
    if (allowed) {
      /* One answer for a wrong email and a wrong password, and a hash checked either way. */
      const entry = allowed.find((candidate) => candidate.email === email);
      const proven = await verifyPassword(input.password, entry?.passwordHash ?? (await decoyHash()));
      if (!entry || !proven) throw new AdminInputError('bootstrap_email');
    }
    const [created] = await tx
      .insert(schema.administrator)
      .select(
        tx
          .select({
            id: sql`gen_random_uuid()`.as('id'),
            name: sql`${name}`.as('name'),
            email: sql`${email}`.as('email'),
            role: sql`'owner'`.as('role'),
            passwordHash: sql`${passwordHash}`.as('password_hash'),
            totpSecretCipher: sql`${totpSecretCipher}`.as('totp_secret_cipher'),
            totpLastCounter: sql`${counter}::bigint`.as('totp_last_counter'),
            failedAttempts: sql`0`.as('failed_attempts'),
            lockedUntil: sql`null::timestamptz`.as('locked_until'),
            inviteNonce: sql`null::text`.as('invite_nonce'),
            disabledAt: sql`null::timestamptz`.as('disabled_at'),
            createdBy: sql`null::uuid`.as('created_by'),
            createdAt: sql`now()`.as('created_at'),
          })
          .from(sql`(select 1) as seed`)
          .where(sql`not exists (select 1 from ${schema.administrator})`),
      )
      .returning();
    if (!created) throw new AdminInputError('bootstrap_closed');
    await audit(tx, { administratorId: created.id, action: 'admin.bootstrap', target: email, after: { name, email, role: 'owner' } });
    return created;
  });
}

/* ----------------------------------------------------------------- session */

export function adminSessionHash(token: string): Promise<string> {
  return hmacSha256(authSecret(), `admin-session:${token}`);
}

export async function openAdminSession(administratorId: string, now = new Date(), executor: Executor = db()): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken();
  const expiresAt = new Date(now.getTime() + ADMIN_SESSION_LIFETIME_MS);
  await executor.insert(schema.adminSession).values({ id: await adminSessionHash(token), administratorId, expiresAt, lastSeenAt: now });
  return { token, expiresAt };
}

/**
 * A session for an account that has just enrolled or registered, if it is
 * still the account that did: locked while the session is added, so a
 * recovery or freeze happens wholly before this, and refuses it, or wholly
 * after, and ends it.
 */
export async function openSessionFor(account: Administrator, now = new Date()): Promise<{ token: string; expiresAt: Date }> {
  return db().transaction(async (tx) => {
    const [current] = await tx.select({ id: schema.administrator.id }).from(schema.administrator).where(unchanged(account)).for('share');
    if (!current) throw new AdminInputError('stale');
    return openAdminSession(account.id, now, tx);
  });
}

/** The session within its lifetime, idle or not, of an administrator who is not disabled. */
async function findAdminSession(token: string | undefined | null, now: Date) {
  if (!token) return null;
  const [row] = await db()
    .select({ id: schema.adminSession.id, lastSeenAt: schema.adminSession.lastSeenAt, administrator: schema.administrator })
    .from(schema.adminSession)
    .innerJoin(schema.administrator, eq(schema.administrator.id, schema.adminSession.administratorId))
    .where(and(eq(schema.adminSession.id, await adminSessionHash(token)), gt(schema.adminSession.expiresAt, now)))
    .limit(1);
  return row && !row.administrator.disabledAt ? row : null;
}

function idleSince(now: Date): Date {
  return new Date(now.getTime() - ADMIN_SESSION_IDLE_MS);
}

/**
 * The administrator behind a session that is within its lifetime and not
 * idle. With `activity`, the request also counts as activity, which keeps the
 * session from going idle but never moves the end of its lifetime. An idle
 * session's row stays until that end, so sign-in can say why it ended
 * (`adminSessionIdledOut`); the update below never revives one.
 */
export async function resolveAdminSession(
  token: string | undefined | null,
  now = new Date(),
  { activity = false }: { activity?: boolean } = {},
): Promise<Administrator | null> {
  const row = await findAdminSession(token, now);
  if (!row || row.lastSeenAt <= idleSince(now)) return null;
  const due = new Date(now.getTime() - ADMIN_SESSION_TOUCH_MS);
  if (activity && row.lastSeenAt <= due) {
    await db()
      .update(schema.adminSession)
      .set({ lastSeenAt: now })
      .where(and(eq(schema.adminSession.id, row.id), lte(schema.adminSession.lastSeenAt, due), gt(schema.adminSession.lastSeenAt, idleSince(now))));
  }
  return row.administrator;
}

/** Whether this session ended for inactivity, and not by sign-out, the end of its lifetime or a disabled account. */
export async function adminSessionIdledOut(token: string | undefined | null, now = new Date()): Promise<boolean> {
  const row = await findAdminSession(token, now);
  return row !== null && row.lastSeenAt <= idleSince(now);
}

export async function closeAdminSession(token: string | undefined | null): Promise<void> {
  if (!token) return;
  await db().delete(schema.adminSession).where(eq(schema.adminSession.id, await adminSessionHash(token)));
}

/** Sign-in throttles: failures per email at one address, and per address across emails (15-minute windows). */
export const ADMIN_LOGIN_RATE = { pair: 5, address: 20, windowSeconds: 15 * 60 } as const;

/** Refused before any credential is checked: too many recent failures from this address. */
export class AdminRateLimitError extends Error {
  constructor(readonly retryAfter: number) {
    super('too_many_attempts');
    this.name = 'AdminRateLimitError';
  }
}

export async function signInRateRules(email: string, ip: string | null | undefined) {
  /* Digests, so `rate_bucket` holds no email or address in the clear. */
  const address = ip || 'unknown';
  const [pair, source] = await Promise.all([
    hmacSha256(authSecret(), `admin-login:${email}:${address}`),
    hmacSha256(authSecret(), `admin-login:${address}`),
  ]);
  return [
    { key: `admin-login:pair:${pair}`, limit: ADMIN_LOGIN_RATE.pair, windowSeconds: ADMIN_LOGIN_RATE.windowSeconds },
    { key: `admin-login:ip:${source}`, limit: ADMIN_LOGIN_RATE.address, windowSeconds: ADMIN_LOGIN_RATE.windowSeconds },
  ];
}

/**
 * Password and TOTP together; every credential failure reads the same to
 * the caller. Two separate brakes:
 *
 * - Wrong passwords are throttled per email + client address and per
 *   address (`rate_bucket`, failures only), never per account, so a stranger
 *   who knows an email cannot lock its administrator out.
 * - Once the password is right, TOTP is the barrier: each such attempt
 *   claims one of the account's five tries with a conditional update before
 *   the code is checked, so parallel guesses cannot all slip under the
 *   limit. The fifth claim locks the account for 15 minutes unless its code
 *   is right; a lock that has run out starts the count again. Only someone
 *   holding the password can trigger this lock.
 *
 * A TOTP step is spent on use, in one transaction with the new session and
 * its audit row, and only while the account is still the one that was
 * checked: the same password and authenticator, and not disabled. Expired
 * console sessions are swept on success.
 */
export async function signInAdministrator(input: { email: string; password: string; code: string; ip?: string | null }, now = new Date()) {
  const database = db();
  const email = input.email.trim().toLowerCase();
  const slots = await takeRateSlots(await signInRateRules(email, input.ip), now);
  if (!slots.ok) throw new AdminRateLimitError(slots.retryAfter);
  const [account] = await database.select().from(schema.administrator).where(eq(schema.administrator.email, email)).limit(1);
  if (!account || account.disabledAt || account.passwordHash === '') {
    await verifyPassword(input.password, await decoyHash());
    throw new AdminInputError('invalid_credentials');
  }
  if (!(await verifyPassword(input.password, account.passwordHash))) throw new AdminInputError('invalid_credentials');

  /* Claim a try: refused while locked; a lock that has run out starts over at one. */
  const expired = sql`(${schema.administrator.lockedUntil} is not null and ${schema.administrator.lockedUntil} <= ${now})`;
  const attempts = sql`case when ${expired} then 1 else ${schema.administrator.failedAttempts} + 1 end`;
  const [claim] = await database
    .update(schema.administrator)
    .set({
      failedAttempts: attempts,
      lockedUntil: sql`case when ${attempts} >= ${ADMIN_MAX_FAILED_ATTEMPTS} then ${new Date(now.getTime() + ADMIN_LOCKOUT_MS)}::timestamptz else null end`,
    })
    .where(and(unchanged(account), or(isNull(schema.administrator.lockedUntil), lte(schema.administrator.lockedUntil, now))))
    .returning({ attempts: schema.administrator.failedAttempts, totpLastCounter: schema.administrator.totpLastCounter });
  if (!claim) throw new AdminInputError('invalid_credentials');

  const secret = await openCredential(account.totpSecretCipher, 'totp');
  const counter = secret ? await verifyTotpCounter(secret, input.code, now, { minCounter: claim.totpLastCounter }) : null;
  if (counter === null) {
    if (claim.attempts >= ADMIN_MAX_FAILED_ATTEMPTS) {
      await audit(database, { administratorId: account.id, action: 'admin.login.locked', target: account.email, after: { lockedForMinutes: ADMIN_LOCKOUT_MS / 60_000 } });
    }
    throw new AdminInputError('invalid_credentials');
  }
  const session = await database.transaction(async (tx) => {
    /* Spend the step atomically: a second sign-in with the same code loses this race. */
    const [burned] = await tx
      .update(schema.administrator)
      .set({ failedAttempts: 0, lockedUntil: null, totpLastCounter: counter })
      .where(and(unchanged(account), or(isNull(schema.administrator.totpLastCounter), lt(schema.administrator.totpLastCounter, counter))))
      .returning({ id: schema.administrator.id });
    if (!burned) throw new AdminInputError('invalid_credentials');
    const opened = await openAdminSession(account.id, now, tx);
    await audit(tx, { administratorId: account.id, action: 'admin.login', target: account.email });
    return opened;
  });
  /* Not a failure: give back the throttle slots this attempt held. */
  await slots.release();
  await database.delete(schema.adminSession).where(lt(schema.adminSession.expiresAt, now));
  return session;
}

/** The account as it was read: the same credentials, and not disabled since. */
function unchanged(account: Administrator) {
  return and(
    eq(schema.administrator.id, account.id),
    eq(schema.administrator.passwordHash, account.passwordHash),
    eq(schema.administrator.totpSecretCipher, account.totpSecretCipher),
    isNull(schema.administrator.disabledAt),
  );
}
