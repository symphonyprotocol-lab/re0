/**
 * Recovery together with the rest of the console's sign-in: a session that a
 * recovery, freeze or transfer ended stays ended, whatever was already in
 * progress, and the identity switch (lib/services/kyc-availability.ts) goes
 * by the owner as they are now. Every account is made up, and every session
 * is opened by the service.
 */
import { eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { account, apply, code, completion, issue, NEW_PASSWORD, NOTE, OLD_PASSWORD } from '../fixtures/recovery';
import { ADMIN_SESSION_IDLE_MS, ADMIN_SESSION_LIFETIME_MS, ADMIN_SESSION_TOUCH_MS } from '@/lib/constants';

const jar = vi.hoisted(() => ({ token: '' }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (jar.token ? { value: jar.token } : undefined) }), headers: async () => new Headers() }));

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { db, schema } = await import('@/lib/infra/db');
const admin = await import('@/lib/services/admin');
const administrators = await import('@/lib/services/admin-administrators');
const availability = await import('@/lib/services/kyc-availability');
const recovery = await import('@/lib/services/admin-recovery');
const command = await import('../../scripts/admin-recovery');
const switchRoute = await import('@/app/api/admin/kyc-settings/route');

type Account = Awaited<ReturnType<typeof account>>;
type Tx = Parameters<Parameters<ReturnType<typeof db>['transaction']>[0]>[0];

const read = async (id: string) => (await db().select().from(schema.administrator).where(eq(schema.administrator.id, id)))[0]!;
const sessions = (id: string) => db().select().from(schema.adminSession).where(eq(schema.adminSession.administratorId, id));
const outcome = <T>(promise: Promise<T>) => promise.then(
  (value) => ({ ok: true as const, value }),
  (error: { code?: string; message?: string }) => ({ ok: false as const, code: error.code, message: error.message }),
);

/** Until `count` statements wait for a lock. */
async function waiting(count: number) {
  await vi.waitFor(
    async () => {
      const { rows } = await db().execute<{ n: number }>(sql`select count(distinct pid)::int as n from pg_locks where not granted`);
      expect(Number(rows[0]!.n)).toBe(count);
    },
    { timeout: 8_000, interval: 25 },
  );
}

/** Takes locks in a transaction of its own, runs `steps` while they are held, then lets them go. */
async function whileHolding(hold: (tx: Tx) => Promise<unknown>, steps: () => Promise<void>) {
  await db().transaction(async (tx) => {
    await hold(tx);
    await steps();
  });
}

const ENDINGS = ['recovery', 'freeze', 'transfer away', 'transfer to'] as const;
type Ending = (typeof ENDINGS)[number];

/** Someone who can be ended that way, and the step that does it, ready to run. */
async function ending(kind: Ending): Promise<{ person: Account; end: () => Promise<unknown> }> {
  const owner = await account('owner');
  const person = await account();
  if (kind === 'recovery') {
    const { input } = await completion(await issue('reset', person.email));
    return { person, end: () => recovery.completeRecovery(input) };
  }
  if (kind === 'freeze') {
    const planned = await command.planRecovery(db(), 'freeze', person.email);
    return { person, end: () => command.applyRecovery(db(), planned, NOTE) };
  }
  const planned = await command.planRecovery(db(), 'transfer', owner.email, person.email);
  return { person: kind === 'transfer to' ? person : owner, end: () => command.applyRecovery(db(), planned, NOTE) };
}

beforeEach(async () => {
  jar.token = '';
  if (!TEST_DATABASE_URL) return;
  await db().delete(schema.kycSettings);
  await db().delete(schema.rateBucket).where(sql`${schema.rateBucket.key} like 'admin-recovery:%' or ${schema.rateBucket.key} like 'admin-login:%'`);
});

afterAll(async () => {
  if (TEST_DATABASE_URL) await db().delete(schema.kycSettings);
});

