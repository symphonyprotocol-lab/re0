/**
 * Using an administrator's recovery link (docs/admin-recovery.md), and the
 * console's notice about recent recoveries. Links are issued only by
 * `npm run admin:recovery` (scripts/admin-recovery.ts); nothing the site
 * serves can create one.
 *
 * The token reaches the server only in a request body. The holder sets a new
 * password and authenticator; `completeRecovery` swaps them in, clears the
 * account's lock, enrolment link and sessions, uses up the link and writes
 * the audit row in one transaction, so any failure leaves everything as it
 * was. Nobody is signed in by it: the new credentials are used to sign in.
 */
import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { ADMIN_PASSWORD_MIN, ADMIN_RECOVERY_NOTICE_DAYS } from '@/lib/constants';
import { RECOVERY_ACTIONS } from '@/lib/domain/audit';
import { randomTotpSecret, verifyTotpCounter } from '@/lib/domain/totp';
import { sealCredential } from '@/lib/infra/crypto/credentials';
import { seal, unseal } from '@/lib/infra/crypto/sealed';
import { authSecret } from '@/lib/infra/crypto/secrets';
import { hmacSha256, sha256 } from '@/lib/infra/crypto/tokens';
import { db, schema, type Executor } from '@/lib/infra/db';
import { AdminInputError, AdminRateLimitError, assertConsole, audit, hashPassword, signInRateRules, type Administrator } from '@/lib/services/admin';
import { takeRateSlots } from '@/lib/services/rate-limit';

/** Links that open nothing, per address: only these count. */
export const RECOVERY_RATE = { address: 10, windowSeconds: 15 * 60 } as const;

/** What the database keeps of a link's token. */
export function recoveryDigest(token: string): Promise<string> {
  return sha256(`admin-recovery:${token}`);
}

type Recovery = typeof schema.adminRecovery.$inferSelect;

/** Whether the link still fits its account: one for resetting never enables a disabled account. */
function usable(recovery: Recovery, account: Administrator): boolean {
  return recovery.kind === 'enable' ? account.disabledAt !== null : account.disabledAt === null && account.passwordHash !== '';
}

/** Expiry goes by the database's clock, which also set it. */
const live = (digest: string) => and(eq(schema.adminRecovery.tokenDigest, digest), gt(schema.adminRecovery.expiresAt, sql`clock_timestamp()`));

async function findRecovery(executor: Executor, token: string): Promise<{ digest: string; recovery: Recovery; account: Administrator } | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const digest = await recoveryDigest(token);
  const [row] = await executor
    .select({ recovery: schema.adminRecovery, account: schema.administrator })
    .from(schema.adminRecovery)
    .innerJoin(schema.administrator, eq(schema.administrator.id, schema.adminRecovery.administratorId))
    .where(live(digest))
    .limit(1);
  return row && usable(row.recovery, row.account) ? { digest, ...row } : null;
}

async function openRecovery(token: string, ip: string | null | undefined) {
  const address = await hmacSha256(authSecret(), `admin-recovery:${ip || 'unknown'}`);
  const slots = await takeRateSlots([{ key: `admin-recovery:ip:${address}`, limit: RECOVERY_RATE.address, windowSeconds: RECOVERY_RATE.windowSeconds }]);
  if (!slots.ok) throw new AdminRateLimitError(slots.retryAfter);
  const found = await findRecovery(db(), token);
  if (!found) throw new AdminInputError('recovery_invalid');
  await slots.release();
  return found;
}

/** What the recovery form needs: whose account it is, and a server-minted TOTP secret bound to this link. */
export async function recoveryChallenge(input: { token: string; ip?: string | null }, now = new Date()) {
  const { digest, account, recovery } = await openRecovery(input.token, input.ip);
  const secret = randomTotpSecret();
  return {
    name: account.name,
    email: account.email,
    kind: recovery.kind,
    secret,
    sealedSecret: await seal('admin-recovery-totp', { secret, issuedAt: now.getTime(), binding: digest }),
  };
}

export async function completeRecovery(input: { token: string; password: string; sealedSecret: string; code: string; ip?: string | null }, now = new Date()): Promise<void> {
  const { digest, account } = await openRecovery(input.token, input.ip);
  if (input.password.length < ADMIN_PASSWORD_MIN || input.password.length > 256) throw new AdminInputError('password');
  const challenge = await unseal<{ secret: string; issuedAt: number; binding: string }>('admin-recovery-totp', input.sealedSecret);
  if (!challenge || challenge.binding !== digest || now.getTime() - challenge.issuedAt > 60 * 60 * 1000) throw new AdminInputError('totp');
  const counter = await verifyTotpCounter(challenge.secret, input.code, now);
  if (counter === null) throw new AdminInputError('totp');
  const passwordHash = await hashPassword(input.password);
  const totpSecretCipher = await sealCredential(challenge.secret, 'totp');
  /* This account's own sign-in throttle at this address; the address-wide one stays. */
  const [throttle] = await signInRateRules(account.email, input.ip);

  await db().transaction(async (tx) => {
    /* The account first, then its link, in the same order as the command that issues links. */
    const [current] = await tx.select().from(schema.administrator).where(eq(schema.administrator.id, account.id)).for('update');
    const [recovery] = await tx.select().from(schema.adminRecovery).where(and(eq(schema.adminRecovery.administratorId, account.id), live(digest))).for('update');
    if (!current || !recovery || !usable(recovery, current)) throw new AdminInputError('recovery_invalid');
    await tx
      .update(schema.administrator)
      .set({ passwordHash, totpSecretCipher, totpLastCounter: counter, failedAttempts: 0, lockedUntil: null, inviteNonce: null, disabledAt: null })
      .where(eq(schema.administrator.id, current.id));
    const ended = await tx.delete(schema.adminSession).where(eq(schema.adminSession.administratorId, current.id)).returning({ id: schema.adminSession.id });
    await tx.delete(schema.rateBucket).where(eq(schema.rateBucket.key, throttle!.key));
    await tx.delete(schema.adminRecovery).where(eq(schema.adminRecovery.administratorId, current.id));
    await audit(tx, {
      administratorId: null,
      action: 'admin.recovery.complete',
      target: current.id,
      before: { email: current.email, status: recovery.frozenAt ? 'frozen' : current.disabledAt ? 'disabled' : 'active' },
      after: { email: current.email, role: current.role, status: 'active', kind: recovery.kind, recovery: recovery.recoveryId, sessionsEnded: ended.length },
    });
  });
}

/* ------------------------------------------------------------------ notice */

export interface RecoveryNotice {
  id: string;
  action: string;
  email: string | null;
  createdAt: Date;
}

/** The latest recovery steps of the past week, for every administrator to see. */
export async function recentRecoveries(administrator: Administrator, now = new Date()): Promise<RecoveryNotice[]> {
  assertConsole(administrator);
  return db()
    .select({
      id: schema.adminAudit.id,
      action: schema.adminAudit.action,
      email: sql<string | null>`${schema.adminAudit.after}->>'email'`,
      createdAt: schema.adminAudit.createdAt,
    })
    .from(schema.adminAudit)
    .where(and(inArray(schema.adminAudit.action, [...RECOVERY_ACTIONS]), gt(schema.adminAudit.createdAt, new Date(now.getTime() - ADMIN_RECOVERY_NOTICE_DAYS * 24 * 60 * 60 * 1000))))
    .orderBy(desc(schema.adminAudit.createdAt), desc(schema.adminAudit.id))
    .limit(5);
}
