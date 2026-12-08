/**
 * A Ree's publish date (`ree.published_at`, 0113), shown as 「11 月 30 日发布」
 * on its settings page (mock-up v47): every publish sets it -- the web's
 * publish check, a console restore -- and whatever stops the Ree being
 * published clears it, so a publish after that has a date of its own. MCP's
 * publish: mcp-publish.test.ts. The migration's backfill takes the latest
 * publish check of a Ree published now. No model is called.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { consoleAdministrator } from '../fixtures/console-administrator';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

/* The console rebuilds discovery after a takedown or restore; nothing here is about that. */
vi.mock('@/lib/services/profile', async (original) => ({ ...(await original<typeof import('@/lib/services/profile')>()), refreshProfile: vi.fn(async () => undefined) }));

const { db, schema } = await import('@/lib/infra/db');
const { createSession } = await import('@/lib/services/auth');
const { publishWithCheck } = await import('@/lib/services/publish-check');
const { deleteRee, setReePublished, setReesVisibility, updateRee } = await import('@/lib/services/rees');
const { restoreRee, takeDownRee } = await import('@/lib/services/admin-rees');
const { takeSnapshot } = await import('@/lib/services/bounty-snapshot');
const { SELF_TEST_FEE } = await import('@/lib/domain/self-test');

async function person() {
  const subject = uniqueName('pubat');
  return (await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'P', avatarUrl: null }, 'en', '/')).userId;
}

/** A public, unpublished Ree with one page whose domain the publish ticks. */
async function reeOf(ownerId: string) {
  const [ree] = await db()
    .insert(schema.ree)
    .values({ ownerId, name: 'Employment Law Q&A', slug: uniqueName('pubat'), isPublic: true, systemPrompt: 'Answer from the sources.', sampleQuestions: ['How many days of leave?', 'How is overtime paid?', 'Is notice needed?'] })
    .returning();
  const title = uniqueName('src');
  await db().insert(schema.knowledge).values({ reeId: ree!.id, kind: 'page', source: 'https://published-at.test/leave', title, originalTitle: title, status: 'ready', content: `Text of ${title}` });
  return ree!;
}

/** A finished, passed self-test of the Ree as it is now. */
async function passed(reeId: string, userId: string) {
  const [ree] = await db().select().from(schema.ree).where(eq(schema.ree.id, reeId));
  const [test] = await db()
    .insert(schema.reeSelfTest)
    .values({ reeId, userId, seed: 3, lang: 'en', snapshot: await takeSnapshot(db(), reeId, ree!.systemPrompt), feeCredits: SELF_TEST_FEE, status: 'passed', passed: true, finishedAt: new Date() })
    .returning();
  return test!;
}

async function publish(ownerId: string, reeId: string, now: Date) {
  const test = await passed(reeId, ownerId);
  const result = await publishWithCheck(ownerId, reeId, { via: 'web', selfTestId: test.id, rights: { domains: ['published-at.test'] } }, now);
  expect(result).toMatchObject({ ok: true, ree: { isPublished: true } });
  return result;
}

async function row(reeId: string) {
  const [ree] = await db().select().from(schema.ree).where(eq(schema.ree.id, reeId));
  return ree!;
}

