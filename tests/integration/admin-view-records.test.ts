/**
 * View records: every console response with a source's content or a
 * purchase's Paddle notifications writes one audit row first, holding ids and
 * counts only. No row, no content. The routes and pages run with a real
 * console session; only Next's request context is stubbed.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { and, eq, sql } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { consoleAdministrator } from '../fixtures/console-administrator';
import { ADMIN_SESSION_COOKIE } from '@/lib/http/cookies';

const request = vi.hoisted(() => ({ token: '' }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (request.token && name === ADMIN_SESSION_COOKIE ? { value: request.token } : undefined) }),
  headers: async () => new Headers(),
}));

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { db, schema } = await import('@/lib/infra/db');
const { createSession } = await import('@/lib/services/auth');
const admin = await import('@/lib/services/admin');
const adminAudit = await import('@/lib/services/admin-audit');
const adminRees = await import('@/lib/services/admin-rees');
const { auditView } = await import('@/lib/domain/admin-lists');
const { auditTargetHref } = await import('@/components/admin/audit-kit');
const sourceRoute = await import('@/app/api/admin/rees/[id]/sources/[kid]/route');
const purchaseRoute = await import('@/app/api/admin/purchases/[id]/route');
const sourcePage = await import('@/app/admin/(console)/rees/[id]/sources/[kid]/page');
const purchasePage = await import('@/app/admin/(console)/purchases/[id]/page');

const SECRET = 'SECRET-SOURCE-TEXT';
const SECRET_TITLE = 'SECRET-TITLE';
const SECRET_PATH = 'SECRET-PATH.md';
const SECRET_PAYLOAD = 'SECRET-PAYLOAD';

async function newUser(): Promise<string> {
  const subject = uniqueName('view');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'Owner', avatarUrl: null }, 'zh', '/');
  return userId;
}

async function privateRee(ownerId: string): Promise<string> {
  const [ree] = await db()
    .insert(schema.ree)
    .values({ ownerId, name: uniqueName('ree'), slug: uniqueName('slug'), isPublic: false, isPublished: false, category: 'technology' })
    .returning({ id: schema.ree.id });
  return ree!.id;
}

async function newSource(reeId: string, values: Partial<typeof schema.knowledge.$inferInsert> = {}): Promise<string> {
  const [row] = await db()
    .insert(schema.knowledge)
    .values({
      reeId,
      kind: 'github',
      title: SECRET_TITLE,
      originalTitle: SECRET_TITLE,
      status: 'ready',
      content: `${SECRET}${SECRET}`,
      children: [
        { label: '', path: SECRET_PATH, offset: 0, length: SECRET.length },
        { label: '', path: SECRET_PATH, offset: SECRET.length, length: SECRET.length },
      ],
      ...values,
    })
    .returning({ id: schema.knowledge.id });
  return row!.id;
}

/** A pack payment with `events` Paddle notifications about its transaction. */
async function newPurchase(userId: string, events: number): Promise<string> {
  const txn = `txn_${crypto.randomUUID()}`;
  const [row] = await db()
    .insert(schema.purchase)
    .values({ userId, kind: 'pack', paddleTransactionId: txn, amountMinor: 1000, credits: 100_000 })
    .returning({ id: schema.purchase.id });
  for (let index = 0; index < events; index += 1) {
    await db()
      .insert(schema.billingEvent)
      .values({ id: `evt_${crypto.randomUUID()}`, eventType: 'transaction.completed', outcome: 'credited', payload: { data: { id: txn, secret: SECRET_PAYLOAD } } });
  }
  return row!.id;
}

const views = (action: string, target: string) =>
  db()
    .select()
    .from(schema.adminAudit)
    .where(and(eq(schema.adminAudit.action, action), eq(schema.adminAudit.target, target)))
    .orderBy(schema.adminAudit.createdAt);

const get = (path: string) => new NextRequest(`https://console.example.test${path}`);
const getSource = (id: string, kid: string, search = '') => sourceRoute.GET(get(`/api/admin/rees/${id}/sources/${kid}${search}`), { params: Promise.resolve({ id, kid }) });
const getPurchase = (id: string) => purchaseRoute.GET(get(`/api/admin/purchases/${id}`), { params: Promise.resolve({ id }) });
const openSource = (id: string, kid: string, query: Record<string, string> = {}) => sourcePage.default({ params: Promise.resolve({ id, kid }), searchParams: Promise.resolve(query) });
const openPurchase = (id: string) => purchasePage.default({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) });

