/**
 * What the three redeem code exports record (docs/design/redeem-codes.md
 * 3.4): the fixed filters and whether a search was used. Each goes through
 * its route, with a real session; the codes are made up.
 */
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { redeemBatchesView, redeemBatchView } from '@/lib/domain/admin-lists';
import { exportFilters } from '@/lib/domain/export-filters';
import { normalizeCode } from '@/lib/domain/redeem';

const jar = vi.hoisted(() => ({ token: '' }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: jar.token }) }), headers: async () => new Headers() }));

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { db, schema } = await import('@/lib/infra/db');
const { openAdminSession } = await import('@/lib/services/admin');
const { createBatch } = await import('@/lib/services/admin-redeem');
const { redeemCode } = await import('@/lib/services/redeem');
const { createSession } = await import('@/lib/services/auth');
const { CSV_MAX_ROWS, listOrCsv } = await import('@/lib/http/admin-lists');
const batches = await import('@/app/api/admin/redeem-batches/route');
const codes = await import('@/app/api/admin/redeem-batches/[id]/codes/route');
const redemptions = await import('@/app/api/admin/redeem-batches/[id]/redemptions/route');

let administratorId = '';
let batchId = '';
let code = '';

const EXPORTS = ['batches', 'codes', 'redemptions'] as const;

function request(name: (typeof EXPORTS)[number], query: Record<string, string>): Promise<Response> {
  const at = (path: string) => new NextRequest(`http://localhost:3000${path}?${new URLSearchParams(query)}`);
  const context = { params: Promise.resolve({ id: batchId }) };
  if (name === 'batches') return batches.GET(at('/api/admin/redeem-batches'));
  if (name === 'codes') return codes.GET(at(`/api/admin/redeem-batches/${batchId}/codes`), context);
  return redemptions.GET(at(`/api/admin/redeem-batches/${batchId}/redemptions`), context);
}

const records = () => db().select().from(schema.adminAudit).where(eq(schema.adminAudit.administratorId, administratorId)).orderBy(schema.adminAudit.createdAt);
const exported = async () => (await records()).filter((row) => row.action.endsWith('export'));

describe('what an export records of its filters', () => {
  it('keeps the fixed choices and whether a search was used, and nothing else', () => {
    const typed = 'SPRING-ABCD-EFGH-JKLM';
    const all = { q: typed, status: typed, kind: typed, period: typed, sort: typed, tab: typed, size: typed, page: typed, other: typed };
    expect(exportFilters('redeem-batches', redeemBatchesView(all))).toEqual({ status: 'all', kind: 'all', period: 'all', sort: 'newest', searched: true });
    expect(exportFilters('redeem-codes', redeemBatchView(all))).toEqual({ status: 'all', searched: true });
    expect(exportFilters('redeem-batches', redeemBatchesView({ kind: 'pack', period: '30', sort: 'oldest' }))).toEqual({ status: 'all', kind: 'pack', period: '30', sort: 'oldest', searched: false });
    expect(exportFilters('redeem-redemptions', redeemBatchView({ q: '   ', status: 'used_up' }))).toEqual({ status: 'used_up', searched: false });
  });
});

