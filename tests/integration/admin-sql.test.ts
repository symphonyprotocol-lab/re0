/**
 * The console's SQL page (lib/services/admin-sql.ts, /api/admin/sql): only
 * an administrator from the same origin; read-only really is read-only; a
 * write needs a fresh TOTP code; every run is cut by time, rows and size,
 * and leaves an audit row with its SQL. The limits are lowered here so the
 * tests run fast; the page's own are checked in the unit tests.
 */
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, desc, eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { base32Decode, randomTotpSecret, totpCounter, TOTP_STEP_SECONDS } from '@/lib/domain/totp';

vi.mock('@/lib/domain/sql-console', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/domain/sql-console')>();
  return { ...real, SQL_CONSOLE_LIMITS: { ...real.SQL_CONSOLE_LIMITS, timeoutMs: 1_500, lockTimeoutMs: 500, maxRows: 5, maxChars: 200, maxCellChars: 50 } };
});

const session = vi.hoisted(() => ({ token: null as string | null }));
vi.mock('next/headers', async () => {
  const { ADMIN_SESSION_COOKIE } = await import('@/lib/http/cookies');
  return {
    cookies: async () => ({ get: (name: string) => (name === ADMIN_SESSION_COOKIE && session.token ? { value: session.token } : undefined) }),
    headers: async () => new Headers(),
  };
});

const { db, schema } = await import('@/lib/infra/db');
const { sealCredential } = await import('@/lib/infra/crypto/credentials');
const { openAdminSession } = await import('@/lib/services/admin');
const { runConsoleSql, SqlConsoleError, sqlRunsInFlight } = await import('@/lib/services/admin-sql');
const route = await import('@/app/api/admin/sql/route');

const suite = TEST_DATABASE_URL ? describe : describe.skip;
const base = 'http://localhost:3000';
const secret = randomTotpSecret();
let administrator: typeof schema.administrator.$inferSelect;

