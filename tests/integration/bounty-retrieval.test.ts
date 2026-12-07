/**
 * A bounty's blind test answers from the knowledge as it was when the run
 * started (docs/design/bounties.md §3.2): the snapshot lists the sources and
 * a digest of each one's text; `unchangedSources` keeps those still
 * answerable with the same text, and `retrieve(…, { sources })` reads only
 * them, in both legs and in the source overviews. Renaming a source keeps
 * it; a source added, edited or disabled since is left out. Without
 * `sources`, nothing changes.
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
const { takeSnapshot, unchangedSources } = await import('@/lib/services/bounty-snapshot');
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
  disabled: 'Pliosaurs were short-necked marine reptiles; a pliosaur skull could be more than two metres long.',
};

async function source(userId: string, ree: { id: string }, title: string, content: string) {
  const id = await knowledge.addKnowledge(userId, ree, { kind: 'text', title, content });
  await knowledge.processKnowledge(id);
  return id;
}

describeWithDb('retrieval from a run’s snapshot', () => {
  it('leaves out sources added, edited or disabled since, keeps a renamed one, in every leg and in the overviews', async () => {
    const subject = uniqueName('asof');
    const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'A', avatarUrl: null }, 'en', '/');
    await rees.saveDraft(userId, { ...newReeDraft(), name: 'Marine reptiles', category: 'technology', step: 4, reached: 4 });
    const { ree } = await rees.createReeFromDraft(userId);
    const kept = await source(userId, ree, 'Mosasaurs', PAGES.kept);
    const changed = await source(userId, ree, 'Plesiosaurs', PAGES.changed);
    const disabled = await source(userId, ree, 'Pliosaurs', PAGES.disabled);

    const snapshot = await takeSnapshot(db(), ree.id, 'You answer about marine reptiles.');
    expect(snapshot.knowledge.map((item) => item.id).sort()).toEqual([kept, changed, disabled].sort());
    expect(snapshot.knowledge.every((item) => /^[0-9a-f]{64}$/.test(item.digest))).toBe(true);
    expect(snapshot.systemPromptDigest).toMatch(/^[0-9a-f]{64}$/);

    const added = await source(userId, ree, 'Ichthyosaurs', PAGES.added);
    /* Renamed (its `updated_at` moves): still the same text, still in the run. */
    await db().update(schema.knowledge).set({ title: 'Mosasaurs, renamed', updatedAt: new Date(Date.now() + 60_000) }).where(eq(schema.knowledge.id, kept));
    /* Edited: other text, out of the run. Disabled: out of the run. */
    await db().update(schema.knowledge).set({ content: `${PAGES.changed} Edited later.` }).where(eq(schema.knowledge.id, changed));
    await db().update(schema.knowledge).set({ enabled: false }).where(eq(schema.knowledge.id, disabled));

    const sources = await unchangedSources(db(), ree.id, snapshot);
    expect(sources).toEqual([kept]);
    expect(await unchangedSources(db(), ree.id, { knowledge: [] })).toEqual([]);

    const question = 'marine reptiles mosasaur plesiosaur ichthyosaur';
    const sourcesOf = (found: { passages: { knowledgeId: string }[] }) => [...new Set(found.passages.map((passage) => passage.knowledgeId))].sort();
    expect(sourcesOf(await retrieval.retrieve(ree.id, question))).toEqual([kept, changed, added].sort());
    const then = await retrieval.retrieve(ree.id, question, undefined, { sources });
    expect(sourcesOf(then)).toEqual([kept]);
    expect(then.passages.length).toBeGreaterThan(0);
    expect((await retrieval.retrieve(ree.id, question, undefined, { sources: [] })).passages).toEqual([]);

    /* A question about the sources themselves sees each source whole: still only the one. */
    const library = 'list all the sources about marine reptiles';
    const overviews = (found: { passages: { chunkId: string; knowledgeId: string }[] }) =>
      found.passages.filter((passage) => passage.chunkId.startsWith('overview:')).map((passage) => passage.knowledgeId).sort();
    expect(overviews(await retrieval.retrieve(ree.id, library))).toEqual([kept, changed, added].sort());
    expect(overviews(await retrieval.retrieve(ree.id, library, undefined, { sources }))).toEqual([kept]);
    expect(await retrieval.sourceOverviews(ree.id, [], sources)).toHaveLength(1);
  });
});
