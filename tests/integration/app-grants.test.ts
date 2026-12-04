/**
 * The report at the end of deploy/database/app-grants.sql, on a database that
 * has TOAST tables (any table with a text column) and sequences. The grants
 * themselves are not run here, and re0_app need not exist: the report is run
 * for an account that has the same rights. Locally that is current_user, which
 * may not create roles; where current_user is a superuser (CI), which has
 * every privilege whatever is revoked, it is a role made for the test.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { dropDatabase } from '../fixtures/drop-database';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;
const { db } = await import('@/lib/infra/db');
const { sql } = await import('drizzle-orm');

const script = readFileSync(join(process.cwd(), 'deploy', 'database', 'app-grants.sql'), 'utf8');
const select = script.slice(script.lastIndexOf('\nselect\n'));
/** The final `select`, for another account: `current_user` or a quoted role name. */
const reportFor = (account: string) => select.replaceAll("'re0_app'", account);
/** Each privilege check, with its guard, for current_user. */
const checks = reportFor('current_user').match(/case when[\s\S]*?else false end/g) ?? [];

const created: string[] = [];
const clients: pg.Client[] = [];
const roles: string[] = [];

/** An account with re0_app's rights on what the database holds now, and how to name it in SQL. */
async function accountLikeTheApp(client: pg.Client): Promise<{ sql: string; name: string }> {
  const { rows } = await client.query('select rolsuper from pg_roles where rolname = current_user');
  if (!rows[0].rolsuper) return { sql: 'current_user', name: 'current_user' };
  const role = uniqueName('grants_app').replace(/[^a-z0-9_]/gi, '_').toLowerCase();
  await client.query(`create role ${role} nologin`);
  roles.push(role);
  await client.query(`grant select, insert, update, delete on all tables in schema public to ${role}; grant usage, select on all sequences in schema public to ${role}`);
  return { sql: `'${role}'`, name: role };
}

async function databaseWithToast(): Promise<pg.Client> {
  const name = uniqueName('grants').replace(/[^a-z0-9_]/gi, '_').toLowerCase();
  await db().execute(sql.raw(`create database ${name}`));
  created.push(name);
  const url = new URL(TEST_DATABASE_URL!);
  url.pathname = `/${name}`;
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  clients.push(client);
  await client.query(`
    create table note (id serial primary key, body text not null);
    create table page (id bigint generated always as identity primary key, html text, data jsonb);
    create sequence counter;
    create schema other;
    create table other.item (id serial primary key, label text);
  `);
  return client;
}

afterAll(async () => {
  for (const client of clients) await client.end().catch(() => undefined);
  for (const name of created) await dropDatabase((statement) => db().execute(sql.raw(statement)), name);
  for (const role of roles) await db().execute(sql.raw(`drop role if exists ${role}`));
});

describeWithDb('app-grants.sql report', () => {
  it('runs on a database with TOAST tables and counts only public tables and sequences', async () => {
    const client = await databaseWithToast();
    const { rows: toast } = await client.query(`select count(*)::int as n from pg_class where relkind = 't'`);
    expect(toast[0].n).toBeGreaterThan(0);

    const account = await accountLikeTheApp(client);
    const { rows } = await client.query(reportFor(account.sql));
    expect(rows).toEqual([{ public_tables: '2', public_tables_without_rights: '0', sequences_without_rights: '0' }]);

    await client.query(`revoke usage, select on sequence counter from ${account.name}`);
    const { rows: after } = await client.query(reportFor(account.sql));
    expect(after[0].sequences_without_rights).toBe('1');
  });

  it('never calls a privilege check on a relation of the wrong kind, whatever order Postgres picks', async () => {
    const client = await databaseWithToast();
    const { rows } = await client.query(`select c.oid from pg_class c where c.relkind = 't' limit 1`);
    /* Why the guard matters: unguarded, the sequence check fails on a TOAST table. */
    await expect(client.query(`select has_sequence_privilege(current_user, $1::oid, 'usage')`, [rows[0].oid])).rejects.toThrow(/not a sequence/);

    expect(checks).toHaveLength(2);
    /* Every relation in the database, system ones and TOAST tables included, with no other filter. */
    for (const check of checks) {
      await expect(client.query(`select count(*) filter (where ${check}) as n from pg_class c`)).resolves.toBeTruthy();
    }
  });
});
