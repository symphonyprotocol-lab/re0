/**
 * What each console export records, through its own route with a real
 * session: the listed filters and whether a search was used. The names,
 * emails, ids and codes are made up.
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { CONSOLE_EXPORTS, type ConsoleExport } from '../fixtures/console-exports';

const jar = vi.hoisted(() => ({ token: '' }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: jar.token }) }), headers: async () => new Headers() }));

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { db, schema } = await import('@/lib/infra/db');
const { openAdminSession } = await import('@/lib/services/admin');
const { createBatch } = await import('@/lib/services/admin-redeem');
const { createSession } = await import('@/lib/services/auth');

type Route = { GET: (request: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response> };

let administratorId = '';
let batchId = '';
let code = '';
let person = { id: '', name: '', email: '' };

async function run(item: ConsoleExport, query: Record<string, string>): Promise<Response> {
  const route = (await import(/* @vite-ignore */ join(process.cwd(), 'app/api/admin', item.route, 'route.ts'))) as Route;
  const params = new URLSearchParams({ ...query, ...item.reach, format: 'csv' });
  return route.GET(new NextRequest(`http://localhost:3000/api/admin/${item.route.replace('[id]', batchId)}?${params}`), { params: Promise.resolve({ id: batchId }) });
}

const records = async () =>
  (await db().select().from(schema.adminAudit).where(eq(schema.adminAudit.administratorId, administratorId)).orderBy(schema.adminAudit.createdAt)).filter((row) => row.action.endsWith('export'));

/** What the record kept of the filters, after checking the rest of it. */
function filtersOf(item: ConsoleExport, row: Awaited<ReturnType<typeof records>>[number]): unknown {
  if (item.action) {
    const { codes, ...filters } = row.after as Record<string, unknown>;
    expect(row).toMatchObject({ action: item.action, target: batchId, before: null });
    expect(codes).toEqual(expect.any(Number));
    return filters;
  }
  expect(row).toMatchObject({ action: 'admin.export', target: item.name, before: null, after: { rows: expect.any(Number) } });
  expect(Object.keys(row.after as object).sort()).toEqual(['query', 'rows']);
  return (row.after as { query: unknown }).query;
}

const label = (item: ConsoleExport) => `${item.route}${item.reach ? ` (${item.name})` : ''}`;
const CASES = CONSOLE_EXPORTS.map((item) => [label(item), item] as const);
/* Every parameter any list reads, and some none does. */
const PARAMETERS = ['q', 'status', 'role', 'membership', 'kyc', 'kind', 'period', 'date', 'start', 'end', 'metric', 'action', 'sort', 'pin', 'audience', 'purpose', 'model', 'size', 'page', 'email', 'userId', 'id', 'code', 'search', 'anything'];

describeWithDb('console export records', () => {
  beforeAll(async () => {
    const [administrator] = await db()
      .insert(schema.administrator)
      .values({ email: `${uniqueName('exporter')}@example.test`, name: 'Exporter', role: 'owner', passwordHash: 'x', totpSecretCipher: 'x' })
      .returning();
    administratorId = administrator!.id;
    jar.token = (await openAdminSession(administratorId)).token;
    const created = await createBatch(administratorId, { name: uniqueName('batch'), kind: 'pack', packQuantity: 1, codeCount: 1, prefix: 'MADEUP' });
    batchId = created.batch.id;
    code = created.codes[0]!;
    const subject = uniqueName('searched');
    const email = `${subject}@example.test`;
    const name = `Made-up ${subject}`;
    const { userId } = await createSession({ provider: 'github', subject, handle: subject, email, displayName: name, avatarUrl: null }, 'en', '/dashboard');
    person = { id: userId, name, email };
  });

  it.each(CASES)('%s: keeps its listed filters', async (_, item) => {
    const before = (await records()).length;
    const response = await run(item, { ...item.filters, size: '50', page: '2', metric: 'count', unknown: 'made-up' });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/csv');
    const after = await records();
    expect(after).toHaveLength(before + 1);
    expect(filtersOf(item, after.at(-1)!)).toEqual({ ...item.filters, searched: false });
  });

  it.each(CASES)('%s: keeps no name, email, id, code or unknown parameter, wherever it was put', async (_, item) => {
    const defaults = filtersOf(item, await (async () => (await run(item, {}), (await records()).at(-1)!))());
    expect(defaults).toMatchObject({ searched: false });
    for (const value of [person.name, person.email, person.id, code, code.toLowerCase(), 'Ünknown free text 42', '<script>1</script>']) {
      const response = await run(item, { ...Object.fromEntries(PARAMETERS.map((name) => [name, value])), [value]: value });
      expect(response.status).toBe(200);
      const row = (await records()).at(-1)!;
      expect(filtersOf(item, row)).toEqual({ ...(defaults as object), searched: true });
      expect(`${row.action} ${item.action ? '' : row.target} ${JSON.stringify([row.before, row.after])}`.toLowerCase()).not.toContain(value.toLowerCase());
    }
  });

  it.each(CASES)('%s: sends no file when its record cannot be saved', async (_, item) => {
    const before = (await records()).length;
    await db().execute(sql.raw(`
      create or replace function test_refuse_export_record() returns trigger language plpgsql as $$
      begin
        if new.administrator_id = '${administratorId}' and new.action like '%export' then raise exception 'record refused'; end if;
        return new;
      end $$`));
    await db().execute(sql.raw('create trigger test_refuse_export_record before insert on admin_audit for each row execute function test_refuse_export_record()'));
    try {
      await expect(run(item, { q: person.email })).rejects.toThrow();
    } finally {
      await db().execute(sql.raw('drop trigger test_refuse_export_record on admin_audit'));
      await db().execute(sql.raw('drop function test_refuse_export_record()'));
    }
    expect(await records()).toHaveLength(before);
  });

  it('keeps dates as they were checked, not as they were sent', async () => {
    const payments = CONSOLE_EXPORTS.find((item) => item.name === 'purchases')!;
    await run(payments, { period: 'custom', start: '2026-02-30', end: `2026-03-10 ${person.email}` });
    const query = filtersOf(payments, (await records()).at(-1)!) as Record<string, string>;
    expect(query.period).toBe('custom');
    for (const key of ['start', 'end']) expect(query[key]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(JSON.stringify(query)).not.toMatch(/02-30|03-10|@/);
  });

  it('says the model filter was used, and not which model', async () => {
    const calls = CONSOLE_EXPORTS.find((item) => item.name === 'model-calls')!;
    await run(calls, { model: 'made-up/model' });
    const row = (await records()).at(-1)!;
    expect(filtersOf(calls, row)).toMatchObject({ searched: true });
    expect(JSON.stringify(row)).not.toContain('made-up/model');
  });

  it('still exports exactly what was searched for', async () => {
    const users = CONSOLE_EXPORTS.find((item) => item.name === 'users')!;
    for (const q of [person.name, person.email, person.id]) {
      const csv = await (await run(users, { q })).text();
      expect(csv).toContain(person.id);
      expect(csv.trim().split('\r\n')).toHaveLength(2);
    }
    expect(await (await run(users, { q: randomUUID() })).text()).not.toContain(person.id);
  });
});
