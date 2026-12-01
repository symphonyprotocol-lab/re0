/**
 * A GitHub connection whose token cannot be opened: production drops it (its
 * key was rotated); anywhere else it stays exactly as it was, and opens again
 * with the right key.
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_DATABASE_URL, uniqueName } from './setup';

const { createSession } = await import('@/lib/services/auth');
const { db, schema } = await import('@/lib/infra/db');

const KEY = randomBytes(32).toString('hex');
const OTHER_KEY = randomBytes(32).toString('hex');
const TOKEN = 'ghu_made_up_token';

/** The service as a server started with this key has it: the derived key is kept per process. */
async function startedWith(key: string) {
  vi.resetModules();
  vi.stubEnv('ADMIN_SECRET_KEY', key);
  return import('@/lib/services/connections');
}

/** Every column and the row's version: writing the same values again would change the version. */
async function row(userId: string) {
  const { rows } = await db().execute(sql`select xmin::text, ctid::text, to_jsonb(${schema.githubConnection}) as columns from ${schema.githubConnection} where ${schema.githubConnection.userId} = ${userId}`);
  return rows;
}

describe.skipIf(!TEST_DATABASE_URL)('a GitHub token and its key', () => {
  const users: string[] = [];
  const user = async (connected = true) => {
    const name = uniqueName('ghkey');
    const { userId } = await createSession({ provider: 'github', subject: name, handle: name, email: `${name}@example.test`, displayName: 'G', avatarUrl: null }, 'en', '/');
    users.push(userId);
    if (connected) await (await startedWith(KEY)).saveGithubConnection(userId, { accessToken: TOKEN, login: 'made-up', scope: 'repo' });
    return userId;
  };
  beforeAll(() => vi.stubEnv('ADMIN_SECRET_KEY', KEY));
  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => {
    for (const id of users) await db().execute(sql`delete from ${schema.githubConnection} where ${schema.githubConnection.userId} = ${id}`);
  });

  for (const mode of ['development', 'test', 'production']) {
    const kept = mode !== 'production';

    it(`${mode}: a readable token is returned, and nothing is written`, async () => {
      const userId = await user();
      const before = await row(userId);
      const { githubTokenFor } = await startedWith(KEY);
      vi.stubEnv('NODE_ENV', mode);
      expect(await githubTokenFor(userId)).toBe(TOKEN);
      expect(await row(userId)).toEqual(before);
      expect(before).toHaveLength(1);
    });

    it(`${mode}: no connection answers null, and makes none`, async () => {
      const userId = await user(false);
      const { githubTokenFor } = await startedWith(KEY);
      vi.stubEnv('NODE_ENV', mode);
      expect(await githubTokenFor(userId)).toBeNull();
      expect(await row(userId)).toEqual([]);
    });

    it(`${mode}: with another key the connection is ${kept ? 'left exactly as it was, and opens again with the right one' : 'dropped'}`, async () => {
      const userId = await user();
      const before = await row(userId);
      const wrong = await startedWith(OTHER_KEY);
      vi.stubEnv('NODE_ENV', mode);
      expect(await wrong.githubTokenFor(userId)).toBeNull();
      expect(await wrong.githubTokenFor(userId)).toBeNull();
      expect(await row(userId)).toEqual(kept ? before : []);
      const right = await startedWith(KEY);
      expect(await right.githubTokenFor(userId)).toBe(kept ? TOKEN : null);
      expect(await row(userId)).toEqual(kept ? before : []);
    });

    it(`${mode}: a damaged token is ${kept ? 'left exactly as it was' : 'dropped'}`, async () => {
      for (const damage of ['not sealed', 'bm90.c2VhbGVk', '.']) {
        const userId = await user();
        await db().execute(sql`update ${schema.githubConnection} set encrypted_token = ${damage} where ${schema.githubConnection.userId} = ${userId}`);
        const before = await row(userId);
        const { githubTokenFor } = await startedWith(KEY);
        vi.stubEnv('NODE_ENV', mode);
        expect(await githubTokenFor(userId)).toBeNull();
        expect(await row(userId)).toEqual(kept ? before : []);
        vi.unstubAllEnvs();
      }
    });
  }
});
