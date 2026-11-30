/**
 * Administrator recovery (docs/admin-recovery.md), end to end on the real
 * database: the command (scripts/admin-recovery.ts) with a scripted terminal,
 * and the link it makes, used through the service and the routes. Every
 * account is made up.
 */
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { consoleAdministrator } from '../fixtures/console-administrator';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { db, schema } = await import('@/lib/infra/db');
const admin = await import('@/lib/services/admin');
const recovery = await import('@/lib/services/admin-recovery');
const command = await import('../../scripts/admin-recovery');
const { sealCredential } = await import('@/lib/infra/crypto/credentials');
const { base32Decode, randomTotpSecret, totpCounter } = await import('@/lib/domain/totp');
const openRoute = await import('@/app/api/admin/auth/recover/open/route');
const completeRoute = await import('@/app/api/admin/auth/recover/route');
const { NextRequest } = await import('next/server');

const OLD_PASSWORD = 'an old made-up password';
const NEW_PASSWORD = 'a new made-up password';
const NOTE = { operator: 'Test Operator', reason: 'Recovery practice with made-up accounts' };

/** RFC 6238, apart from the code under test. */
async function code(secret: string, at = new Date()): Promise<string> {
  let counter = totpCounter(at);
  const message = new Uint8Array(8);
  for (let i = 7; i >= 0; i -= 1) {
    message[i] = counter & 255;
    counter = Math.floor(counter / 256);
  }
  const key = await crypto.subtle.importKey('raw', base32Decode(secret)!, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
  const offset = digest[19]! & 15;
  const binary = ((digest[offset]! & 127) << 24) | (digest[offset + 1]! << 16) | (digest[offset + 2]! << 8) | digest[offset + 3]!;
  return String(binary % 1_000_000).padStart(6, '0');
}

async function account(role: 'owner' | 'administrator' = 'administrator', fields: Partial<typeof schema.administrator.$inferInsert> = {}) {
  const secret = randomTotpSecret();
  const [row] = await db()
    .insert(schema.administrator)
    .values({
      name: 'Made-up',
      email: `${uniqueName('recover').toLowerCase()}@example.test`,
      role,
      passwordHash: await admin.hashPassword(OLD_PASSWORD),
      totpSecretCipher: await sealCredential(secret, 'totp'),
      ...fields,
    })
    .returning();
  return { ...row!, secret };
}

const read = async (id: string) => (await db().select().from(schema.administrator).where(eq(schema.administrator.id, id)))[0]!;
const readRecovery = async (id: string) => (await db().select().from(schema.adminRecovery).where(eq(schema.adminRecovery.administratorId, id)))[0];
const sessions = (id: string) => db().select().from(schema.adminSession).where(eq(schema.adminSession.administratorId, id));
const audits = (target: string, action?: string) =>
  db()
    .select()
    .from(schema.adminAudit)
    .where(and(eq(schema.adminAudit.target, target), action ? eq(schema.adminAudit.action, action) : undefined))
    .orderBy(schema.adminAudit.createdAt);

async function apply(name: (typeof command.RECOVERY_COMMANDS)[number], email: string, to: string | null = null) {
  return command.applyRecovery(db(), await command.planRecovery(db(), name, email, to), NOTE);
}
const issue = async (name: 'reset' | 'enable' | 'freeze', email: string) => (await apply(name, email))!.token;

async function completion(token: string) {
  const challenge = await recovery.recoveryChallenge({ token });
  return { challenge, input: { token, password: NEW_PASSWORD, sealedSecret: challenge.sealedSecret, code: await code(challenge.secret) } };
}

const invalid = { code: 'recovery_invalid' };
const snapshot = async (id: string) => JSON.stringify([await read(id), await readRecovery(id), await sessions(id)]);

/** Makes audit rows for one action and target impossible to write while `run` runs. */
async function withFailingAudit(action: string, target: string, run: () => Promise<void>) {
  await db().execute(sql.raw(`
    create or replace function test_refuse_recovery_audit() returns trigger language plpgsql as $$
    begin
      if new.action = '${action}' and new.target = '${target}' then raise exception 'audit refused'; end if;
      return new;
    end $$`));
  await db().execute(sql.raw('create trigger test_refuse_recovery_audit before insert on admin_audit for each row execute function test_refuse_recovery_audit()'));
  try {
    await run();
  } finally {
    await db().execute(sql.raw('drop trigger test_refuse_recovery_audit on admin_audit'));
    await db().execute(sql.raw('drop function test_refuse_recovery_audit()'));
  }
}

/** Runs with `ids` as the only active owners; the other test files' owners come back afterwards. */
async function withOnlyOwners(ids: string[], run: () => Promise<void>) {
  const owners = (await db().select({ id: schema.administrator.id }).from(schema.administrator).where(and(eq(schema.administrator.role, 'owner'), isNull(schema.administrator.disabledAt)))).map((row) => row.id);
  const others = owners.filter((id) => !ids.includes(id));
  if (others.length) await db().update(schema.administrator).set({ disabledAt: new Date() }).where(inArray(schema.administrator.id, others));
  try {
    await run();
  } finally {
    if (others.length) await db().update(schema.administrator).set({ disabledAt: null }).where(inArray(schema.administrator.id, others));
  }
}

/* Most tests come from the same unknown address; start each without the links the last one refused. */
beforeEach(async () => {
  if (TEST_DATABASE_URL) await db().delete(schema.rateBucket).where(sql`${schema.rateBucket.key} like 'admin-recovery:%'`);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describeWithDb('recovery links', () => {
  it('keeps the current sign-in working until the recovery is completed, then replaces it', async () => {
    const person = await account('administrator', { inviteNonce: 'left-over' });
    await admin.openAdminSession(person.id);
    const token = await issue('reset', person.email);

    /* Only a digest is stored, and the link has the 15 minutes the database's clock gave it. */
    const row = (await readRecovery(person.id))!;
    expect(row.tokenDigest).toBe(await recovery.recoveryDigest(token));
    expect(JSON.stringify(row)).not.toContain(token);
    const { rows } = await db().execute<{ minutes: string }>(sql`select extract(epoch from (expires_at - created_at)) / 60 as minutes from admin_recovery where administrator_id = ${person.id}`);
    expect(Number(rows[0]!.minutes)).toBeCloseTo(15, 1);

    const session = await admin.signInAdministrator({ email: person.email, password: OLD_PASSWORD, code: await code(person.secret) });
    expect(await admin.resolveAdminSession(session.token)).not.toBeNull();
    await db().update(schema.administrator).set({ failedAttempts: 5, lockedUntil: new Date(Date.now() + 600_000) }).where(eq(schema.administrator.id, person.id));

    const { challenge, input } = await completion(token);
    expect(challenge).toMatchObject({ email: person.email, kind: 'reset' });
    await recovery.completeRecovery(input);

    expect(await admin.resolveAdminSession(session.token)).toBeNull();
    expect(await sessions(person.id)).toHaveLength(0);
    expect(await readRecovery(person.id)).toBeUndefined();
    expect(await read(person.id)).toMatchObject({ failedAttempts: 0, lockedUntil: null, inviteNonce: null, disabledAt: null, role: 'administrator' });

    const next = new Date(Date.now() + 30_000);
    await expect(admin.signInAdministrator({ email: person.email, password: OLD_PASSWORD, code: await code(person.secret, next) }, next)).rejects.toMatchObject({ code: 'invalid_credentials' });
    /* The code that completed the recovery is used up; the next one signs in. */
    await expect(admin.signInAdministrator({ email: person.email, password: NEW_PASSWORD, code: input.code })).rejects.toMatchObject({ code: 'invalid_credentials' });
    await admin.signInAdministrator({ email: person.email, password: NEW_PASSWORD, code: await code(challenge.secret, next) }, next);

    const [issued] = await audits(person.id, 'admin.recovery.issue');
    const completed = await audits(person.id, 'admin.recovery.complete');
    expect(issued).toMatchObject({ administratorId: null, after: { email: person.email, kind: 'reset', recovery: row.recoveryId, ...NOTE } });
    expect(completed).toHaveLength(1);
    expect(completed[0]).toMatchObject({ administratorId: null, before: { status: 'active' }, after: { status: 'active', recovery: row.recoveryId, sessionsEnded: 2 } });
    const written = JSON.stringify(await audits(person.id));
    for (const secret of [token, row.tokenDigest!, challenge.secret, challenge.sealedSecret, NEW_PASSWORD, OLD_PASSWORD]) expect(written).not.toContain(secret);
  });

  it('clears the sign-in throttle for this account at this address only', async () => {
    const person = await account();
    const ip = `203.0.113.${Math.floor(Math.random() * 250)}`;
    const wrong = (email: string) => admin.signInAdministrator({ email, password: 'not the password', code: '000000', ip });
    for (let i = 0; i < admin.ADMIN_LOGIN_RATE.pair; i += 1) await expect(wrong(person.email)).rejects.toMatchObject({ code: 'invalid_credentials' });
    await expect(wrong(person.email)).rejects.toBeInstanceOf(admin.AdminRateLimitError);
    const { input } = await completion(await issue('reset', person.email));
    const [, address] = await admin.signInRateRules(person.email, ip);
    await recovery.completeRecovery({ ...input, ip });
    await expect(wrong(person.email)).rejects.toMatchObject({ code: 'invalid_credentials' });
    const [bucket] = await db().select().from(schema.rateBucket).where(eq(schema.rateBucket.key, address!.key));
    expect(bucket!.hits).toBeGreaterThan(admin.ADMIN_LOGIN_RATE.pair);
  });

  it('refuses a link that is expired, used, replaced, cancelled or not a link', async () => {
    const person = await account();
    const expired = await completion(await issue('reset', person.email));
    await db().update(schema.adminRecovery).set({ expiresAt: sql`clock_timestamp()` }).where(eq(schema.adminRecovery.administratorId, person.id));
    await expect(recovery.recoveryChallenge({ token: expired.input.token })).rejects.toMatchObject(invalid);
    await expect(recovery.completeRecovery(expired.input)).rejects.toMatchObject(invalid);

    const first = await completion(await issue('reset', person.email));
    const firstId = (await readRecovery(person.id))!.recoveryId;
    const second = await completion(await issue('reset', person.email));
    expect(await db().select().from(schema.adminRecovery).where(eq(schema.adminRecovery.administratorId, person.id))).toHaveLength(1);
    expect((await audits(person.id, 'admin.recovery.issue')).at(-1)!.before).toMatchObject({ replacedRecovery: firstId });
    await expect(recovery.completeRecovery(first.input)).rejects.toMatchObject(invalid);
    /* A secret made for the replaced link does not work with the new one. */
    await expect(recovery.completeRecovery({ ...second.input, sealedSecret: first.input.sealedSecret, code: first.input.code })).rejects.toMatchObject({ code: 'totp' });
    expect((await read(person.id)).passwordHash).toBe(person.passwordHash);

    await recovery.completeRecovery(second.input);
    await expect(recovery.completeRecovery(second.input)).rejects.toMatchObject(invalid);
    await expect(recovery.recoveryChallenge({ token: second.input.token })).rejects.toMatchObject(invalid);

    const cancelled = await issue('reset', person.email);
    await apply('cancel', person.email);
    expect(await readRecovery(person.id)).toBeUndefined();
    await expect(recovery.recoveryChallenge({ token: cancelled })).rejects.toMatchObject(invalid);
    expect(await audits(person.id, 'admin.recovery.cancel')).toHaveLength(1);
    for (const token of ['', 'short', 'x'.repeat(5000), 'A'.repeat(43)]) await expect(recovery.recoveryChallenge({ token })).rejects.toMatchObject(invalid);
  });

  it('lets a wrong password length or code be corrected, without using up the link', async () => {
    const person = await account();
    const { input } = await completion(await issue('reset', person.email));
    await expect(recovery.completeRecovery({ ...input, password: 'short' })).rejects.toMatchObject({ code: 'password' });
    await expect(recovery.completeRecovery({ ...input, password: 'x'.repeat(257) })).rejects.toMatchObject({ code: 'password' });
    await expect(recovery.completeRecovery({ ...input, code: input.code === '000000' ? '111111' : '000000' })).rejects.toMatchObject({ code: 'totp' });
    expect((await read(person.id)).passwordHash).toBe(person.passwordHash);
    await recovery.completeRecovery(input);
  });

  it('completes once when the same link is used twice at the same time', async () => {
    const person = await account();
    const token = await issue('reset', person.email);
    const [a, b] = [await completion(token), await completion(token)];
    const results = await Promise.allSettled([recovery.completeRecovery(a.input), recovery.completeRecovery({ ...b.input, password: `${NEW_PASSWORD} too` })]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: invalid });
    expect(await audits(person.id, 'admin.recovery.complete')).toHaveLength(1);
  });

  it('leaves one working link when two are made at the same time', async () => {
    const person = await account();
    const planned = await command.planRecovery(db(), 'reset', person.email);
    const results = await Promise.allSettled([command.applyRecovery(db(), planned, NOTE), command.applyRecovery(db(), planned, NOTE)]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { message: expect.stringContaining('changed since the preview') } });
    expect(await audits(person.id, 'admin.recovery.issue')).toHaveLength(1);
  });

  it('changes nothing when the audit record cannot be written', async () => {
    await account('owner');
    const person = await account();
    await admin.openAdminSession(person.id);
    const before = await snapshot(person.id);
    await withFailingAudit('admin.recovery.issue', person.id, async () => {
      await expect(issue('reset', person.email)).rejects.toThrow();
      /* Freezing writes its own row first; it goes too. */
      await expect(issue('freeze', person.email)).rejects.toThrow();
    });
    expect(await snapshot(person.id)).toBe(before);
    expect(await audits(person.id)).toHaveLength(0);

    const { input } = await completion(await issue('reset', person.email));
    const issued = await snapshot(person.id);
    await withFailingAudit('admin.recovery.complete', person.id, async () => {
      await expect(recovery.completeRecovery(input)).rejects.toThrow();
    });
    expect(await snapshot(person.id)).toBe(issued);
    /* The link was not used up. */
    await recovery.completeRecovery(input);
  });

  it('refuses a sign-in that was checked against credentials replaced meanwhile', async () => {
    const person = await account();
    const { input } = await completion(await issue('reset', person.email));
    let signIn: Promise<unknown> = Promise.resolve();
    await db().transaction(async (tx) => {
      await tx.select().from(schema.administrator).where(eq(schema.administrator.id, person.id)).for('update');
      /* It reads the account and checks the old password, then waits for this row. */
      signIn = admin.signInAdministrator({ email: person.email, password: OLD_PASSWORD, code: await code(person.secret) }).then(
        () => 'signed in',
        (error: { code?: string }) => error.code,
      );
      await vi.waitFor(
        async () => {
          const { rows } = await db().execute(sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and query ilike 'update "administrator"%'`);
          expect(rows.length).toBeGreaterThan(0);
        },
        { timeout: 10_000, interval: 50 },
      );
      await tx.update(schema.administrator).set({ passwordHash: await admin.hashPassword(NEW_PASSWORD) }).where(eq(schema.administrator.id, person.id));
    });
    expect(await signIn).toBe('invalid_credentials');
    expect(await sessions(person.id)).toHaveLength(0);
    expect((await read(person.id)).failedAttempts).toBe(0);
    await recovery.completeRecovery(input);
  });

  it('signs in with the session and its audit record together', async () => {
    const person = await account();
    const input = { email: person.email, password: OLD_PASSWORD, code: await code(person.secret) };
    await withFailingAudit('admin.login', person.email, async () => {
      await expect(admin.signInAdministrator(input)).rejects.toThrow();
    });
    expect(await sessions(person.id)).toHaveLength(0);
    expect((await read(person.id)).totpLastCounter).toBeNull();
  });
});

describeWithDb('freezing and enabling', () => {
  it('freezes at once, stays frozen when the link expires or is cancelled, and is enabled only by a recovery', async () => {
    await account('owner');
    const person = await account();
    const session = await admin.openAdminSession(person.id);
    const reset = await completion(await issue('reset', person.email));
    const first = await completion(await issue('freeze', person.email));

    expect((await read(person.id)).disabledAt).not.toBeNull();
    expect(await admin.resolveAdminSession(session.token)).toBeNull();
    expect(await sessions(person.id)).toHaveLength(0);
    await expect(recovery.completeRecovery(reset.input)).rejects.toMatchObject(invalid);
    await expect(admin.signInAdministrator({ email: person.email, password: OLD_PASSWORD, code: await code(person.secret) })).rejects.toMatchObject({ code: 'invalid_credentials' });
    const frozenAt = (await readRecovery(person.id))!.frozenAt;
    expect(frozenAt).not.toBeNull();
    const [freeze] = await audits(person.id, 'admin.recovery.freeze');
    expect(freeze).toMatchObject({ administratorId: null, before: { status: 'active' }, after: { status: 'frozen', sessionsEnded: 1, ...NOTE } });

    await db().update(schema.adminRecovery).set({ expiresAt: sql`clock_timestamp()` }).where(eq(schema.adminRecovery.administratorId, person.id));
    await expect(recovery.completeRecovery(first.input)).rejects.toMatchObject(invalid);
    expect((await read(person.id)).disabledAt).not.toBeNull();
    await expect(apply('reset', person.email)).rejects.toThrow('use enable');

    const second = await issue('enable', person.email);
    expect((await readRecovery(person.id))!.frozenAt).toEqual(frozenAt);
    await apply('cancel', person.email);
    await expect(recovery.recoveryChallenge({ token: second })).rejects.toMatchObject(invalid);
    expect((await command.administratorStates(db())).find((state) => state.id === person.id)).toMatchObject({ status: 'frozen', linkExpiresAt: null, linkOpen: false });

    const last = await completion(await issue('enable', person.email));
    expect(last.challenge.kind).toBe('enable');
    await recovery.completeRecovery(last.input);
    expect((await read(person.id)).disabledAt).toBeNull();
    expect(await readRecovery(person.id)).toBeUndefined();
    expect((await audits(person.id, 'admin.recovery.complete'))[0]).toMatchObject({ before: { status: 'frozen' }, after: { status: 'active', kind: 'enable' } });
  });

  it('does not let a reset link enable an account disabled after it was made', async () => {
    const person = await account();
    const { input } = await completion(await issue('reset', person.email));
    await db().update(schema.administrator).set({ disabledAt: new Date() }).where(eq(schema.administrator.id, person.id));
    await expect(recovery.recoveryChallenge({ token: input.token })).rejects.toMatchObject(invalid);
    await expect(recovery.completeRecovery(input)).rejects.toMatchObject(invalid);
    expect((await read(person.id)).disabledAt).not.toBeNull();
  });

  it('enables a disabled account only once its recovery is completed', async () => {
    const person = await account('administrator', { disabledAt: new Date() });
    const { input } = await completion(await issue('enable', person.email));
    expect(await read(person.id)).toMatchObject({ passwordHash: person.passwordHash, disabledAt: person.disabledAt });
    await recovery.completeRecovery(input);
    expect((await read(person.id)).disabledAt).toBeNull();
    expect((await audits(person.id, 'admin.recovery.complete'))[0]!.before).toMatchObject({ status: 'disabled' });
  });

  it('ends frozen, or recovered with the freeze refused, when both happen at once', async () => {
    await account('owner');
    const person = await account();
    const { input } = await completion(await issue('reset', person.email));
    const planned = await command.planRecovery(db(), 'freeze', person.email);
    const [completed, frozen] = await Promise.allSettled([recovery.completeRecovery(input), command.applyRecovery(db(), planned, NOTE)]);
    expect([completed.status, frozen.status].sort()).toEqual(['fulfilled', 'rejected']);
    const row = await read(person.id);
    expect(row.disabledAt === null).toBe(completed.status === 'fulfilled');
    expect(row.passwordHash === person.passwordHash).toBe(frozen.status === 'fulfilled');
  });

  it('refuses commands that do not fit the account', async () => {
    const active = await account();
    const invited = await account('administrator', { passwordHash: '', totpSecretCipher: '' });
    const disabled = await account('administrator', { disabledAt: new Date() });
    await expect(apply('enable', active.email)).rejects.toThrow('not disabled');
    await expect(apply('cancel', active.email)).rejects.toThrow('no recovery link');
    await expect(apply('reset', invited.email)).rejects.toThrow('not been activated');
    await expect(apply('freeze', invited.email)).rejects.toThrow('only an active account');
    await expect(apply('reset', disabled.email)).rejects.toThrow('use enable');
    await expect(apply('reset', 'nobody@example.test')).rejects.toThrow('no administrator');
  });
});

describeWithDb('the owner', () => {
  it('never freezes the last active owner, even when two are frozen at once', async () => {
    const [one, two] = [await account('owner'), await account('owner')];
    await withOnlyOwners([one.id, two.id], async () => {
      const plans = [await command.planRecovery(db(), 'freeze', one.email), await command.planRecovery(db(), 'freeze', two.email)];
      const results = await Promise.allSettled(plans.map((planned) => command.applyRecovery(db(), planned, NOTE)));
      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { message: expect.stringContaining('always be an active owner') } });
      const left = (await read(one.id)).disabledAt ? two : one;
      const before = await snapshot(left.id);
      await expect(apply('freeze', left.email)).rejects.toThrow('always be an active owner');
      expect(await snapshot(left.id)).toBe(before);
      /* An owner who was only invited does not count. */
      await account('owner', { passwordHash: '', totpSecretCipher: '' });
      await expect(apply('freeze', left.email)).rejects.toThrow('always be an active owner');
    });
  });

  it("recovers the only owner normally, keeping their role", async () => {
    const owner = await account('owner');
    await withOnlyOwners([owner.id], async () => {
      const { input } = await completion(await issue('reset', owner.email));
      expect((await read(owner.id)).disabledAt).toBeNull();
      await recovery.completeRecovery(input);
      expect(await read(owner.id)).toMatchObject({ role: 'owner', disabledAt: null });
    });
  });

  it('transfers ownership to an active administrator, ending both sessions and links', async () => {
    const owner = await account('owner');
    const next = await account();
    await withOnlyOwners([owner.id], async () => {
      await admin.openAdminSession(owner.id);
      await admin.openAdminSession(next.id);
      const links = [await issue('reset', owner.email), await issue('reset', next.email)];
      expect(await apply('transfer', owner.email, next.email)).toBeNull();

      expect(await read(owner.id)).toMatchObject({ role: 'administrator', disabledAt: null, passwordHash: owner.passwordHash });
      expect(await read(next.id)).toMatchObject({ role: 'owner', disabledAt: null, passwordHash: next.passwordHash });
      expect([...(await sessions(owner.id)), ...(await sessions(next.id))]).toHaveLength(0);
      for (const token of links) await expect(recovery.recoveryChallenge({ token })).rejects.toMatchObject(invalid);
      const [row] = await audits(next.id, 'admin.recovery.transfer');
      expect(row).toMatchObject({ administratorId: null, before: { owner: owner.email }, after: { previousOwner: owner.email, role: 'owner', sessionsEnded: 2, ...NOTE } });
      expect((row!.after as { cancelledRecoveries: string[] }).cancelledRecoveries).toHaveLength(2);

      /* The former owner can now be frozen. */
      await issue('freeze', owner.email);
      expect((await read(owner.id)).disabledAt).not.toBeNull();
    });
  });

  it('refuses a transfer to anyone who cannot be the owner, and rolls back if it cannot be recorded', async () => {
    const owner = await account('owner');
    const other = await account('owner');
    const next = await account();
    const invited = await account('administrator', { passwordHash: '', totpSecretCipher: '' });
    const disabled = await account('administrator', { disabledAt: new Date() });
    for (const to of [invited, disabled]) await expect(apply('transfer', owner.email, to.email)).rejects.toThrow('must be an active administrator');
    for (const to of [owner, other]) await expect(apply('transfer', owner.email, to.email)).rejects.toThrow('already an owner');
    await expect(apply('transfer', next.email, owner.email)).rejects.toThrow('not an owner');

    await admin.openAdminSession(owner.id);
    const before = [await snapshot(owner.id), await snapshot(next.id)];
    await withFailingAudit('admin.recovery.transfer', next.id, async () => {
      await expect(apply('transfer', owner.email, next.email)).rejects.toThrow();
    });
    expect([await snapshot(owner.id), await snapshot(next.id)]).toEqual(before);
  });

  it('refuses a transfer when the recipient was disabled after the preview', async () => {
    const owner = await account('owner');
    const next = await account();
    const planned = await command.planRecovery(db(), 'transfer', owner.email, next.email);
    await db().update(schema.administrator).set({ disabledAt: new Date() }).where(eq(schema.administrator.id, next.id));
    await expect(command.applyRecovery(db(), planned, NOTE)).rejects.toThrow('must be an active administrator');
    expect((await read(owner.id)).role).toBe('owner');
  });
});

describeWithDb('the command', () => {
  const URL_TYPED = 'postgres://someone:hunter2secret@localhost:5999/practice';
  const TARGET = 'localhost:5999/practice';
  const SITE = '--site=http://localhost:3000';

  function scripted(answers: string[]) {
    const printed: string[] = [];
    const asked: string[] = [];
    const answer = async (question: string) => {
      asked.push(question);
      return answers.shift() ?? '';
    };
    return { printed, asked, terminal: { print: (line: string) => void printed.push(line), ask: answer, askHidden: answer } };
  }
  const run = async (args: string[], answers: string[] = []) => {
    const io = scripted([URL_TYPED, ...answers]);
    const close = vi.fn(async () => undefined);
    const exit = await command.runRecoveryCommand(args, io.terminal, async () => ({ database: db(), close }));
    const output = io.printed.join('\n');
    expect(output).not.toContain('hunter2secret');
    expect(output).not.toContain(URL_TYPED);
    return { exit, output, printed: io.printed, asked: io.asked, close };
  };

  it('previews without asking to confirm or changing anything', async () => {
    await account('owner');
    const person = await account();
    for (const name of ['reset', 'freeze']) {
      const before = await snapshot(person.id);
      const result = await run([name, `--account=${person.email}`, SITE]);
      expect(result).toMatchObject({ exit: 0 });
      expect(result.output).toContain(`database: ${TARGET}`);
      expect(result.output).toContain(`${person.email} (Made-up): administrator, active`);
      expect(result.output).toContain('preview only: nothing was changed');
      expect(result.output).not.toContain('/admin/recover#');
      expect(result.asked).toHaveLength(1);
      expect(result.close).toHaveBeenCalledOnce();
      expect(await snapshot(person.id)).toBe(before);
      expect(await audits(person.id)).toHaveLength(0);
    }
  });

  it('changes nothing until the database and account are typed, then shows the link once', async () => {
    const person = await account();
    const args = ['reset', `--account=${person.email.toUpperCase()}`, SITE, '--apply'];
    const refused = [
      [],
      ['localhost:5999/other', person.email, NOTE.operator, NOTE.reason],
      [TARGET, 'someone@example.test', NOTE.operator, NOTE.reason],
      [TARGET, person.email, '', NOTE.reason],
      [TARGET, person.email, NOTE.operator, 'short'],
      [TARGET, person.email, NOTE.operator, 'see https://example.com/admin/recover'],
      [TARGET, person.email, NOTE.operator, 'the password is hunter2secret'],
      [TARGET, person.email, NOTE.operator, `the secret is ${randomTotpSecret()}`],
    ];
    for (const answers of refused) {
      const result = await run(args, answers);
      expect(result).toMatchObject({ exit: 1 });
      expect(result.output).toContain('refused: ');
      expect(result.output).not.toContain('/admin/recover#');
    }
    expect(await readRecovery(person.id)).toBeUndefined();
    expect(await audits(person.id)).toHaveLength(0);

    const done = await run(args, [TARGET, person.email, NOTE.operator, NOTE.reason]);
    expect(done.exit).toBe(0);
    const links = done.printed.filter((line) => line.startsWith('http://localhost:3000/admin/recover#'));
    expect(links).toHaveLength(1);
    const token = links[0]!.split('#')[1]!;
    expect(done.output.split(token)).toHaveLength(2);
    expect(await recovery.recoveryChallenge({ token })).toMatchObject({ email: person.email });
    expect((await run(['status'])).output).toMatch(new RegExp(`${person.email}.*recovery link open until`));
  });

  it('refuses when the account changes between the preview and the confirmation', async () => {
    const person = await account();
    const io = scripted([URL_TYPED, TARGET, person.email, NOTE.operator]);
    const ask = async (question: string) => {
      if (!question.startsWith('Reason')) return io.terminal.ask(question);
      await issue('reset', person.email);
      return NOTE.reason;
    };
    expect(await command.runRecoveryCommand(['reset', `--account=${person.email}`, SITE, '--apply'], { ...io.terminal, ask }, async () => ({ database: db(), close: async () => undefined }))).toBe(1);
    expect(io.printed.join('\n')).toContain('changed since the preview');
    expect(await audits(person.id, 'admin.recovery.issue')).toHaveLength(1);
  });

  it("asks for both accounts before a transfer", async () => {
    const owner = await account('owner');
    const next = await account();
    const args = ['transfer', `--account=${owner.email}`, `--to=${next.email}`, '--apply'];
    expect((await run(args, [TARGET, owner.email, owner.email, NOTE.operator, NOTE.reason])).output).toContain('the new owner does not match');
    expect((await read(next.id)).role).toBe('administrator');
    const done = await run(args, [TARGET, owner.email, next.email, NOTE.operator, NOTE.reason]);
    expect(done.output).toContain('transfer: done');
    expect(done.output).not.toContain('#');
    expect((await read(next.id)).role).toBe('owner');
  });

  it('prints no error text, and says when the result is not known', async () => {
    const io = scripted([URL_TYPED]);
    expect(
      await command.runRecoveryCommand(['status'], io.terminal, async () => {
        throw new Error(`could not reach ${URL_TYPED}`);
      }),
    ).toBe(1);
    expect(io.printed.join('\n')).toBe(`database: ${TARGET}\nfailed: could not connect to the database`);

    const person = await account();
    await withFailingAudit('admin.recovery.issue', person.id, async () => {
      const result = await run(['reset', `--account=${person.email}`, SITE, '--apply'], [TARGET, person.email, NOTE.operator, NOTE.reason]);
      expect(result.exit).toBe(1);
      expect(result.output).toContain('failed: the database command did not finish (P0001)');
      expect(result.output).toContain('may or may not have been made');
      expect(result.output).not.toMatch(/audit refused|insert into|admin\/recover#/);
    });
  });
});

describeWithDb('the routes', () => {
  const call = (route: { POST: (request: InstanceType<typeof NextRequest>) => Promise<Response> }, body: unknown, headers: Record<string, string> = {}) =>
    route.POST(
      new NextRequest('http://localhost:3000/api/admin/auth/recover', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', host: 'localhost:3000', 'x-real-ip': '198.51.100.7', ...headers },
        body: JSON.stringify(body),
      }),
    );

  it('work without a session, are never cached, and sign nobody in', async () => {
    const person = await account();
    const token = await issue('reset', person.email);
    expect((await call(openRoute, { token }, { origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await call(completeRoute, { token }, { origin: 'https://elsewhere.example' })).status).toBe(403);

    const opened = await call(openRoute, { token });
    expect(opened.status).toBe(200);
    expect(opened.headers.get('cache-control')).toBe('no-store');
    const challenge = (await opened.json()) as { email: string; secret: string; sealedSecret: string; qr: string };
    expect(challenge.email).toBe(person.email);
    expect(challenge.qr).toMatch(/^data:image\/png;base64,/);
    expect(JSON.stringify(challenge)).not.toContain(token);

    const done = await call(completeRoute, { token, password: NEW_PASSWORD, sealedSecret: challenge.sealedSecret, code: await code(challenge.secret) });
    expect(done.status).toBe(200);
    expect(done.headers.get('cache-control')).toBe('no-store');
    expect(done.headers.get('set-cookie')).toMatch(/re0_admin=;.*Max-Age=0/i);
    expect(await sessions(person.id)).toHaveLength(0);
    const again = await call(completeRoute, { token, password: NEW_PASSWORD, sealedSecret: challenge.sealedSecret, code: '000000' });
    expect([again.status, await again.json()]).toEqual([422, { error: 'recovery_invalid' }]);
  });

  it('limit links that open nothing, per address, without counting ones that do', async () => {
    const person = await account();
    const token = await issue('reset', person.email);
    const from = { 'x-real-ip': `192.0.2.${Math.floor(Math.random() * 250)}` };
    for (let i = 0; i < recovery.RECOVERY_RATE.address + 2; i += 1) expect((await call(openRoute, { token }, from)).status).toBe(200);
    for (let i = 0; i < recovery.RECOVERY_RATE.address; i += 1) expect((await call(openRoute, { token: 'B'.repeat(43) }, from)).status).toBe(422);
    const limited = await call(openRoute, { token }, from);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await call(openRoute, { token }, { 'x-real-ip': '192.0.2.251' })).status).toBe(200);
  });

  it('log an unexpected failure by name only', async () => {
    const person = await account();
    const { input } = await completion(await issue('reset', person.email));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await withFailingAudit('admin.recovery.complete', person.id, async () => {
      const response = await call(completeRoute, input);
      expect([response.status, await response.json()]).toEqual([500, { error: 'unavailable' }]);
    });
    expect(logged).toHaveBeenCalledOnce();
    expect(logged.mock.calls[0]).toHaveLength(1);
    expect(logged.mock.calls[0]![0]).toMatch(/^admin recovery: unexpected \w+$/);
  });
});

describeWithDb('the console notice', () => {
  it('shows recovery steps from the past 7 days to every administrator, and no operator or reason', async () => {
    const reader = await consoleAdministrator();
    const person = await account();
    await issue('reset', person.email);
    await apply('cancel', person.email);
    const notices = await recovery.recentRecoveries(reader);
    expect(notices.length).toBeLessThanOrEqual(5);
    expect(notices.slice(0, 2)).toMatchObject([
      { action: 'admin.recovery.cancel', email: person.email },
      { action: 'admin.recovery.issue', email: person.email },
    ]);
    expect(JSON.stringify(notices)).not.toMatch(/Test Operator|practice/);

    const day = 24 * 60 * 60 * 1000;
    expect((await recovery.recentRecoveries(reader, new Date(Date.now() + 7 * day - 60_000))).map((notice) => notice.email)).toContain(person.email);
    expect((await recovery.recentRecoveries(reader, new Date(Date.now() + 7 * day + 60_000))).map((notice) => notice.email)).not.toContain(person.email);
    await expect(recovery.recentRecoveries({ ...reader, disabledAt: new Date() })).rejects.toMatchObject({ code: 'unauthorized' });
  });
});

describeWithDb('the administrator table', () => {
  it('keeps every row through a recovery, so first-time registration stays closed', async () => {
    const before = await db().select({ id: schema.administrator.id }).from(schema.administrator).where(ne(schema.administrator.email, ''));
    const person = await account();
    await account('owner');
    const { input } = await completion(await issue('freeze', person.email));
    expect(await admin.hasAdministrator()).toBe(true);
    await recovery.completeRecovery(input);
    const after = new Set((await db().select({ id: schema.administrator.id }).from(schema.administrator)).map((row) => row.id));
    for (const { id } of before) expect(after.has(id)).toBe(true);
    expect(after.has(person.id)).toBe(true);
  });
});