describeWithDb('redeem code exports', () => {
  beforeAll(async () => {
    const [administrator] = await db()
      .insert(schema.administrator)
      .values({ email: `${uniqueName('exporter')}@example.test`, name: 'Exporter', role: 'owner', passwordHash: 'x', totpSecretCipher: 'x' })
      .returning();
    administratorId = administrator!.id;
    jar.token = (await openAdminSession(administratorId)).token;
    const created = await createBatch(administratorId, { name: uniqueName('batch'), kind: 'pack', packQuantity: 1, codeCount: 2, prefix: 'SPRING' });
    batchId = created.batch.id;
    code = created.codes[0]!;
    const subject = uniqueName('redeemer');
    const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'Redeemer', avatarUrl: null }, 'en', '/dashboard');
    await redeemCode(userId, { code, requestId: randomUUID() }, { ip: '10.9.8.7', userAgent: 'vitest', cancelCheckout: async () => {} });
  });

  it('never record a code, however it was typed or whichever parameter it was in, and still find it', async () => {
    const plain = normalizeCode(code)!;
    const forms = [
      code,
      code.toLowerCase(),
      plain,
      plain.toLowerCase(),
      [...plain].map((char, index) => (index % 2 ? char.toLowerCase() : char)).join(''),
      `  ${code.replaceAll('-', ' ')}  `,
      plain.match(/.{1,3}/g)!.join('-'),
      code.replaceAll('-', '–'),
      code.replaceAll('-', '_'),
      [...code].map((char) => (char === '-' ? char : String.fromCharCode(char.charCodeAt(0) + 0xfee0))).join(''),
    ];
    for (const form of forms) {
      expect(normalizeCode(form), form).toBe(plain);
      for (const name of EXPORTS) {
        const before = (await exported()).length;
        const response = await request(name, { format: 'csv', q: form, other: form, size: form, sort: form });
        expect(response.status).toBe(200);
        if (name === 'batches') expect(await response.text()).toContain(batchId);
        if (name === 'codes') {
          const csv = await response.text();
          expect(csv).toContain(code);
          expect(csv.trim().split('\n')).toHaveLength(2);
        }
        const after = await exported();
        expect(after).toHaveLength(before + 1);
        const { after: kept } = after.at(-1)! as { after: Record<string, unknown> };
        expect(name === 'codes' ? kept : kept.query).toMatchObject({ status: 'all', searched: true });
      }
    }
    /* Compared as codes are looked up, so no form of it can hide. */
    const written = JSON.stringify(await records()).normalize('NFKC').toUpperCase().replace(/[\s_\-‐-―−]/g, '');
    expect(written).not.toContain(plain);
    /* Nor does any part of what was typed, or a digest of it. */
    const { rows } = await db().execute<{ digest: string }>(sql`select code_digest as digest from redeem_code where batch_id = ${batchId}`);
    for (const { digest } of rows) expect(JSON.stringify(await records())).not.toContain(digest);
    expect(Object.keys((await exported()).find((row) => row.target === batchId)!.after as object).sort()).toEqual(['codes', 'searched', 'status']);
  });

  it('record the same filters for a search that is not a code, and for none', async () => {
    await request('batches', { format: 'csv', q: 'spring sale', status: 'active', kind: 'pack' });
    expect((await exported()).at(-1)).toMatchObject({ action: 'admin.export', target: 'redeem-batches', after: { query: { status: 'active', kind: 'pack', period: 'all', sort: 'newest', searched: true } } });
    await request('redemptions', { format: 'csv' });
    expect((await exported()).at(-1)).toMatchObject({ action: 'admin.export', target: 'redeem-redemptions', after: { rows: 1, query: { status: 'all', searched: false } } });
    await request('codes', { format: 'csv', status: 'available' });
    expect((await exported()).at(-1)).toMatchObject({ action: 'redeem.batch.export', target: batchId, after: { codes: 1, status: 'available', searched: false } });
  });

  it('return no file when the audit record cannot be written', async () => {
    await db().execute(sql.raw(`
      create or replace function test_refuse_export_audit() returns trigger language plpgsql as $$
      begin
        if new.administrator_id = '${administratorId}' and new.action like '%export' then raise exception 'audit refused'; end if;
        return new;
      end $$`));
    await db().execute(sql.raw('create trigger test_refuse_export_audit before insert on admin_audit for each row execute function test_refuse_export_audit()'));
    const before = (await exported()).length;
    try {
      for (const name of EXPORTS) await expect(request(name, { format: 'csv', q: code }), name).rejects.toThrow();
    } finally {
      await db().execute(sql.raw('drop trigger test_refuse_export_audit on admin_audit'));
      await db().execute(sql.raw('drop function test_refuse_export_audit()'));
    }
    expect(await exported()).toHaveLength(before);
  });

  it('keep the row limit, with nothing recorded', async () => {
    const before = (await exported()).length;
    const load = vi.fn(async () => ({ items: [], total: CSV_MAX_ROWS + 1, page: 1, size: 20 }));
    const response = await listOrCsv(new Request('http://localhost:3000/?format=csv'), { id: administratorId }, load, { name: 'redeem-batches', headers: [], row: () => [] }, redeemBatchesView({}));
    expect(response.status).toBe(413);
    expect(load).toHaveBeenCalledOnce();
    expect(await exported()).toHaveLength(before);
  });
});
