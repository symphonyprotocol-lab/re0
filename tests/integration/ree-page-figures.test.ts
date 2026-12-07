/**
 * The Ree page's figures (lib/services/ree-page.ts): its live sources by
 * status, so 知识已就绪 shows only when all of them are ready -- a paused
 * source or one in the trash never counts -- and the Ree's own state, which
 * the owner's preview shows. The counts are the owner's alone: anyone else's
 * page gets none.
 */
import { describe, expect, it } from 'vitest';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { publishForTest } from '../fixtures/publish';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const rees = await import('@/lib/services/rees');
const { reePageFigures } = await import('@/lib/services/ree-page');
const { knowledgeReadiness } = await import('@/lib/domain/my-rees');
const { db, schema } = await import('@/lib/infra/db');
const { newReeDraft } = await import('@/lib/domain/ree');

type Status = (typeof schema.knowledge.$inferInsert)['status'];

async function person() {
  const subject = uniqueName('rpf');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: subject, avatarUrl: null }, 'zh', '/');
  return userId;
}

async function ree(ownerId: string, isPublic: boolean) {
  await rees.saveDraft(ownerId, { ...newReeDraft(), name: uniqueName('Figures').slice(0, 40), description: 'A Ree with figures.', category: 'business', isPublic, step: 4, reached: 4 });
  const { ree: made } = await rees.createReeFromDraft(ownerId);
  return made.id;
}

async function source(reeId: string, status: Status, state: { enabled?: boolean; deleted?: boolean } = {}) {
  const title = uniqueName('Source');
  await db().insert(schema.knowledge).values({ reeId, kind: 'page', title, originalTitle: title, status, enabled: state.enabled ?? true, deletedAt: state.deleted ? new Date() : null });
}

describeWithDb('the Ree page figures', () => {
  it('counts live sources by status: ready only when every one is', async () => {
    const ownerId = await person();
    const reeId = await ree(ownerId, false);
    await source(reeId, 'ready');
    await source(reeId, 'ready');
    await source(reeId, 'failed', { enabled: false });
    await source(reeId, 'processing', { deleted: true });
    let figures = await reePageFigures({ id: reeId, ownerId }, { knowledge: true });
    expect(figures.knowledge).toEqual({ total: 2, ready: 2, processing: 0, failed: 0 });
    expect(knowledgeReadiness(figures.knowledge!)).toBe('ready');
    expect(figures.state).toBe('private');

    await source(reeId, 'pending');
    await source(reeId, 'processing');
    figures = await reePageFigures({ id: reeId, ownerId }, { knowledge: true });
    expect(figures.knowledge).toEqual({ total: 4, ready: 2, processing: 2, failed: 0 });
    expect(knowledgeReadiness(figures.knowledge!)).toBe('processing');

    await source(reeId, 'failed');
    figures = await reePageFigures({ id: reeId, ownerId }, { knowledge: true });
    expect(figures.knowledge).toEqual({ total: 5, ready: 2, processing: 2, failed: 1 });
    expect(knowledgeReadiness(figures.knowledge!)).toBe('failed');
    /* A visitor's page is not told. */
    expect((await reePageFigures({ id: reeId, ownerId })).knowledge).toBeNull();
  });

  it('says whether it is published', async () => {
    const ownerId = await person();
    const reeId = await ree(ownerId, true);
    expect((await reePageFigures({ id: reeId, ownerId })).state).toBe('unpublished');
    await publishForTest(ownerId, reeId);
    expect((await reePageFigures({ id: reeId, ownerId })).state).toBe('published');
  });
});
