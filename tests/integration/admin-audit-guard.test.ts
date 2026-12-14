/**
 * Migration 0117: admin_audit rows can only be added by an account that is not
 * the table's owner (the site's re0_app on the server), even when it holds
 * update and delete, which the server's deploy checks for. The owner (the
 * migrations) may still change them. Checking another account needs a role
 * made for the test, so that part runs only where current_user may create
 * roles (CI's superuser); locally it is skipped.
 */
import { afterAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { TEST_DATABASE_URL, uniqueName } from './setup';

const suite = TEST_DATABASE_URL ? describe : describe.skip;
const clients: pg.Client[] = [];
const roles: string[] = [];

async function connect(): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  clients.push(client);
  return client;
}

/** Runs `body` in a transaction that is always rolled back; returns the error it threw, if any. */
async function rolledBack(client: pg.Client, body: () => Promise<unknown>): Promise<{ code?: string; message: string } | null> {
  await client.query('begin');
  try {
    await body();
    return null;
  } catch (error) {
    return error as { code?: string; message: string };
  } finally {
    await client.query('rollback');
  }
}

async function mayCreateRoles(client: pg.Client): Promise<boolean> {
  const { rows } = await client.query('select rolsuper or rolcreaterole as may from pg_roles where rolname = current_user');
  return rows[0]?.may === true;
}

afterAll(async () => {
  const admin = clients[0];
  for (const role of roles) {
    await admin?.query(`drop owned by ${role}`).catch(() => undefined);
    await admin?.query(`drop role if exists ${role}`).catch(() => undefined);
  }
  for (const client of clients) await client.end().catch(() => undefined);
});

suite('admin_audit append-only guard', () => {
  it('has the statement trigger on update, delete and truncate', async () => {
    const client = await connect();
    const { rows } = await client.query(
      `select t.tgname, pg_get_triggerdef(t.oid) as def from pg_trigger t
        where t.tgrelid = 'public.admin_audit'::regclass and not t.tgisinternal`,
    );
    expect(rows.map((r) => r.tgname)).toEqual(['admin_audit_append_only']);
    expect(rows[0].def).toMatch(/BEFORE (?=.*UPDATE)(?=.*DELETE)(?=.*TRUNCATE).* FOR EACH STATEMENT/);
  });

  it("lets the table's owner change and remove rows", async () => {
    const client = await connect();
    const error = await rolledBack(client, async () => {
      const { rows } = await client.query(`insert into admin_audit (action, target) values ('sql.read', 'guard-owner') returning id`);
      const updated = await client.query(`update admin_audit set target = 'guard-owner-2' where id = $1`, [rows[0].id]);
      const deleted = await client.query(`delete from admin_audit where id = $1`, [rows[0].id]);
      expect([updated.rowCount, deleted.rowCount]).toEqual([1, 1]);
    });
    expect(error).toBeNull();
  });

  it('refuses update, delete and truncate by another account that holds those rights', async (context) => {
    const client = await connect();
    if (!(await mayCreateRoles(client))) context.skip();
    const role = uniqueName('audit_app').replace(/[^a-z0-9_]/gi, '_').toLowerCase();
    await client.query(`create role ${role} nologin`);
    roles.push(role);
    /* Since Postgres 16 a role's creator (if not a superuser) may not `set role` to it until it grants itself the role. */
    await client.query(`grant ${role} to current_user`);
    await client.query(`grant usage on schema public to ${role}`);
    await client.query(`grant select, insert, update, delete, truncate on table admin_audit to ${role}`);

    const { rows } = await client.query(`insert into admin_audit (action, target) values ('sql.read', 'guard-app') returning id`);
    const id = rows[0].id as string;
    try {
      const added = await rolledBack(client, async () => {
        await client.query(`set local role ${role}`);
        await client.query(`insert into admin_audit (action, target) values ('sql.read', 'guard-app-added')`);
      });
      expect(added).toBeNull();

      for (const statement of [
        `update admin_audit set target = 'rewritten' where id = '${id}'`,
        `delete from admin_audit where id = '${id}'`,
        `update admin_audit set target = 'none' where false`,
        'truncate admin_audit',
      ]) {
        const error = await rolledBack(client, async () => {
          await client.query(`set local role ${role}`);
          await client.query(statement);
        });
        expect(error, statement).toMatchObject({ code: '42501', message: 'admin_audit rows can only be added' });
      }
      const { rows: after } = await client.query('select target from admin_audit where id = $1', [id]);
      expect(after).toEqual([{ target: 'guard-app' }]);
    } finally {
      await client.query('delete from admin_audit where id = $1', [id]);
    }
  });
});
