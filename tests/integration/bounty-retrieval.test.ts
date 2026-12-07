/**
 * A bounty's blind test answers from the knowledge as it was when the run
 * started (docs/design/bounties.md §3.2): `retrieve(…, { asOf })` reads
 * only sources neither added nor changed after that moment, in both legs
 * and in the source overviews. Without `asOf`, nothing changes.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { startFakeOpenAi, type FakeOpenAi } from '../fixtures/fake-openai';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const knowledge = await import('@/lib/services/knowledge');
const rees = await import('@/lib/services/rees');
const retrieval = await import('@/lib/services/retrieval');
const { db, schema } = await import('@/lib/infra/db');
const { newReeDraft } = await import('@/lib/domain/ree');
const { forgetModelCache } = await import('@/lib/infra/ai/models');

let fake: FakeOpenAi;
beforeAll(async () => {
  fake = await startFakeOpenAi();
  pointModelsAt(fake.baseUrl);
  forgetModelCache();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await fake?.close();
});

const PAGES = {
  kept: 'Mosasaurs were marine reptiles of the Late Cretaceous; mosasaur jaws had a hinge that let them swallow large prey.',
  changed: 'Plesiosaurs were marine reptiles with four flippers; plesiosaur necks could hold more than seventy vertebrae.',
  added: 'Ichthyosaurs were marine reptiles shaped like dolphins; ichthyosaur eyes were the largest of any vertebrate.',
};

async function source(userId: string, ree: { id: string }, title: string, content: string) {
  const id = await knowledge.addKnowledge(userId, ree, { kind: 'text', title, content });
  await knowledge.processKnowledge(id);
  return id;
}

describeWithDb('retrieval as of a moment', () => {
  it('leaves out sources added or changed after it, in every leg and in the overviews', async () => {
    const subject = uniqueName('asof');
    const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'A', avatarUrl: null }, 'en', '/');
    await rees.saveDraft(userId, { ...newReeDraft(), name: 'Marine reptiles', category: 'technology', step: 4, reached: 4 });
    const { ree } = await rees.createReeFromDraft(userId);
    const kept = await source(userId, ree, 'Mosasaurs', PAGES.kept);
    const changed = await source(userId, ree, 'Plesiosaurs', PAGES.changed);

    /* The knowledge service stamps rows with the app's clock, as the runner will stamp its snapshot. */
    await new Promise((resolve) => setTimeout(resolve, 5));
    const snapshot = new Date();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const added = await source(userId, ree, 'Ichthyosaurs', PAGES.added);
    /* Changed after the snapshot: an edit or a refresh moves `updated_at`. */
    await db().update(schema.knowledge).set({ updatedAt: new Date(snapshot.getTime() + 1_000) }).where(eq(schema.knowledge.id, changed));

    const question = 'marine reptiles mosasaur plesiosaur ichthyosaur';
    const sourcesOf = (found: { passages: { knowledgeId: string }[] }) => [...new Set(found.passages.map((passage) => passage.knowledgeId))].sort();

    const now = await retrieval.retrieve(ree.id, question);
    expect(sourcesOf(now)).toEqual([kept, changed, added].sort());
    const then = await retrieval.retrieve(ree.id, question, undefined, { asOf: snapshot });
    expect(sourcesOf(then)).toEqual([kept]);
    expect(then.passages.length).toBeGreaterThan(0);

    /* A question about the sources themselves sees each source whole: still only the one. */
    const library = 'list all the sources about marine reptiles';
    const overviews = (found: { passages: { chunkId: string; knowledgeId: string }[] }) =>
      found.passages.filter((passage) => passage.chunkId.startsWith('overview:')).map((passage) => passage.knowledgeId).sort();
    expect(overviews(await retrieval.retrieve(ree.id, library))).toEqual([kept, changed, added].sort());
    expect(overviews(await retrieval.retrieve(ree.id, library, undefined, { asOf: snapshot }))).toEqual([kept]);
    expect(await retrieval.sourceOverviews(ree.id, [], snapshot)).toHaveLength(1);
  });
});
