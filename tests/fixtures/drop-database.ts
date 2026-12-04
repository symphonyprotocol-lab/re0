/**
 * Drops a database a test made, if it is there.
 *
 * Not `with (force)`: that also ends the server's own processes in the
 * database, such as autovacuum, which only a superuser may do, and the local
 * run is not one (scripts/test-database.mts). A plain drop has the server
 * stop autovacuum. New connections are refused first, so a body or pool
 * still running cannot connect again once its connections are ended. Only
 * this role's own are, whoever it is.
 *
 * `run` runs one statement, from another database and outside a transaction.
 */
export async function dropDatabase(run: (statement: string) => Promise<{ rows: unknown[] }>, name: string): Promise<void> {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`not a test's database name: ${name}`);
  /* A setup that failed before making it. */
  if ((await run(`select 1 from pg_database where datname = '${name}'`)).rows.length === 0) return;
  await run(`alter database "${name}" with allow_connections false`);
  await run(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${name}' and usesysid = current_user::regrole and pid <> pg_backend_pid()`);
  await run(`drop database if exists "${name}"`);
}
