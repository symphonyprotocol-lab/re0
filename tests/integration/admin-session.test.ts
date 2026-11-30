/**
 * Console sessions end after 30 minutes without activity and never outlive
 * 8 hours. Console pages and API calls count as activity; polling, the
 * sign-in page and public media do not.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { TEST_DATABASE_URL, uniqueName } from './setup';

const state = vi.hoisted(() => ({ token: '' }));
vi.mock('next/headers', async () => {
  const { ADMIN_SESSION_COOKIE } = await import('@/lib/http/cookies');
  return {
    cookies: async () => ({ get: (name: string) => (name === ADMIN_SESSION_COOKIE && state.token ? { value: state.token } : undefined) }),
    headers: async () => new Headers(),
  };
});

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const admin = await import('@/lib/services/admin');
const http = await import('@/lib/http/admin');
const { GET: pollReembed } = await import('@/app/api/admin/models/reembed/route');
const { db, schema } = await import('@/lib/infra/db');

const MINUTE = 60_000;

describeWithDb('console session expiry', () => {
  let administratorId = '';
  const start = new Date('2030-01-01T00:00:00Z');
  const at = (ms: number) => new Date(start.getTime() + ms);
  const lastSeen = async (token: string) => {
    const [row] = await db().select().from(schema.adminSession).where(eq(schema.adminSession.id, await admin.adminSessionHash(token)));
    return row!.lastSeenAt.getTime();
  };
  const use = (token: string, when: Date) => admin.resolveAdminSession(token, when, { activity: true });

  beforeAll(async () => {
    const [row] = await db()
      .insert(schema.administrator)
      .values({ name: 'Idle', email: `${uniqueName('idle')}@example.test`, passwordHash: 'x', totpSecretCipher: 'x' })
      .returning({ id: schema.administrator.id });
    administratorId = row!.id;
  });
  beforeEach(() => {
    state.token = '';
  });

  it('ends after 30 minutes without activity, for good, and says why', async () => {
    const { token } = await admin.openAdminSession(administratorId, start);
    expect((await admin.resolveAdminSession(token, at(30 * MINUTE - 1)))?.id).toBe(administratorId);
    expect(await admin.adminSessionIdledOut(token, at(30 * MINUTE - 1))).toBe(false);

    expect(await use(token, at(30 * MINUTE))).toBeNull();
    expect(await admin.adminSessionIdledOut(token, at(30 * MINUTE))).toBe(true);
    /* The refused request did not revive it. */
    expect(await lastSeen(token)).toBe(start.getTime());
    expect(await use(token, at(31 * MINUTE))).toBeNull();
  });

  it('counts 30 minutes from the last activity, not from sign-in', async () => {
    const { token } = await admin.openAdminSession(administratorId, start);
    expect(await use(token, at(20 * MINUTE))).not.toBeNull();
    expect(await admin.resolveAdminSession(token, at(50 * MINUTE - 1))).not.toBeNull();
    expect(await admin.resolveAdminSession(token, at(50 * MINUTE))).toBeNull();
  });

  it('writes activity at most once a minute, and only when asked to', async () => {
    const { token } = await admin.openAdminSession(administratorId, start);
    await use(token, at(MINUTE - 1));
    expect(await lastSeen(token)).toBe(start.getTime());
    await admin.resolveAdminSession(token, at(5 * MINUTE));
    expect(await lastSeen(token)).toBe(start.getTime());
    await Promise.all([use(token, at(MINUTE)), use(token, at(MINUTE))]);
    expect(await lastSeen(token)).toBe(at(MINUTE).getTime());
  });

  it('ends at 8 hours however active, and that is not an idle expiry', async () => {
    const { token, expiresAt } = await admin.openAdminSession(administratorId, start);
    const cap = 8 * 60 * MINUTE;
    expect(expiresAt).toEqual(at(cap));
    for (let t = 20 * MINUTE; t < cap; t += 20 * MINUTE) expect(await use(token, at(t))).not.toBeNull();
    expect(await use(token, at(cap - 1))).not.toBeNull();
    expect(await use(token, at(cap))).toBeNull();
    expect(await admin.adminSessionIdledOut(token, at(cap))).toBe(false);
    const [row] = await db().select().from(schema.adminSession).where(eq(schema.adminSession.id, await admin.adminSessionHash(token)));
    expect(row!.expiresAt).toEqual(expiresAt);
  });

  it('gives no idle notice without a session or after sign-out', async () => {
    const { token } = await admin.openAdminSession(administratorId, start);
    await admin.closeAdminSession(token);
    expect(await admin.adminSessionIdledOut(token, at(40 * MINUTE))).toBe(false);
    expect(await admin.adminSessionIdledOut(undefined)).toBe(false);
    expect(await http.signedOutForInactivity()).toBe(false);
  });

  it('counts console pages and API calls as activity, but not polling or a look at the session', async () => {
    const opened = Date.now() - 10 * MINUTE;
    const request = new NextRequest('http://localhost:3000/api/admin/models/reembed');
    const fresh = async () => {
      state.token = (await admin.openAdminSession(administratorId, new Date(opened))).token;
    };

    await fresh();
    expect((await http.currentAdministrator())?.id).toBe(administratorId);
    expect((await pollReembed(request)).status).toBe(200);
    expect(await lastSeen(state.token)).toBe(opened);

    expect(await http.apiAdministrator(request)).toMatchObject({ id: administratorId });
    expect(await lastSeen(state.token)).toBeGreaterThan(opened);

    await fresh();
    await http.requireAdministrator();
    expect(await lastSeen(state.token)).toBeGreaterThan(opened);
  });

  it('refuses an idle session on API calls and pages', async () => {
    state.token = (await admin.openAdminSession(administratorId, new Date(Date.now() - 31 * MINUTE))).token;
    const request = new NextRequest('http://localhost:3000/api/admin/models/reembed');
    expect((await pollReembed(request)).status).toBe(401);
    expect(await http.apiAdministrator(request)).toMatchObject({ status: 401 });
    await expect(http.requireAdministrator()).rejects.toMatchObject({ digest: expect.stringContaining('/admin/login') });
    expect(await http.signedOutForInactivity()).toBe(true);
  });
});
