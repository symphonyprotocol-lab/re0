/**
 * A Ree's statistics page's top lists (lib/services/statistics.ts
 * `topQuestions`, `topSources`; mock-up v47 `rs-tops`): the questions and
 * cited sources of the period's saved answers -- the answers 明细 lists, so
 * never the owner's 试问 or a private post -- counted on the UTC+8
 * calendar, ties to the most recent, questions grouped once trimmed,
 * spaces collapsed, case and a closing question mark ignored.
 */
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { TEST_DATABASE_URL, uniqueName } from './setup';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const rees = await import('@/lib/services/rees');
const knowledge = await import('@/lib/services/knowledge');
const statistics = await import('@/lib/services/statistics');
const { db, schema } = await import('@/lib/infra/db');
const { newReeDraft } = await import('@/lib/domain/ree');

const NOW = new Date('2027-01-12T04:00:00Z');

async function person() {
  const subject = uniqueName('tops');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: subject, avatarUrl: null }, 'en', '/');
  return userId;
}

async function ownedRee(ownerId: string) {
  await rees.saveDraft(ownerId, { ...newReeDraft(), name: uniqueName('Tops').slice(0, 40), category: 'business', step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(ownerId);
  return ree;
}

type Cited = { knowledgeId: string; title: string };
type Options = { at?: string; source?: 'post' | 'api' | 'visitor' | 'test'; visibility?: 'public' | 'private'; state?: 'answered' | 'failed'; cites?: Cited[] };

/** One saved answer by `reeId` to `question`, at `at` (UTC). */
async function answered(reeId: string, userId: string, question: string, options: Options = {}) {
  const at = new Date(options.at ?? '2027-01-10T02:00:00Z');
  const [post] = await db()
    .insert(schema.post)
    .values({ userId: options.source === 'visitor' ? null : userId, source: options.source ?? 'post', question, lang: 'en', visibility: options.source === 'test' || options.source === 'api' ? 'private' : (options.visibility ?? 'public'), status: 'published', publishedAt: at, answerState: 'done', createdAt: at })
    .returning({ id: schema.post.id });
  const citations = (options.cites ?? []).map((cite, index) => ({ index: index + 1, knowledgeId: cite.knowledgeId, title: cite.title, kind: 'document' as const, locator: {}, excerpt: 'x' }));
  await db().insert(schema.postAnswer).values({ postId: post!.id, reeId, state: options.state ?? 'answered', text: 'An answer [1].', answeredAt: at, createdAt: at, citations });
}

const day = (reeId: string, date: string) => statistics.reeStatistics(reeId, statistics.statisticsQuery({ period: 'day', date }, NOW), { withIncome: true });
const all = (reeId: string) => statistics.reeStatistics(reeId, statistics.statisticsQuery({}, NOW), { withIncome: true });

describeWithDb('a Ree statistics page’s top lists', () => {
  it('groups the same question however it is spaced, cased or closed, with its latest wording', async () => {
    const owner = await person();
    const asker = await person();
    const ree = await ownedRee(owner);
    await answered(ree.id, asker, 'Did ichthyosaurs give live birth?', { at: '2027-01-10T01:00:00Z' });
    await answered(ree.id, asker, '  did   ichthyosaurs give LIVE birth ', { at: '2027-01-10T02:00:00Z' });
    await answered(ree.id, asker, 'Did ichthyosaurs give live birth？', { at: '2027-01-10T03:00:00Z' });
    await answered(ree.id, asker, '鱼龙是胎生的吗？', { at: '2027-01-10T01:00:00Z' });
    await answered(ree.id, asker, '鱼龙是胎生的吗', { at: '2027-01-10T01:30:00Z' });
    await answered(ree.id, asker, '鱼龙　是胎生的吗', { at: '2027-01-10T01:40:00Z' });
    /* Words that differ are another question. */
    await answered(ree.id, asker, 'Did plesiosaurs give live birth?', { at: '2027-01-10T01:00:00Z' });

    const { tops } = await all(ree.id);
    expect(tops.questions).toEqual([
      { question: 'Did ichthyosaurs give live birth？', count: 3 },
      { question: '鱼龙是胎生的吗', count: 2 },
      { question: '鱼龙　是胎生的吗', count: 1 },
      { question: 'Did plesiosaurs give live birth?', count: 1 },
    ]);
  });

  it('breaks ties by the most recently asked and keeps the first four', async () => {
    const owner = await person();
    const asker = await person();
    const ree = await ownedRee(owner);
    for (const [question, hour] of [['First?', 1], ['Second?', 5], ['Third?', 3], ['Fourth?', 2], ['Fifth?', 4]] as const) {
      await answered(ree.id, asker, question, { at: `2027-01-09T0${hour}:00:00Z` });
    }
    await answered(ree.id, asker, 'first', { at: '2027-01-08T00:00:00Z' });

    const { tops } = await all(ree.id);
    /* 「First?」 twice; the rest once each, newest first. */
    expect(tops.questions.map((top) => [top.question, top.count])).toEqual([
      ['First?', 2],
      ['Second?', 1],
      ['Fifth?', 1],
      ['Third?', 1],
    ]);
  });

  it('lists only what 明细 lists: no tries, MCP or private posts, failed answers or other Rees', async () => {
    const owner = await person();
    const asker = await person();
    const ree = await ownedRee(owner);
    const other = await ownedRee(owner);
    const source = { knowledgeId: crypto.randomUUID(), title: 'Notes.pdf' };
    await answered(ree.id, asker, 'Shown?', { cites: [source] });
    await answered(ree.id, asker, 'From the share page?', { source: 'visitor', cites: [source] });
    await answered(ree.id, asker, 'Over MCP?', { source: 'api', cites: [source] });
    await answered(ree.id, owner, 'My own try?', { source: 'test', cites: [source] });
    await answered(ree.id, asker, 'Private?', { visibility: 'private', cites: [source] });
    await answered(ree.id, asker, 'Failed?', { state: 'failed', cites: [source] });
    await answered(other.id, asker, 'Elsewhere?', { cites: [source] });

    const { tops, saved } = await all(ree.id);
    expect(saved).toBe(2);
    expect(tops.questions.map((top) => top.question).sort()).toEqual(['From the share page?', 'Shown?']);
    expect(tops.sources).toEqual([{ knowledgeId: source.knowledgeId, title: 'Notes.pdf', count: 2 }]);
  });

  it('counts the period on the UTC+8 calendar', async () => {
    const owner = await person();
    const asker = await person();
    const ree = await ownedRee(owner);
    const source = { knowledgeId: crypto.randomUUID(), title: 'Edge.pdf' };
    /* 2027-01-09 23:59 and 2027-01-10 00:00 in UTC+8. */
    await answered(ree.id, asker, 'Before midnight?', { at: '2027-01-09T15:59:00Z', cites: [source] });
    await answered(ree.id, asker, 'After midnight?', { at: '2027-01-09T16:00:00Z', cites: [source] });
    await answered(ree.id, asker, 'Next midnight?', { at: '2027-01-10T16:00:00Z', cites: [source] });

    const ninth = await day(ree.id, '2027-01-09');
    expect(ninth.tops.questions).toEqual([{ question: 'Before midnight?', count: 1 }]);
    expect(ninth.tops.sources).toEqual([{ knowledgeId: source.knowledgeId, title: 'Edge.pdf', count: 1 }]);
    const tenth = await day(ree.id, '2027-01-10');
    expect(tenth.tops.questions).toEqual([{ question: 'After midnight?', count: 1 }]);
    const eleventh = await day(ree.id, '2027-01-11');
    expect(eleventh.tops.questions).toEqual([{ question: 'Next midnight?', count: 1 }]);
    const empty = await day(ree.id, '2027-01-05');
    expect(empty.tops).toEqual({ questions: [], sources: [] });
  });

  it('counts each source once per answer, names it as it is now, and breaks ties by the latest citation', async () => {
    const owner = await person();
    const asker = await person();
    const ree = await ownedRee(owner);
    const notesId = await knowledge.addKnowledge(owner, ree, { kind: 'text', title: 'Field notes', content: 'Mosasaurs were marine reptiles.' });
    const notes = { knowledgeId: notesId, title: 'Old title' };
    const lecture = { knowledgeId: crypto.randomUUID(), title: 'Lecture 0315.m4a' };
    const paper = { knowledgeId: crypto.randomUUID(), title: 'Russell 1967.pdf' };
    const review = { knowledgeId: crypto.randomUUID(), title: 'Review.pdf' };
    /* Cited twice in one answer: one citation. */
    await answered(ree.id, asker, 'One?', { at: '2027-01-10T01:00:00Z', cites: [notes, notes, lecture] });
    await answered(ree.id, asker, 'Two?', { at: '2027-01-10T02:00:00Z', cites: [notes, paper] });
    await answered(ree.id, asker, 'Three?', { at: '2027-01-10T03:00:00Z', cites: [review] });
    await answered(ree.id, asker, 'Four?', { at: '2027-01-10T00:30:00Z', cites: [] });

    const { tops } = await all(ree.id);
    expect(tops.sources).toEqual([
      { knowledgeId: notesId, title: 'Field notes', count: 2 },
      { knowledgeId: review.knowledgeId, title: 'Review.pdf', count: 1 },
      { knowledgeId: paper.knowledgeId, title: 'Russell 1967.pdf', count: 1 },
    ]);

    await db().update(schema.knowledge).set({ title: 'Field notes, revised' }).where(eq(schema.knowledge.id, notesId));
    expect((await all(ree.id)).tops.sources[0]).toEqual({ knowledgeId: notesId, title: 'Field notes, revised', count: 2 });
  });
});
