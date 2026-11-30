/**
 * The identity submission switch (lib/services/kyc-availability.ts): closed
 * unless a stored row opens it, checked for tickets and submissions and
 * again in the submission's transaction; opened by the owner only, closed
 * by either role, against a revision and with its audit entry. Reviews,
 * re-verification requests, the image purge and payouts never read it.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { and, count, eq, sql } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { consoleAdministrator } from '../fixtures/console-administrator';
import { resetKycSubmissions } from '../fixtures/kyc-submissions';

const blobs = vi.hoisted(() => ({
  files: new Set<string>(),
  listed: [] as { pathname: string; uploadedAt: Date }[],
  deleted: [] as string[],
  /** Runs once when a submission checks its first image: after its first check of the switch, before its transaction. */
  during: null as null | (() => Promise<void>),
}));
const jar = vi.hoisted(() => ({ cookies: {} as Record<string, string> }));

vi.mock('@/lib/infra/blob-access', () => ({
  blobInfo: async (pathname: string) => {
    const during = blobs.during;
    blobs.during = null;
    await during?.();
    return blobs.files.has(pathname) ? { size: 200_000, contentType: 'image/png' } : null;
  },
  signedReadUrl: async (pathname: string) => ({ url: `https://blob.test/${pathname}`, expiresAt: new Date(Date.now() + 60_000) }),
  listByPrefix: async () => ({ blobs: blobs.listed, cursor: null }),
  deleteBlobs: async (pathnames: string[]) => void blobs.deleted.push(...pathnames),
}));
vi.mock('@/lib/infra/blob', () => ({ uploadTicket: vi.fn(async (pathname: string) => ({ pathname, token: 'client-token' })) }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookies[name] ? { value: jar.cookies[name] } : undefined) }),
  headers: async () => new Headers(),
}));

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { db, schema } = await import('@/lib/infra/db');
const { uploadTicket } = await import('@/lib/infra/blob');
const { createSession } = await import('@/lib/services/auth');
const { openAdminSession } = await import('@/lib/services/admin');
const { addGrant } = await import('@/lib/services/credits');
const { listAudit } = await import('@/lib/services/admin-audit');
const { auditView } = await import('@/lib/domain/admin-lists');
const { reportingDate } = await import('@/lib/domain/statistics');
const { ADMIN_SESSION_COOKIE, SESSION_COOKIE } = await import('@/lib/http/cookies');
const { publicCopyValues } = await import('@/lib/services/public-copy');
const { messages } = await import('@/i18n');
const { ADMIN_SESSION_IDLE_MS, PAYOUT_MIN_CREDITS } = await import('@/lib/constants');
const kyc = await import('@/lib/services/kyc');
const payouts = await import('@/lib/services/payouts');
const availability = await import('@/lib/services/kyc-availability');
const submitRoute = await import('@/app/api/billing/kyc/route');
const uploadRoute = await import('@/app/api/billing/kyc/upload/route');
const consoleRoute = await import('@/app/api/admin/kyc-settings/route');

const DAY = 86_400_000;
const PNG = { contentType: 'image/png', size: 1000 };

async function newUser(): Promise<{ userId: string; token: string }> {
  const subject = uniqueName('switch');
  const { userId, sessionToken } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'Test Person', avatarUrl: null }, 'en', '/');
  return { userId, token: sessionToken };
}

async function newAdministrator(role: 'owner' | 'administrator', overrides: Partial<typeof schema.administrator.$inferInsert> = {}): Promise<string> {
  const [row] = await db()
    .insert(schema.administrator)
    .values({ name: 'Switch', email: `${uniqueName('switch-admin')}@example.test`, role, passwordHash: 'x', totpSecretCipher: 'x', ...overrides })
    .returning({ id: schema.administrator.id });
  return row!.id;
}

function image(userId: string): string {
  const pathname = `kyc/${userId}/${crypto.randomUUID()}.png`;
  blobs.files.add(pathname);
  return pathname;
}

/** Made-up details. */
function form(userId: string, overrides: Record<string, unknown> = {}) {
  return {
    legalName: 'Test Person',
    country: 'Testland',
    documentKind: 'passport',
    documentLast4: '0000',
    documentExpires: reportingDate(Date.now() + 365 * DAY),
    taxForm: 'W-8BEN',
    declared: true,
    consent: true,
    documentBlob: image(userId),
    selfieBlob: image(userId),
    ...overrides,
  };
}

