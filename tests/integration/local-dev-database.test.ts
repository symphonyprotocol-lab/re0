import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readState } from '../../scripts/dev/database.mjs';
import { localMigrations } from '../../scripts/migration-journal.mjs';
import { TEST_DATABASE_URL } from './setup';

/* What `npm run dev` reads before it starts, through the same proxy. The suite's database has its tables but no journal. */
describe.skipIf(!TEST_DATABASE_URL)('the local database check', () => {
  const migrations = resolve('db/migrations');

  it('reports every migration as missing without a journal, and changes nothing', async () => {
    const read = () => readState(TEST_DATABASE_URL!, process.env.TEST_WS_PROXY!, migrations);
    const state = await read();
    expect(state.database).toBe(new URL(TEST_DATABASE_URL!).pathname.slice(1));
    expect(state.owner).not.toBe('');
    expect(state.missing).toEqual(localMigrations(migrations).map((migration) => migration.tag));
    expect(state.skipped).toEqual([]);
    expect(await read()).toEqual(state);
  });

  it('fails when nothing answers', async () => {
    await expect(readState(TEST_DATABASE_URL!, '127.0.0.1:1/v2', migrations)).rejects.toThrow();
  });
});