/** RFC 6238, apart from the code under test. */
async function code(at = new Date()): Promise<string> {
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

/** A moment `n` TOTP steps from now, for a code no earlier test has spent. */
function stepsAhead(n: number): Date {
  return new Date(Date.now() + n * TOTP_STEP_SECONDS * 1000);
}

function post(payload: unknown, origin = base) {
  return new NextRequest(`${base}/api/admin/sql`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
}

async function audits() {
  return db().select().from(schema.adminAudit).where(eq(schema.adminAudit.administratorId, administrator.id)).orderBy(desc(schema.adminAudit.createdAt), desc(schema.adminAudit.id));
}

async function lastAudit() {
  return (await audits())[0]!;
}

async function read(text: string) {
  return runConsoleSql(administrator, { sql: text, mode: 'read' });
}

suite('the console SQL page', () => {
  const table = `sql_console_${uniqueName('t').replaceAll('-', '_')}`;

  beforeAll(async () => {
    vi.stubEnv('APP_BASE_URL', base);
    const [row] = await db()
      .insert(schema.administrator)
      .values({ name: 'SQL', email: `${uniqueName('sql-admin')}@example.test`, passwordHash: 'x', totpSecretCipher: await sealCredential(secret, 'totp') })
      .returning();
    administrator = row!;
    await db().execute(sql.raw(`create table ${table} (id int primary key, label text)`));
    await db().execute(sql.raw(`insert into ${table} values (1, 'one'), (2, null)`));
  });

  afterAll(async () => {
    session.token = null;
    await db().execute(sql.raw(`drop table if exists ${table}`));
    vi.unstubAllEnvs();
  });

  it('answers only a signed-in administrator, and a POST only from the same origin', async () => {
    session.token = null;
    expect((await route.POST(post({ sql: 'select 1', mode: 'read' }))).status).toBe(401);
    session.token = (await openAdminSession(administrator.id)).token;
    const crossed = await route.POST(post({ sql: 'select 1', mode: 'read' }, 'https://attacker.test'));
    expect(crossed.status).toBe(403);
    expect(await audits()).toEqual([]);

    const response = await route.POST(post({ sql: `select id, label, now() as at from ${table} order by id;`, mode: 'read' }));
    expect(response.status).toBe(200);
    const { outcome } = await response.json();
    expect(outcome).toMatchObject({ ok: true, mode: 'read', command: 'SELECT', rowCount: 2, truncated: null });
    expect(outcome.columns).toEqual([
      { name: 'id', type: 'integer' },
      { name: 'label', type: 'text' },
      { name: 'at', type: 'timestamp with time zone' },
    ]);
    expect(outcome.rows.map((row: string[]) => row.slice(0, 2))).toEqual([['1', 'one'], ['2', null]]);
    expect(outcome.rows[0][2]).toMatch(/\+00$/);

    expect((await route.POST(post({ sql: '  ', mode: 'read' }))).status).toBe(422);
    expect((await route.POST(post({ sql: 'select 1', mode: 'admin' }))).status).toBe(422);
    expect((await route.POST(post({ sql: `select '${'x'.repeat(50_001)}'`, mode: 'read' }))).status).toBe(422);
  });

  it('records every run with its SQL, rows and time', async () => {
    await read(`select * from ${table}`);
    const row = await lastAudit();
    expect(row).toMatchObject({ action: 'sql.read', target: 'SELECT' });
    expect(row.after).toMatchObject({ sql: `select * from ${table}`, rows: 2, truncated: null });
    expect(typeof (row.after as { durationMs: number }).durationMs).toBe('number');

    const failed = await read('select * from no_such_table_here');
    expect(failed).toMatchObject({ ok: false, error: { code: '42P01', timeout: false } });
    expect((await lastAudit()).after).toMatchObject({ sql: 'select * from no_such_table_here', error: { code: '42P01' } });
  });

  it('lets the database refuse every write in read-only mode', async () => {
    for (const statement of [
      `update ${table} set label = 'changed'`,
      `insert into ${table} values (3, 'three')`,
      `delete from ${table}`,
      `create table ${table}_more (id int)`,
      `with gone as (delete from ${table} returning id) select * from gone`,
    ]) {
      const outcome = await read(statement);
      expect(outcome.ok, statement).toBe(false);
    }
    expect(await read(`update ${table} set label = 'changed'`)).toMatchObject({ ok: false, error: { code: '25006' } });
    /* It cannot switch the transaction to read-write, by SET or by set_config. */
    expect((await read('set transaction read write')).ok).toBe(false);
    expect((await read(`select set_config('transaction_read_only', 'off', true)`)).ok).toBe(false);
    const rows = await db().execute(sql.raw(`select id, label from ${table} order by id`));
    expect(rows.rows).toEqual([{ id: 1, label: 'one' }, { id: 2, label: null }]);
  });

  it('runs one statement only', async () => {
    const outcome = await read(`select 1; update ${table} set label = 'x'`);
    expect(outcome).toMatchObject({ ok: false, error: { code: '42601' } });
    expect((await db().execute(sql.raw(`select count(*)::int as n from ${table} where label = 'x'`))).rows).toEqual([{ n: 0 }]);
  });

  it('runs other statements as themselves and gives positions in the text as typed', async () => {
    const explained = await read(`explain select * from ${table}`);
    expect(explained).toMatchObject({ ok: true, command: 'EXPLAIN' });
    expect(explained.ok && explained.columns[0]!.name).toBe('QUERY PLAN');
    expect(await read('show statement_timeout')).toMatchObject({ ok: true, command: 'SHOW', rows: [['1500ms']] });
    const typo = await read('\n  selec 1');
    expect(typo).toMatchObject({ ok: false, error: { code: '42601', position: 4 } });
    /* An error in a query is found when it is planned, behind the cursor's prefix. */
    expect(await read(`select nosuch from ${table}`)).toMatchObject({ ok: false, error: { code: '42703', position: 8 } });
  });

  it('cancels a statement past the timeout, read through the cursor or run as itself', async () => {
    const started = Date.now();
    const slow = await read('select pg_sleep(5)');
    expect(slow).toMatchObject({ ok: false, error: { code: '57014', timeout: true } });
    const explained = await read('explain analyze select pg_sleep(5)');
    expect(explained).toMatchObject({ ok: false, error: { code: '57014', timeout: true } });
    expect(Date.now() - started).toBeLessThan(6_000);
    expect((await lastAudit()).after).toMatchObject({ error: { code: '57014' } });
  });

  it('shows at most the row limit and the size limit', async () => {
    const many = await read('select n from generate_series(1, 100000) as n');
    expect(many).toMatchObject({ ok: true, truncated: 'rows', rowCount: 5 });
    expect(many.ok && many.rows).toEqual([['1'], ['2'], ['3'], ['4'], ['5']]);
    const wide = await read(`select repeat('x', 45) from generate_series(1, 9)`);
    expect(wide).toMatchObject({ ok: true, truncated: 'size', cellsCut: false });
    expect(wide.ok && wide.rows.length).toBe(4);
    /* Postgres cuts each cell before sending it: a cell of ten million characters arrives as 51. */
    const huge = await read(`select repeat('y', 10000000) as big, 'small' as small`);
    expect(huge).toMatchObject({ ok: true, cellsCut: true, truncated: null });
    expect(huge.ok && huge.rows).toEqual([['y'.repeat(50), 'small']]);
    expect(huge.ok && huge.columns.map((column) => column.type)).toEqual(['text', 'text']);
    /* A statement that is not a query is cut after it runs. */
    const explained = await read('explain (format text) select * from generate_series(1, 10) a join generate_series(1, 10) b on a = b join generate_series(1, 10) c on b = c');
    expect(explained).toMatchObject({ ok: true, command: 'EXPLAIN', truncated: 'rows' });
    expect(explained.ok && explained.rows.length).toBe(5);
    expect((await lastAudit()).after).toMatchObject({ command: 'EXPLAIN' });
  });

  it('refuses more runs at once than it allows', async () => {
    session.token = (await openAdminSession(administrator.id)).token;
    const slow = [read('select pg_sleep(0.4)'), read('select pg_sleep(0.4)')];
    expect(sqlRunsInFlight()).toBe(2);
    await expect(read('select 1')).rejects.toMatchObject({ code: 'busy' });
    const response = await route.POST(post({ sql: 'select 1', mode: 'read' }));
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: 'busy' });
    await Promise.all(slow);
    expect(sqlRunsInFlight()).toBe(0);
  });

  it('refuses statements that open or end a transaction', async () => {
    for (const statement of ['commit', 'rollback', 'begin', 'savepoint x', 'release savepoint re0_sql', '/* note */ -- more\n  COMMIT', "prepare transaction 'held'", 'end']) {
      const outcome = await read(statement);
      expect(outcome, statement).toMatchObject({ ok: false, error: { refused: 'transaction_control' } });
    }
    expect((await lastAudit()).after).toMatchObject({ error: { code: 'transaction_control' } });
    /* A prepared statement is not a transaction. */
    expect(await read('prepare re0_p as select 1')).toMatchObject({ ok: true, command: 'PREPARE' });
  });

  it('shows values as Postgres prints them, through the cut', async () => {
    const outcome = await read(`select true as yes, '10.0.0.1'::inet as address, 'ab'::char(3) as padded, row(null, null) as empty_row, null::int as nothing, '{"a": 1}'::jsonb as data -- trailing note`);
    expect(outcome).toMatchObject({ ok: true, rows: [['t', '10.0.0.1', 'ab ', '(,)', null, '{"a": 1}']] });
    expect(outcome.ok && outcome.columns.map((column) => column.type)).toEqual(['boolean', 'inet', 'character', 'record', 'integer', 'jsonb']);
  });

  it('gives a query’s own error when it cannot be read through the cut', async () => {
    /* Planned as a query, refused inside a subquery: FOR UPDATE is not allowed with an aggregate there either way, so this checks only that the error is the statement's, not a missing cursor. */
    const outcome = await read(`select * from ${table} where id = 0 limit 1 for update`);
    expect(outcome.ok === false ? outcome.error.code : 'ok').not.toBe('34000');
  });

  it('writes only with a fresh TOTP code, and commits the write with its audit row', async () => {
    const update = `update ${table} set label = 'written' where id = 1`;
    await expect(runConsoleSql(administrator, { sql: update, mode: 'write' })).rejects.toBeInstanceOf(SqlConsoleError);
    expect(await lastAudit()).toMatchObject({ action: 'sql.write', after: { sql: update, refused: 'totp' } });
    await expect(runConsoleSql(administrator, { sql: update, mode: 'write', code: '000000' === (await code()) ? '111111' : '000000' })).rejects.toMatchObject({ code: 'totp' });
    expect(await lastAudit()).toMatchObject({ action: 'sql.write', after: { sql: update, refused: 'totp' } });
    expect((await db().execute(sql.raw(`select label from ${table} where id = 1`))).rows).toEqual([{ label: 'one' }]);

    const now = await code();
    const written = await runConsoleSql(administrator, { sql: update, mode: 'write', code: now });
    expect(written).toMatchObject({ ok: true, mode: 'write', command: 'UPDATE', rowCount: 1 });
    expect((await db().execute(sql.raw(`select label from ${table} where id = 1`))).rows).toEqual([{ label: 'written' }]);
    expect(await lastAudit()).toMatchObject({ action: 'sql.write', target: 'UPDATE', after: { sql: update, rows: 1 } });

    /* The code is spent: the same one again is refused. */
    await expect(runConsoleSql(administrator, { sql: update, mode: 'write', code: now })).rejects.toMatchObject({ code: 'totp' });

    /* A write that fails is rolled back and recorded with its error. */
    const failed = await runConsoleSql(administrator, { sql: `insert into ${table} values (1, 'duplicate')`, mode: 'write', code: await code(stepsAhead(1)) }, stepsAhead(1));
    expect(failed).toMatchObject({ ok: false, error: { code: '23505' } });
    expect((await lastAudit()).after).toMatchObject({ error: { code: '23505' } });

    /* Typed COMMIT or ROLLBACK in write mode is refused and rolled back too. */
    const control = await runConsoleSql(administrator, { sql: 'rollback', mode: 'write', code: await code(stepsAhead(2)) }, stepsAhead(2));
    expect(control).toMatchObject({ ok: false, error: { refused: 'transaction_control' } });
  });

  it('rolls a write back when its audit row cannot be written', async () => {
    /* The update runs; then the transaction is made read-only, so the audit row inside it fails. */
    const sneaky = `with u as (update ${table} set label = 'unaudited' where id = 2 returning 1) select set_config('transaction_read_only', 'on', true) from u`;
    const outcome = await runConsoleSql(administrator, { sql: sneaky, mode: 'write', code: await code(stepsAhead(3)) }, stepsAhead(3));
    expect(outcome).toMatchObject({ ok: false, error: { code: '25006' } });
    expect((await db().execute(sql.raw(`select label from ${table} where id = 2`))).rows).toEqual([{ label: null }]);
    expect(await lastAudit()).toMatchObject({ action: 'sql.write', after: { sql: sneaky, error: { code: '25006' } } });
  });

  it('runs a write-mode query to the end before it commits', async () => {
    const sequence = `${table}_seq`;
    await db().execute(sql.raw(`create sequence ${sequence}`));
    try {
      const outcome = await runConsoleSql(administrator, { sql: `select nextval('${sequence}') from generate_series(1, 50)`, mode: 'write', code: await code(stepsAhead(4)) }, stepsAhead(4));
      expect(outcome).toMatchObject({ ok: true, command: 'SELECT', rowCount: 50, truncated: 'rows' });
      expect(outcome.ok && outcome.rows).toEqual([['1'], ['2'], ['3'], ['4'], ['5']]);
      /* Every row ran once: none skipped, none run twice to find the columns. */
      expect((await db().execute(sql.raw(`select last_value::int as n from ${sequence}`))).rows).toEqual([{ n: 50 }]);
      expect(await lastAudit()).toMatchObject({ action: 'sql.write', after: { rows: 50 } });
    } finally {
      await db().execute(sql.raw(`drop sequence if exists ${sequence}`));
    }
  });

  it('never hands the statement’s connection back to the site', async () => {
    const name = uniqueName('sql-leak');
    const at = stepsAhead(5);
    const outcome = await runConsoleSql(administrator, { sql: `select set_config('application_name', '${name}', false)`, mode: 'write', code: await code(at) }, at);
    expect(outcome.ok).toBe(true);
    let open = 1;
    for (let tries = 0; tries < 20 && open > 0; tries += 1) {
      const result = await db().execute(sql`select count(*)::int as n from pg_stat_activity where application_name = ${name}`);
      open = (result.rows[0] as { n: number }).n;
      if (open) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(open).toBe(0);
  });

  it('records a run that cannot connect, and spends no code on it', async () => {
    const before = (await db().select({ last: schema.administrator.totpLastCounter }).from(schema.administrator).where(eq(schema.administrator.id, administrator.id)))[0]!.last;
    vi.stubEnv('DATABASE_URL', 'postgres://nobody:nothing@127.0.0.1:1/none');
    try {
      await expect(runConsoleSql(administrator, { sql: 'select 1', mode: 'write', code: await code(stepsAhead(6)) }, stepsAhead(6))).rejects.toThrow();
    } finally {
      vi.stubEnv('DATABASE_URL', TEST_DATABASE_URL!);
    }
    expect(await lastAudit()).toMatchObject({ action: 'sql.write', after: { sql: 'select 1', error: { message: 'could not connect' } } });
    const after = (await db().select({ last: schema.administrator.totpLastCounter }).from(schema.administrator).where(eq(schema.administrator.id, administrator.id)))[0]!.last;
    expect(after).toBe(before);
  });

  it('stops wrong codes after five in 15 minutes, and a code that cannot be one does not count', async () => {
    await db().delete(schema.rateBucket).where(sql`${schema.rateBucket.key} like ${`sql-console-totp%:${administrator.id}`}`);
    /* One moment for every try, so the tries never straddle two 15-minute windows. */
    const at = new Date(Math.floor(Date.now() / 900_000) * 900_000 + 1_000);
    const wrong = (await code(at)) === '000000' ? '111111' : '000000';
    for (const malformed of ['', '12', '1234567', 'abcdef']) {
      await expect(runConsoleSql(administrator, { sql: 'select 1', mode: 'write', code: malformed }, at)).rejects.toMatchObject({ code: 'totp' });
    }
    const hits = async () => (await db().select().from(schema.rateBucket).where(sql`${schema.rateBucket.key} like ${`sql-console-totp%:${administrator.id}`}`)).length;
    expect(await hits()).toBe(0);
    for (let tries = 0; tries < 5; tries += 1) {
      await expect(runConsoleSql(administrator, { sql: 'select 1', mode: 'write', code: wrong }, at)).rejects.toMatchObject({ code: 'totp' });
    }
    await expect(runConsoleSql(administrator, { sql: 'select 1', mode: 'write', code: wrong }, at)).rejects.toMatchObject({ code: 'too_many_attempts' });
    const refused = await db().select().from(schema.adminAudit).where(and(eq(schema.adminAudit.administratorId, administrator.id), eq(schema.adminAudit.action, 'sql.write')));
    expect(refused.some((row) => (row.after as { refused?: string }).refused === 'too_many_attempts')).toBe(true);
  });
});