const records = async (userId: string) => (await db().select({ n: count() }).from(schema.kycRecord).where(eq(schema.kycRecord.userId, userId)))[0]!.n;
const audits = (administratorId: string) =>
  db()
    .select()
    .from(schema.adminAudit)
    .where(and(eq(schema.adminAudit.administratorId, administratorId), eq(schema.adminAudit.action, 'kyc.availability.update')))
    .orderBy(schema.adminAudit.createdAt);

async function set(administratorId: string, open: boolean) {
  return availability.saveKycAvailability(administratorId, { open, revision: (await availability.kycAvailability()).revision });
}

async function hideTable(): Promise<void> {
  await db().execute(sql`alter table kyc_settings rename to kyc_settings_hidden`);
}
async function showTable(): Promise<void> {
  await db().execute(sql`alter table if exists kyc_settings_hidden rename to kyc_settings`);
}

function request(path: string, method: 'GET' | 'PUT' | 'POST', input?: unknown, origin = 'http://localhost:3000') {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { origin, 'content-type': 'application/json' },
    ...(method === 'GET' ? {} : { body: JSON.stringify(input ?? {}) }),
  });
}

/** Whether `promise` is still waiting after a moment long enough for an unblocked query to finish. */
async function waits(promise: Promise<unknown>): Promise<boolean> {
  const settled = promise.then(
    () => false,
    () => false,
  );
  return Promise.race([settled, new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 400))]);
}

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