describeWithDb('sessions that were ended', () => {
  it('starts a new session with its activity time, inside the 30-minute and 8-hour limits', async () => {
    const person = await account();
    const now = new Date();
    const { token, expiresAt } = await admin.signInAdministrator({ email: person.email, password: OLD_PASSWORD, code: await code(person.secret, now) }, now);
    const [row] = await sessions(person.id);
    expect(row).toMatchObject({ lastSeenAt: now, expiresAt });
    expect(expiresAt.getTime()).toBe(now.getTime() + ADMIN_SESSION_LIFETIME_MS);
    expect(await admin.resolveAdminSession(token, new Date(now.getTime() + ADMIN_SESSION_IDLE_MS - 1))).not.toBeNull();
    expect(await admin.resolveAdminSession(token, new Date(now.getTime() + ADMIN_SESSION_IDLE_MS), { activity: true })).toBeNull();
    expect((await sessions(person.id))[0]!.lastSeenAt).toEqual(now);
  });

  for (const kind of ENDINGS) {
    for (const first of ['activity', 'ending'] as const) {
      it(`${kind}: stay ended when ${first === 'activity' ? 'an activity update runs just before' : 'an activity update was waiting'}`, async () => {
        const { person, end } = await ending(kind);
        /* Old enough for a request to update its activity. */
        const opened = new Date(Date.now() - 2 * ADMIN_SESSION_TOUCH_MS);
        const { token } = await admin.openAdminSession(person.id, opened);
        const touch = () => outcome(admin.resolveAdminSession(token, new Date(), { activity: true }));
        const steps = first === 'activity' ? [touch, () => outcome(end())] : [() => outcome(end()), touch];
        const running: Promise<unknown>[] = [];
        /* Both wait for this session's row, in that order. */
        await whileHolding(
          (tx) => tx.select().from(schema.adminSession).where(eq(schema.adminSession.administratorId, person.id)).for('update'),
          async () => {
            for (const [index, step] of steps.entries()) {
              running.push(step());
              await waiting(index + 1);
            }
          },
        );
        const results = await Promise.all(running);
        /* The request had passed its check, so it may finish; the session is gone either way. */
        for (const result of results) expect(result).toMatchObject({ ok: true });
        expect(await sessions(person.id)).toHaveLength(0);
        for (const activity of [false, true]) expect(await admin.resolveAdminSession(token, new Date(), { activity })).toBeNull();
        expect(await sessions(person.id)).toHaveLength(0);
        /* Ended, not idle: the sign-in page says nothing about inactivity. */
        expect(await admin.adminSessionIdledOut(token, new Date(Date.now() + ADMIN_SESSION_IDLE_MS))).toBe(false);
      });
    }
  }

  it('does not bring an idle session back with a recovery', async () => {
    const person = await account();
    const { token } = await admin.openAdminSession(person.id, new Date(Date.now() - ADMIN_SESSION_IDLE_MS));
    const { input } = await completion(await issue('reset', person.email));
    expect(await admin.resolveAdminSession(token, new Date(), { activity: true })).toBeNull();
    await recovery.completeRecovery(input);
    expect(await admin.resolveAdminSession(token, new Date(), { activity: true })).toBeNull();
    expect(await sessions(person.id)).toHaveLength(0);
  });

  it('refuses a sign-in that was waiting when a freeze or recovery finished', async () => {
    for (const kind of ['freeze', 'recovery'] as const) {
      const { person, end } = await ending(kind);
      await admin.openAdminSession(person.id);
      const running: Promise<unknown>[] = [];
      /* The ending holds the account while it waits for the session; the sign-in has checked the old password and waits for the account. */
      await whileHolding(
        (tx) => tx.select().from(schema.adminSession).where(eq(schema.adminSession.administratorId, person.id)).for('update'),
        async () => {
          running.push(outcome(end()));
          await waiting(1);
          running.push(outcome(admin.signInAdministrator({ email: person.email, password: OLD_PASSWORD, code: await code(person.secret) })));
          await waiting(2);
        },
      );
      expect(await Promise.all(running)).toMatchObject([{ ok: true }, { ok: false, code: 'invalid_credentials' }]);
      expect(await sessions(person.id)).toHaveLength(0);
    }
  });

  it('opens no session for an enrolment once the account was frozen or recovered, and ends one opened first', async () => {
    const owner = await account('owner');
    const enrol = async () => {
      const { id, token } = await administrators.inviteAdministrator(owner.id, { name: 'Invitee', email: `${uniqueName('invitee').toLowerCase()}@example.test` });
      const challenge = (await administrators.enrolmentChallenge(token))!;
      return administrators.acceptInvite({ token, password: OLD_PASSWORD, sealedSecret: challenge.sealedSecret, code: await code(challenge.secret) }).then((enrolled) => {
        expect(enrolled).toMatchObject({ id, inviteNonce: null });
        return enrolled;
      });
    };
    const enrolments = async (id: string) =>
      (await db().select().from(schema.adminAudit).where(eq(schema.adminAudit.target, id))).filter((row) => row.action === 'admin.enrol');

    const frozen = await enrol();
    await issue('freeze', frozen.email);
    await expect(admin.openSessionFor(frozen)).rejects.toMatchObject({ code: 'stale' });
    expect(await sessions(frozen.id)).toHaveLength(0);

    const recovered = await enrol();
    await recovery.completeRecovery((await completion(await issue('reset', recovered.email))).input);
    await expect(admin.openSessionFor(recovered)).rejects.toMatchObject({ code: 'stale' });
    expect(await sessions(recovered.id)).toHaveLength(0);
    /* Each enrolment kept its own record. */
    for (const person of [frozen, recovered]) expect(await enrolments(person.id)).toHaveLength(1);

    const first = await enrol();
    const now = new Date();
    const { token } = await admin.openSessionFor(first, now);
    expect((await sessions(first.id))[0]!.lastSeenAt).toEqual(now);
    await issue('freeze', first.email);
    expect(await admin.resolveAdminSession(token)).toBeNull();
    expect(await sessions(first.id)).toHaveLength(0);
  });

  it('clears an enrolment link with the recovery, so the old link opens nothing', async () => {
    const owner = await account('owner');
    const { id, token } = await administrators.inviteAdministrator(owner.id, { name: 'Invitee', email: `${uniqueName('invitee').toLowerCase()}@example.test` });
    await administrators.disableAdministrator(owner.id, id);
    const { email } = await read(id);
    await recovery.completeRecovery((await completion(await issue('enable', email))).input);
    expect(await read(id)).toMatchObject({ inviteNonce: null, disabledAt: null });
    expect(await administrators.enrolmentChallenge(token)).toBeNull();
    await expect(administrators.reissueInvite(owner.id, id)).rejects.toMatchObject({ code: 'stale' });
  });
});