/** Runs `work` while the database refuses audit rows with this action. */
async function withoutAudit(action: string, work: () => Promise<void>): Promise<void> {
  await db().execute(sql.raw(`create function refuse_view_record() returns trigger language plpgsql as $$ begin raise exception 'audit unavailable'; end $$`));
  await db().execute(sql.raw(`create trigger refuse_view_record before insert on admin_audit for each row when (new.action = '${action}') execute function refuse_view_record()`));
  try {
    await work();
  } finally {
    await db().execute(sql.raw('drop trigger refuse_view_record on admin_audit'));
    await db().execute(sql.raw('drop function refuse_view_record()'));
  }
}

describeWithDb('console view records', () => {
  let administratorId: string;
  let token: string;
  let userId: string;

  beforeAll(async () => {
    administratorId = (await consoleAdministrator()).id;
    token = (await admin.openAdminSession(administratorId)).token;
    userId = await newUser();
  });
  beforeEach(() => {
    request.token = token;
  });
  afterAll(() => {
    request.token = '';
  });

  describe('source content', () => {
    it('writes one row per API answer, with ids only', async () => {
      const reeId = await privateRee(userId);
      const kid = await newSource(reeId);
      const response = await getSource(reeId, kid);
      expect(response.status).toBe(200);
      expect((await response.json()).source.content).toContain(SECRET);
      const rows = await views('ree.source.view', reeId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ administratorId, before: null, after: { source: kid, kind: 'github' } });
      expect(rows[0]!.createdAt).toBeInstanceOf(Date);
      expect(Object.keys(rows[0]!.after as object).sort()).toEqual(['kind', 'source']);
    });

    it('writes one row per page load, its title included; children, searches, paging and reloads each send the text again', async () => {
      const reeId = await privateRee(userId);
      const kid = await newSource(reeId);
      await sourcePage.generateMetadata();
      expect(await views('ree.source.view', reeId)).toHaveLength(0);
      const loads: Record<string, string>[] = [{}, {}, { child: '1' }, { contentQ: SECRET }, { childQ: SECRET_PATH }, { childPage: '2' }, { child: '99' }];
      for (const [index, query] of loads.entries()) {
        await sourcePage.generateMetadata();
        await openSource(reeId, kid, query);
        expect(await views('ree.source.view', reeId)).toHaveLength(index + 1);
      }
      const rows = await views('ree.source.view', reeId);
      expect(rows.map((row) => (row.after as { child?: number }).child)).toEqual([undefined, undefined, 1, undefined, undefined, undefined, undefined]);
      /* Neither the text, the title, a path nor what was searched for. */
      expect(JSON.stringify(rows)).not.toMatch(/SECRET/);
    });

    it('counts previous / next as a new view, back again included', async () => {
      const reeId = await privateRee(userId);
      await newSource(reeId);
      await newSource(reeId);
      const start = (await adminRees.adminReeSources(await consoleAdministrator(), reeId, adminRees.sourceFilter({}))).items[0]!.id;
      const { next } = (await (await getSource(reeId, start)).json()) as { next: string };
      const { previous } = (await (await getSource(reeId, next)).json()) as { previous: string };
      expect(previous).toBe(start);
      await openSource(reeId, previous);
      expect((await views('ree.source.view', reeId)).map((row) => (row.after as { source: string }).source)).toEqual([start, next, start]);
    });

    it('keeps the stored id when the address spells it in capitals, so the Ree’s management log has it', async () => {
      const reeId = await privateRee(userId);
      const kid = await newSource(reeId);
      expect((await getSource(reeId.toUpperCase(), kid.toUpperCase())).status).toBe(200);
      const log = await adminRees.reeAudit(await consoleAdministrator(), reeId);
      expect(log.map((row) => [row.audit.action, row.audit.after])).toEqual([['ree.source.view', { source: kid, kind: 'github' }]]);
    });

    it('returns nothing when the row cannot be saved', async () => {
      const reeId = await privateRee(userId);
      const kid = await newSource(reeId);
      await withoutAudit('ree.source.view', async () => {
        await expect(getSource(reeId, kid)).rejects.toThrow();
        await expect(openSource(reeId, kid)).rejects.toThrow();
      });
      expect(await views('ree.source.view', reeId)).toHaveLength(0);
      expect((await getSource(reeId, kid)).status).toBe(200);
    });

    it('writes nothing for a missing source, another Ree’s source, or one with no text', async () => {
      const reeId = await privateRee(userId);
      const other = await privateRee(userId);
      const kid = await newSource(reeId);
      const empty = await newSource(reeId, { status: 'pending', content: null, children: [] });
      expect((await getSource(reeId, crypto.randomUUID())).status).toBe(404);
      expect((await getSource(reeId, 'not-an-id')).status).toBe(404);
      expect((await getSource(other, kid)).status).toBe(404);
      await openSource(other, kid);
      await openSource(reeId, crypto.randomUUID());
      expect((await getSource(reeId, empty)).status).toBe(200);
      await openSource(reeId, empty);
      expect([...(await views('ree.source.view', reeId)), ...(await views('ree.source.view', other))]).toHaveLength(0);
    });

    it('refuses a request without a live console session, and writes nothing', async () => {
      const reeId = await privateRee(userId);
      const kid = await newSource(reeId);
      for (const bad of ['', 'not-a-session']) {
        request.token = bad;
        const response = await getSource(reeId, kid);
        expect(response.status).toBe(401);
        expect(await response.text()).not.toContain(SECRET);
        await expect(openSource(reeId, kid)).rejects.toMatchObject({ digest: expect.stringContaining('/admin/login') });
      }
      const disabled = { ...(await consoleAdministrator()), disabledAt: new Date() };
      await expect(adminRees.adminReeSource(disabled, reeId, kid, adminRees.sourceFilter({}))).rejects.toMatchObject({ code: 'unauthorized' });
      expect(await views('ree.source.view', reeId)).toHaveLength(0);
    });
  });

  describe('raw Paddle data', () => {
    it('writes one row per API answer and per page load, with a count and no payload', async () => {
      const id = await newPurchase(userId, 2);
      const response = await getPurchase(id);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain(SECRET_PAYLOAD);
      expect(await views('purchase.payload.view', id)).toHaveLength(1);
      await purchasePage.generateMetadata();
      await openPurchase(id);
      const rows = await views('purchase.payload.view', id);
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row).toMatchObject({ administratorId, before: null });
        expect(row.after).toEqual({ user: userId, events: 2 });
      }
    });

    it('returns nothing when the row cannot be saved', async () => {
      const id = await newPurchase(userId, 1);
      await withoutAudit('purchase.payload.view', async () => {
        await expect(getPurchase(id)).rejects.toThrow();
        await expect(openPurchase(id)).rejects.toThrow();
      });
      expect(await views('purchase.payload.view', id)).toHaveLength(0);
    });

    it('writes nothing for a missing purchase, one with no notification, or no session', async () => {
      const missing = crypto.randomUUID();
      const quiet = await newPurchase(userId, 0);
      expect((await getPurchase(missing)).status).toBe(404);
      expect((await getPurchase(quiet)).status).toBe(200);
      const id = await newPurchase(userId, 1);
      request.token = '';
      expect((await getPurchase(id)).status).toBe(401);
      await expect(openPurchase(id)).rejects.toMatchObject({ digest: expect.stringContaining('/admin/login') });
      for (const target of [missing, quiet, id]) expect(await views('purchase.payload.view', target)).toHaveLength(0);
    });
  });

  it('filters and finds both actions on the audit page, and links each to its record', async () => {
    const viewer = await consoleAdministrator();
    const reeId = await privateRee(userId);
    const purchaseId = await newPurchase(userId, 1);
    await getSource(reeId, await newSource(reeId));
    await getPurchase(purchaseId);
    expect((await adminAudit.listAudit(viewer, auditView({ action: 'ree.source.view', q: reeId }))).total).toBe(1);
    expect((await adminAudit.listAudit(viewer, auditView({ action: 'purchase.payload.view', q: purchaseId }))).total).toBe(1);
    for (const label of ['查看来源内容', 'View source content']) {
      const found = (await adminAudit.listAudit(viewer, auditView({ q: label }))).items;
      expect(new Set(found.map((row) => row.action))).toEqual(new Set(['ree.source.view']));
    }
    expect(auditTargetHref('ree.source.view', reeId)).toBe(`/admin/rees/${reeId}`);
    expect(auditTargetHref('purchase.payload.view', purchaseId)).toBe(`/admin/purchases/${purchaseId}`);
  });
});