describeWithDb('the identity submission switch', () => {
  beforeEach(async () => {
    await showTable();
    await resetKycSubmissions();
    blobs.during = null;
    blobs.listed = [];
    blobs.deleted = [];
    jar.cookies = {};
    vi.mocked(uploadTicket).mockClear();
  });
  afterAll(async () => {
    await showTable();
    await resetKycSubmissions();
  });

  it('is closed with no row, with a closed row, and by the column default; open only when stored open', async () => {
    expect(await availability.kycAvailability()).toEqual({ open: false, revision: 'default' });
    const [row] = await db().insert(schema.kycSettings).values({}).returning();
    expect(row!.open).toBe(false);
    expect(await availability.kycSubmissionsOpen()).toBe(false);
    await resetKycSubmissions(false);
    expect(await availability.kycSubmissionsOpen()).toBe(false);
    await resetKycSubmissions(true);
    expect(await availability.kycSubmissionsOpen()).toBe(true);
    /* Read every time: a change made elsewhere counts at once. */
    await db().update(schema.kycSettings).set({ open: false });
    expect(await availability.kycSubmissionsOpen()).toBe(false);
  });

  it.each([
    ['no row', undefined],
    ['a closed row', false],
  ])('refuses tickets and submissions with %s, and records nothing', async (_, state) => {
    await resetKycSubmissions(state);
    const { userId } = await newUser();
    await expect(kyc.kycUploadTicket(userId, PNG)).rejects.toMatchObject({ code: 'kyc_closed' });
    await expect(kyc.submitKyc(userId, form(userId))).rejects.toMatchObject({ code: 'kyc_closed' });
    expect(uploadTicket).not.toHaveBeenCalled();
    expect(await records(userId)).toBe(0);
    expect(await kyc.kycOverview(userId)).toEqual({ open: false, state: 'none', official: false, record: null });
  });

  it('gives tickets and takes submissions while open', async () => {
    await resetKycSubmissions(true);
    const { userId } = await newUser();
    expect((await kyc.kycUploadTicket(userId, PNG)).pathname).toContain(`kyc/${userId}/`);
    expect(await kyc.submitKyc(userId, form(userId))).toMatchObject({ status: 'pending' });
    expect(await kyc.kycOverview(userId)).toMatchObject({ open: true, state: 'pending' });
  });

  it('treats a failed read as closed, before and inside the submission transaction', async () => {
    await resetKycSubmissions(true);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reviewer = await newAdministrator('administrator');
    const waiting = await newUser();
    const pending = await kyc.submitKyc(waiting.userId, form(waiting.userId));
    const { userId } = await newUser();
    try {
      await hideTable();
      expect(await availability.kycAvailability()).toEqual({ open: false, revision: null });
      await expect(kyc.kycUploadTicket(userId, PNG)).rejects.toMatchObject({ code: 'kyc_closed' });
      await expect(kyc.submitKyc(userId, form(userId))).rejects.toMatchObject({ code: 'kyc_closed' });
      /* One's own status and the review still work. */
      expect(await kyc.kycOverview(waiting.userId)).toMatchObject({ open: false, state: 'pending' });
      expect(await kyc.decideKyc(reviewer, pending.id, 'verified', { matched: true })).toMatchObject({ status: 'verified' });
      await showTable();

      /* The first check passes; the table goes before the one in the transaction. */
      blobs.during = hideTable;
      await expect(kyc.submitKyc(userId, form(userId))).rejects.toMatchObject({ code: 'kyc_closed' });
      expect(blobs.during).toBeNull();
      expect(logged).toHaveBeenCalled();
    } finally {
      await showTable();
      logged.mockRestore();
    }
    expect(await records(userId)).toBe(0);
    expect(await availability.kycSubmissionsOpen()).toBe(true);
  });

  it('refuses a submission whose ticket was issued before closing; the purge deletes what was uploaded', async () => {
    const owner = await newAdministrator('owner');
    await set(owner, true);
    const { userId } = await newUser();
    const tickets = [await kyc.kycUploadTicket(userId, PNG), await kyc.kycUploadTicket(userId, PNG)];
    await set(owner, false);
    /* Blob still takes both uploads. */
    for (const { pathname } of tickets) blobs.files.add(pathname);
    await expect(kyc.submitKyc(userId, form(userId, { documentBlob: tickets[0]!.pathname, selfieBlob: tickets[1]!.pathname }))).rejects.toMatchObject({ code: 'kyc_closed' });
    expect(await records(userId)).toBe(0);

    blobs.listed = tickets.map(({ pathname }, index) => ({ pathname, uploadedAt: new Date(Date.now() - (index ? DAY / 2 : 2 * DAY)) }));
    expect((await kyc.purgeKycFiles()).orphans).toBe(1);
    expect(blobs.deleted).toContain(tickets[0]!.pathname);
    expect(blobs.deleted).not.toContain(tickets[1]!.pathname);
  });

  it('refuses a submission when closing is saved after its first check', async () => {
    const administrator = await newAdministrator('administrator');
    await resetKycSubmissions(true);
    const { userId } = await newUser();
    blobs.during = async () => void (await set(administrator, false));
    await expect(kyc.submitKyc(userId, form(userId))).rejects.toMatchObject({ code: 'kyc_closed' });
    expect(blobs.during).toBeNull();
    expect(await records(userId)).toBe(0);
  });

  it('closing waits for a submission past its check, and one waiting on the closing is refused', async () => {
    const administrator = await newAdministrator('administrator');
    await resetKycSubmissions(true);

    /* A transaction past its check holds the save back until it ends. */
    const checked = gate();
    const finish = gate();
    const submission = db().transaction(async (tx) => {
      const open = await availability.holdKycSubmissionsOpen(tx);
      checked.open();
      await finish.opened;
      return open;
    });
    await checked.opened;
    const closing = set(administrator, false);
    expect(await waits(closing)).toBe(true);
    expect(await availability.kycSubmissionsOpen()).toBe(true);
    finish.open();
    expect(await submission).toBe(true);
    expect(await closing).toMatchObject({ open: false });

    /* The other way round: a submission that reaches the check while closing is being saved sees it closed. */
    await resetKycSubmissions(true);
    const { userId } = await newUser();
    const locked = gate();
    const commit = gate();
    const save = db().transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('settings:kyc_availability'))`);
      await tx.update(schema.kycSettings).set({ open: false });
      locked.open();
      await commit.opened;
    });
    await locked.opened;
    const late = kyc.submitKyc(userId, form(userId));
    expect(await waits(late)).toBe(true);
    commit.open();
    await save;
    await expect(late).rejects.toMatchObject({ code: 'kyc_closed' });
    expect(await records(userId)).toBe(0);
  });

  it('only the owner opens it, either role closes it, and nobody disabled or not enrolled changes it', async () => {
    const owner = await newAdministrator('owner');
    const administrator = await newAdministrator('administrator');
    await expect(set(administrator, true)).rejects.toMatchObject({ code: 'owner_only' });
    for (const id of [await newAdministrator('owner', { disabledAt: new Date() }), await newAdministrator('owner', { passwordHash: '' }), crypto.randomUUID()]) {
      await expect(set(id, true)).rejects.toMatchObject({ code: 'unauthorized' });
    }
    expect(await availability.kycAvailability()).toEqual({ open: false, revision: 'default' });
    expect(await audits(administrator)).toEqual([]);

    const opened = await set(owner, true);
    expect(opened.open).toBe(true);
    await expect(set(await newAdministrator('owner', { disabledAt: new Date() }), false)).rejects.toMatchObject({ code: 'unauthorized' });
    const closed = await set(administrator, false);
    expect(closed.open).toBe(false);
    /* The closing administrator cannot undo it; the owner can open and close. */
    await expect(set(administrator, true)).rejects.toMatchObject({ code: 'owner_only' });
    const reopened = await set(owner, true);
    const reclosed = await set(owner, false);

    expect((await audits(owner)).map(({ target, before, after }) => ({ target, before, after }))).toEqual([
      { target: 'kyc_availability', before: { open: false, revision: 'default' }, after: opened },
      { target: 'kyc_availability', before: closed, after: reopened },
      { target: 'kyc_availability', before: reopened, after: reclosed },
    ]);
    expect((await audits(administrator)).map(({ before, after }) => ({ before, after }))).toEqual([{ before: opened, after: closed }]);
    const [row] = await db().select().from(schema.kycSettings);
    expect(row).toMatchObject({ open: false, updatedBy: owner });

    /* An owner made an administrator since signing in no longer opens it. */
    await db().update(schema.administrator).set({ role: 'administrator' }).where(eq(schema.administrator.id, owner));
    await expect(set(owner, true)).rejects.toMatchObject({ code: 'owner_only' });

    /* The audit log filters by the action and finds it by its label in both languages. */
    const reader = await consoleAdministrator();
    for (const query of [{ action: 'kyc.availability.update' }, { q: '开放或关闭身份验证提交' }, { q: 'Open or close identity verification' }]) {
      const found = await listAudit(reader, auditView(query));
      expect(found.total).toBeGreaterThanOrEqual(4);
      expect(new Set(found.items.map((item) => item.action))).toEqual(new Set(['kyc.availability.update']));
    }
  });

  it('refuses bad input and an out-of-date revision, and one of two saves at once', async () => {
    const owner = await newAdministrator('owner');
    for (const input of [{}, { open: 'true', revision: 'default' }, { open: 1, revision: 'default' }, { open: true }, { open: true, revision: null }]) {
      await expect(availability.saveKycAvailability(owner, input)).rejects.toMatchObject({ code: 'invalid_kyc_availability' });
    }
    const results = await Promise.allSettled([
      availability.saveKycAvailability(owner, { open: true, revision: 'default' }),
      availability.saveKycAvailability(owner, { open: true, revision: 'default' }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'pricing_conflict' } });
    await expect(availability.saveKycAvailability(owner, { open: false, revision: 'default' })).rejects.toMatchObject({ code: 'pricing_conflict' });
    const current = await availability.kycAvailability();
    expect(current.open).toBe(true);
    /* Saving what is already stored changes and audits nothing. */
    expect(await set(owner, true)).toEqual(current);
    expect(await audits(owner)).toHaveLength(1);
  });

  it('a failed audit write leaves the switch as it was, either way', async () => {
    const owner = await newAdministrator('owner');
    const opened = async () => availability.kycAvailability();
    const failing = async (open: boolean) => {
      await db().execute(sql`alter table admin_audit add constraint test_no_switch_audit check (action <> 'kyc.availability.update') not valid`);
      try {
        await expect(set(owner, open)).rejects.toThrow();
      } finally {
        await db().execute(sql`alter table admin_audit drop constraint test_no_switch_audit`);
      }
    };
    await failing(true);
    expect(await opened()).toEqual({ open: false, revision: 'default' });
    const stored = await set(owner, true);
    await failing(false);
    expect(await opened()).toEqual(stored);
    expect(await audits(owner)).toHaveLength(1);
  });

  it('keeps the review, re-verification requests, the image purge and verified users’ payouts working while closed', async () => {
    const reviewer = await newAdministrator('administrator');
    await resetKycSubmissions(true);
    const [creator, rejected] = [await newUser(), await newUser()];
    const first = await kyc.submitKyc(creator.userId, form(creator.userId));
    const second = await kyc.submitKyc(rejected.userId, form(rejected.userId));
    await resetKycSubmissions(false);

    expect((await kyc.kycDetail(first.id))!.record).toMatchObject({ status: 'pending', hasDocument: true });
    expect((await kyc.kycFiles(reviewer, first.id)).deleted).toBe(false);
    await kyc.decideKyc(reviewer, first.id, 'verified', { matched: true });
    await kyc.decideKyc(reviewer, second.id, 'rejected', { reason: 'Unclear image' });
    expect(await kyc.kycOverview(rejected.userId)).toMatchObject({ open: false, state: 'rejected', record: { reason: 'Unclear image' } });
    await expect(kyc.submitKyc(rejected.userId, form(rejected.userId))).rejects.toMatchObject({ code: 'kyc_closed' });

    /* Verified: the address, the request, its approval and the payment. */
    await payouts.setPaypalEmail(creator.userId, 'payee@example.com');
    await db().transaction((tx) => addGrant(tx, { userId: creator.userId, source: 'earned', amount: PAYOUT_MIN_CREDITS, reason: 'query_fee_earned', refId: crypto.randomUUID(), withdrawableAt: new Date(Date.now() - DAY) }));
    expect(await payouts.payoutOverview(creator.userId)).toMatchObject({ stage: 'eligible' });
    const payout = await payouts.requestPayout(creator.userId, PAYOUT_MIN_CREDITS);
    await payouts.decidePayout(reviewer, payout.id, 'approved', '');

    /* Asked to verify again: cannot submit while closed, keeps the earnings, and can once it opens. */
    const other = await newUser();
    await resetKycSubmissions(true);
    const third = await kyc.submitKyc(other.userId, form(other.userId));
    await resetKycSubmissions(false);
    await kyc.decideKyc(reviewer, third.id, 'verified', { matched: true });
    await db().transaction((tx) => addGrant(tx, { userId: other.userId, source: 'earned', amount: PAYOUT_MIN_CREDITS, reason: 'query_fee_earned', refId: crypto.randomUUID(), withdrawableAt: new Date(Date.now() - DAY) }));
    expect(await kyc.requestReverification(reviewer, third.id, 'Please verify again')).toMatchObject({ status: 'reset' });
    await expect(kyc.kycUploadTicket(other.userId, PNG)).rejects.toMatchObject({ code: 'kyc_closed' });
    await expect(kyc.submitKyc(other.userId, form(other.userId))).rejects.toMatchObject({ code: 'kyc_closed' });
    await expect(payouts.requestPayout(other.userId, PAYOUT_MIN_CREDITS)).rejects.toMatchObject({ code: 'kyc_required' });
    expect((await payouts.payoutOverview(other.userId)).withdrawable).toBe(PAYOUT_MIN_CREDITS);

    await db().update(schema.kycRecord).set({ decidedAt: new Date(Date.now() - 31 * DAY) }).where(eq(schema.kycRecord.id, first.id));
    await kyc.purgeKycFiles();
    expect(blobs.deleted).toEqual(expect.arrayContaining([first.documentBlob, first.selfieBlob]));

    await resetKycSubmissions(true);
    expect(await kyc.submitKyc(other.userId, form(other.userId))).toMatchObject({ status: 'pending' });
  });

  it('answers the user routes: 401 signed out, 409 kyc_closed signed in, and the status either way', async () => {
    const { userId, token } = await newUser();
    for (const open of [false, true]) {
      await resetKycSubmissions(open);
      jar.cookies = {};
      expect((await uploadRoute.POST(request('/api/billing/kyc/upload', 'POST', PNG))).status).toBe(401);
      expect((await submitRoute.POST(request('/api/billing/kyc', 'POST', form(userId)))).status).toBe(401);
      expect((await submitRoute.GET(request('/api/billing/kyc', 'GET'))).status).toBe(401);
    }
    expect(uploadTicket).not.toHaveBeenCalled();
    await resetKycSubmissions(false);
    jar.cookies = { [SESSION_COOKIE]: token };
    for (const response of [await uploadRoute.POST(request('/api/billing/kyc/upload', 'POST', PNG)), await submitRoute.POST(request('/api/billing/kyc', 'POST', form(userId)))]) {
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: 'kyc_closed' });
    }
    expect(await (await submitRoute.GET(request('/api/billing/kyc', 'GET'))).json()).toMatchObject({ open: false, state: 'none' });
    expect(await records(userId)).toBe(0);
    await resetKycSubmissions(true);
    expect((await uploadRoute.POST(request('/api/billing/kyc/upload', 'POST', PNG))).status).toBe(200);
    expect((await submitRoute.POST(request('/api/billing/kyc', 'POST', form(userId)))).status).toBe(201);
  });

  it('answers the console route: 401 without a console session, 403 for an administrator opening, 409 for an old revision', async () => {
    const path = '/api/admin/kyc-settings';
    const put = (input: unknown, origin?: string) => consoleRoute.PUT(request(path, 'PUT', input, origin));
    const owner = (await openAdminSession(await newAdministrator('owner'))).token;
    const administrator = (await openAdminSession(await newAdministrator('administrator'))).token;

    /* Signed out, and signed in to the product only. */
    for (const cookies of [{}, { [SESSION_COOKIE]: (await newUser()).token }]) {
      jar.cookies = cookies;
      expect((await consoleRoute.GET(request(path, 'GET'))).status).toBe(401);
      expect((await put({ open: true, revision: 'default' })).status).toBe(401);
    }
    jar.cookies = { [ADMIN_SESSION_COOKIE]: administrator };
    expect(await (await consoleRoute.GET(request(path, 'GET'))).json()).toEqual({ availability: { open: false, revision: 'default' } });
    const refused = await put({ open: true, revision: 'default' });
    expect([refused.status, await refused.json()]).toEqual([403, { error: 'owner_only' }]);

    jar.cookies = { [ADMIN_SESSION_COOKIE]: owner };
    expect((await put({ open: true, revision: 'default' }, 'https://elsewhere.test')).status).toBe(403);
    expect((await put({ open: 'yes', revision: 'default' })).status).toBe(422);
    expect(await availability.kycSubmissionsOpen()).toBe(false);
    const opened = (await (await put({ open: true, revision: 'default' })).json()) as { availability: { open: boolean; revision: string } };
    expect(opened.availability.open).toBe(true);

    jar.cookies = { [ADMIN_SESSION_COOKIE]: administrator };
    expect((await put({ open: false, revision: 'default' })).status).toBe(409);
    expect((await put({ open: false, revision: opened.availability.revision })).status).toBe(200);
    expect(await availability.kycSubmissionsOpen()).toBe(false);
  });

  it('refuses a console session that went idle, for opening and for closing', async () => {
    const path = '/api/admin/kyc-settings';
    const owner = await newAdministrator('owner');
    const { token } = await openAdminSession(owner, new Date(Date.now() - ADMIN_SESSION_IDLE_MS));
    jar.cookies = { [ADMIN_SESSION_COOKIE]: token };
    for (const open of [false, true]) {
      await resetKycSubmissions(open);
      const { revision } = await availability.kycAvailability();
      expect((await consoleRoute.GET(request(path, 'GET'))).status).toBe(401);
      expect((await consoleRoute.PUT(request(path, 'PUT', { open: !open, revision }))).status).toBe(401);
      expect(await availability.kycAvailability()).toEqual({ open, revision });
    }
    expect(await audits(owner)).toHaveLength(0);

    /* The same owner, signed in again. */
    jar.cookies = { [ADMIN_SESSION_COOKIE]: (await openAdminSession(owner)).token };
    const { revision } = await availability.kycAvailability();
    expect((await consoleRoute.PUT(request(path, 'PUT', { open: false, revision }))).status).toBe(200);
  });

  it('adds the note to the public payout answer only while closed', async () => {
    for (const locale of ['zh', 'en'] as const) {
      const t = messages(locale);
      await resetKycSubmissions(false);
      expect((await publicCopyValues(t, locale)).identityFaq).toContain(t.payouts.identity.closed.note);
      await resetKycSubmissions(true);
      expect((await publicCopyValues(t, locale)).identityFaq).toBe('');
    }
  });
});