describeWithDb('a Ree’s publish date', () => {
  it('is set by a publish, the same time as its record, and cleared by unpublishing; publishing again gives a new one', async () => {
    const owner = await person();
    const ree = await reeOf(owner);
    expect(ree.publishedAt).toBeNull();

    const first = new Date('2026-11-30T03:00:00Z');
    const done = await publish(owner, ree.id, first);
    expect((await row(ree.id)).publishedAt).toEqual(first);
    const [record] = await db().select().from(schema.reePublishCheck).where(eq(schema.reePublishCheck.reeId, ree.id));
    expect(record).toMatchObject({ id: (done as { recordId: string }).recordId, createdAt: first });
    /* Published already: handed back as it is, the date unchanged. */
    expect(await publishWithCheck(owner, ree.id, { via: 'web', selfTestId: null, rights: {} }, new Date('2026-12-01T00:00:00Z'))).toMatchObject({ ok: true, recordId: null, ree: { publishedAt: first } });

    expect(await setReePublished(owner, ree.id, false)).toMatchObject({ isPublished: false, publishedAt: null });
    const second = new Date('2026-12-05T08:30:00Z');
    await publish(owner, ree.id, second);
    expect((await row(ree.id)).publishedAt).toEqual(second);
  });

  it('stays through a save that keeps it public, and goes with it when settings or a batch make it private', async () => {
    const owner = await person();
    const ree = await reeOf(owner);
    const at = new Date('2026-11-20T00:00:00Z');
    await publish(owner, ree.id, at);
    const fields = { ...(await row(ree.id)), coverBlob: undefined };

    expect(await updateRee(owner, ree.id, { ...fields, description: 'Still public.' })).toMatchObject({ isPublished: true, publishedAt: at });
    expect(await updateRee(owner, ree.id, { ...fields, isPublic: false })).toMatchObject({ isPublished: false, publishedAt: null });
    expect(await updateRee(owner, ree.id, { ...fields, isPublic: true })).toMatchObject({ isPublished: false, publishedAt: null });

    await publish(owner, ree.id, at);
    await setReesVisibility(owner, [ree.id], true);
    expect(await row(ree.id)).toMatchObject({ isPublished: true, publishedAt: at });
    await setReesVisibility(owner, [ree.id], false);
    expect(await row(ree.id)).toMatchObject({ isPublished: false, publishedAt: null });
  });

  it('goes with a takedown; a restore that publishes it again dates it then; deleting clears it', async () => {
    const owner = await person();
    const admin = await consoleAdministrator();
    const ree = await reeOf(owner);
    await publish(owner, ree.id, new Date('2026-11-01T00:00:00Z'));

    await takeDownRee(admin.id, ree.id, 'Rights claim', new Date('2026-11-10T00:00:00Z'));
    expect(await row(ree.id)).toMatchObject({ isPublished: false, publishedAt: null });
    const restored = new Date('2026-11-12T00:00:00Z');
    await restoreRee(admin.id, ree.id, 'Rights cleared', restored);
    expect(await row(ree.id)).toMatchObject({ isPublished: true, publishedAt: restored });

    /* Taken down before its owner published it: restored unpublished, still with no date. */
    const draft = await reeOf(owner);
    await takeDownRee(admin.id, draft.id, 'Rights claim');
    await restoreRee(admin.id, draft.id, 'Rights cleared');
    expect(await row(draft.id)).toMatchObject({ isPublic: true, isPublished: false, publishedAt: null });

    expect(await deleteRee(owner, ree.id)).toBe(true);
    expect(await row(ree.id)).toMatchObject({ isPublished: false, publishedAt: null });
  });

  it('is backfilled by 0113 from the latest publish check of a Ree published now, and only that; running it again changes nothing', async () => {
    const owner = await person();
    const now = await reeOf(owner);
    const earlier = new Date('2026-10-01T00:00:00Z');
    const latest = new Date('2026-11-15T00:00:00Z');
    await publish(owner, now.id, earlier);
    await setReePublished(owner, now.id, false);
    await publish(owner, now.id, latest);
    /* Unpublished since: its record is of a publish that is over. */
    const gone = await reeOf(owner);
    await publish(owner, gone.id, earlier);
    /* Published before 0107: no record at all. */
    const legacy = await reeOf(owner);
    /* What the version without the column left: published, no date. */
    await db().update(schema.ree).set({ publishedAt: null }).where(eq(schema.ree.id, now.id));
    await db().update(schema.ree).set({ isPublished: false, publishedAt: null }).where(eq(schema.ree.id, gone.id));
    await db().update(schema.ree).set({ isPublished: true, publishedAt: null }).where(eq(schema.ree.id, legacy.id));
    /* Already dated: left as it is. */
    const dated = await reeOf(owner);
    const own = new Date('2026-11-25T00:00:00Z');
    await publish(owner, dated.id, own);

    const steps = readFileSync('db/migrations/0113_ree_published_at.sql', 'utf8').split('--> statement-breakpoint');
    expect(steps).toHaveLength(2);
    for (let round = 0; round < 2; round += 1) {
      for (const step of steps) await db().execute(sql.raw(step));
      expect((await row(now.id)).publishedAt).toEqual(latest);
      expect((await row(gone.id)).publishedAt).toBeNull();
      expect((await row(legacy.id)).publishedAt).toBeNull();
      expect((await row(dated.id)).publishedAt).toEqual(own);
    }
  });
});