describeWithDb('the identity switch', () => {
  const isOpen = async () => (await availability.kycAvailability()).open;
  const open = async (administratorId: string) => availability.saveKycAvailability(administratorId, { open: true, revision: (await availability.kycAvailability()).revision });
  const records = (id: string) => db().select().from(schema.adminAudit).where(eq(schema.adminAudit.administratorId, id)).then((rows) => rows.filter((row) => row.action === 'kyc.availability.update'));

  async function put(token: string): Promise<[number, unknown]> {
    jar.token = token;
    const response = await switchRoute.PUT(
      new NextRequest('http://localhost:3000/api/admin/kyc-settings', {
        method: 'PUT',
        headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
        body: JSON.stringify({ open: true, revision: (await availability.kycAvailability()).revision }),
      }),
    );
    return [response.status, ((await response.json()) as { error?: unknown }).error];
  }

  it('cannot be opened with a session a recovery, freeze or transfer ended', async () => {
    for (const kind of ['reset', 'freeze', 'transfer'] as const) {
      const other = await account('owner');
      const owner = await account('owner');
      const next = await account();
      const { token } = await admin.openAdminSession(owner.id);
      if (kind === 'reset') await recovery.completeRecovery((await completion(await issue('reset', owner.email))).input);
      else if (kind === 'freeze') await issue('freeze', owner.email);
      else await apply('transfer', owner.email, next.email);
      expect(await put(token), kind).toEqual([401, 'unauthorized']);
      expect(await isOpen()).toBe(false);
      expect(await records(owner.id)).toHaveLength(0);
      expect((await read(other.id)).disabledAt).toBeNull();
    }
  });

  it('goes by the role now: refused to the former owner signed in again, open to the new one', async () => {
    const owner = await account('owner');
    const next = await account();
    /* A request that had already passed its session check holds the role as it was. */
    const passed = (await admin.resolveAdminSession((await admin.openAdminSession(owner.id)).token))!;
    expect(passed.role).toBe('owner');
    await apply('transfer', owner.email, next.email);
    await expect(open(passed.id)).rejects.toMatchObject({ code: 'owner_only' });

    const former = await admin.signInAdministrator({ email: owner.email, password: OLD_PASSWORD, code: await code(owner.secret) });
    expect(await put(former.token)).toEqual([403, 'owner_only']);
    expect(await isOpen()).toBe(false);
    const current = await admin.signInAdministrator({ email: next.email, password: OLD_PASSWORD, code: await code(next.secret) });
    expect(await put(current.token)).toEqual([200, undefined]);
    expect(await isOpen()).toBe(true);
    expect([await records(owner.id), await records(next.id)].map((rows) => rows.length)).toEqual([0, 1]);
  });

  it('stays with an owner after their recovery, through a new sign-in only', async () => {
    const owner = await account('owner');
    const before = await admin.openAdminSession(owner.id);
    const { input, challenge } = await completion(await issue('reset', owner.email));
    await recovery.completeRecovery(input);
    expect(await put(before.token)).toEqual([401, 'unauthorized']);
    const next = new Date(Date.now() + 30_000);
    const after = await admin.signInAdministrator({ email: owner.email, password: NEW_PASSWORD, code: await code(challenge.secret, next) }, next);
    expect(await put(after.token)).toEqual([200, undefined]);
  });

  for (const kind of ['transfer', 'freeze'] as const) {
    const planned = async () => {
      await account('owner');
      const owner = await account('owner');
      const next = await account();
      return { owner, plan: kind === 'transfer' ? await command.planRecovery(db(), 'transfer', owner.email, next.email) : await command.planRecovery(db(), 'freeze', owner.email) };
    };

    it(`a save in progress finishes before a ${kind}`, async () => {
      const { owner, plan } = await planned();
      const running: Promise<unknown>[] = [];
      /* The save holds the owner's row and waits for the switch; the command waits for the row. */
      await whileHolding(
        (tx) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('settings:kyc_availability'))`),
        async () => {
          running.push(outcome(open(owner.id)));
          await waiting(1);
          running.push(outcome(command.applyRecovery(db(), plan, NOTE)));
          await waiting(2);
        },
      );
      expect(await Promise.all(running)).toMatchObject([{ ok: true }, { ok: true }]);
      expect(await isOpen()).toBe(true);
      expect(await records(owner.id)).toHaveLength(1);
    });

    it(`a save waiting for a ${kind} is refused`, async () => {
      const { owner, plan } = await planned();
      await admin.openAdminSession(owner.id);
      const running: Promise<unknown>[] = [];
      /* The command holds the owner's row and waits for the session; the save waits for the row. */
      await whileHolding(
        (tx) => tx.select().from(schema.adminSession).where(eq(schema.adminSession.administratorId, owner.id)).for('update'),
        async () => {
          running.push(outcome(command.applyRecovery(db(), plan, NOTE)));
          await waiting(1);
          running.push(outcome(open(owner.id)));
          await waiting(2);
        },
      );
      expect(await Promise.all(running)).toMatchObject([{ ok: true }, { ok: false, code: kind === 'transfer' ? 'owner_only' : 'unauthorized' }]);
      expect(await isOpen()).toBe(false);
      expect(await records(owner.id)).toHaveLength(0);
    });
  }

  it('never deadlocks with transfers, and only the owner of the moment opens it', async () => {
    let owner = await account('owner');
    let next = await account();
    for (let round = 0; round < 10; round += 1) {
      await db().delete(schema.kycSettings);
      const plan = await command.planRecovery(db(), 'transfer', owner.email, next.email);
      const results = await Promise.all([outcome(open(owner.id)), outcome(command.applyRecovery(db(), plan, NOTE)), outcome(open(next.id)), outcome(open(owner.id))]);
      expect(results[1]).toMatchObject({ ok: true });
      /* Refused by role or by the other save, never by the database (a deadlock or a lock timeout). */
      for (const result of results) if (!result.ok) expect(['owner_only', 'pricing_conflict']).toContain(result.code);
      [owner, next] = [next, owner];
      expect([(await read(owner.id)).role, (await read(next.id)).role]).toEqual(['owner', 'administrator']);
    }
  });
});
