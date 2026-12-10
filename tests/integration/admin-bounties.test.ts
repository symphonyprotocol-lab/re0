/**
 * Writing bounties in the console (docs/design/bounties.md §9, phase 2):
 * drafts, saving against a revision, questions while nobody has entered and
 * none after (Q24), the publish checks (O1, O3, O9), the budget cap under
 * concurrent publishes, pausing, resuming, ending, cancelling, the home
 * page's one bounty, deleting drafts, the settings (the accounts that may
 * not enter among them, by email or id), and paraphrase drafts
 * from the model. The audit records every write and never a question's text.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { startFakeOpenAi, type FakeOpenAi } from '../fixtures/fake-openai';
import { consoleAdministrator } from '../fixtures/console-administrator';
import { NextRequest } from 'next/server';

const session = vi.hoisted(() => ({ token: null as string | null }));
vi.mock('next/headers', async () => {
  const { ADMIN_SESSION_COOKIE } = await import('@/lib/http/cookies');
  return {
    cookies: async () => ({ get: (name: string) => (name === ADMIN_SESSION_COOKIE && session.token ? { value: session.token } : undefined) }),
    headers: async () => new Headers(),
  };
});

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { db, schema } = await import('@/lib/infra/db');
const bounties = await import('@/lib/services/admin-bounties');
const { AdminInputError } = await import('@/lib/services/admin');
const { forgetModelCache } = await import('@/lib/infra/ai/models');
const { createSession } = await import('@/lib/services/auth');
const { BOUNTY_DEFAULTS } = await import('@/lib/domain/bounty');
const { DECLINE_RUBRIC } = await import('@/lib/domain/bounty-authoring');
const { openAdminSession } = await import('@/lib/services/admin');
const bountiesRoute = await import('@/app/api/admin/bounties/route');
const bountyRoute = await import('@/app/api/admin/bounties/[id]/route');
const statusRoute = await import('@/app/api/admin/bounties/[id]/status/route');
const publishRoute = await import('@/app/api/admin/bounties/[id]/publish/route');
const featureRoute = await import('@/app/api/admin/bounties/[id]/feature/route');
const paraphrasesRoute = await import('@/app/api/admin/bounties/paraphrases/route');
const settingsRoute = await import('@/app/api/admin/bounty-settings/route');

let fake: FakeOpenAi;
/* The terms gate's test needs no database; the rest skip without one, and so do these. */
beforeAll(async () => {
  if (!TEST_DATABASE_URL) return;
  fake = await startFakeOpenAi();
  pointModelsAt(fake.baseUrl);
  forgetModelCache();
  /* Other files leave live bounties behind; a cap this file does not test stays out of the way. */
  await db().update(schema.bountySettings).set({ maxOpenBudget: ROOMY }).where(eq(schema.bountySettings.id, 1));
});
afterEach(() => {
  vi.unstubAllEnvs();
  session.token = null;
});
afterAll(async () => {
  if (!TEST_DATABASE_URL) return;
  /* Later files delete administrators: take away every bounty this file's administrator made (questions and runs go with them). */
  const admin = await consoleAdministrator();
  const mine = (await db().select({ id: schema.bounty.id }).from(schema.bounty).where(eq(schema.bounty.createdBy, admin.id))).map((row) => row.id);
  if (mine.length > 0) {
    await db().delete(schema.bountyRun).where(inArray(schema.bountyRun.bountyId, mine));
    await db().delete(schema.bountyEntry).where(inArray(schema.bountyEntry.bountyId, mine));
    await db().delete(schema.bounty).where(inArray(schema.bounty.id, mine));
  }
  await db().update(schema.bountySettings).set({ maxOpenBudget: BOUNTY_DEFAULTS.maxOpenBudget, termsConfirmedAt: null, termsConfirmedBy: null }).where(eq(schema.bountySettings.id, 1));
  await fake?.close();
});

const SECRET = 'SECRET-QUESTION';
const ROOMY = 1_000_000_000_000;

function fields(changes: Record<string, unknown> = {}) {
  return {
    subject: 'paleo',
    lang: 'en',
    title: { zh: '白垩纪海洋爬行动物', en: uniqueName('Cretaceous marine reptiles') },
    scope: { zh: '沧龙、蛇颈龙、鱼龙。', en: 'Mosasaurs, plesiosaurs and ichthyosaurs.' },
    brief: { zh: '我们想要一个懂海洋爬行动物的 Ree。', en: 'We want a Ree that knows marine reptiles.' },
    knowledgePoints: [
      { zh: '沧龙', en: 'Mosasaurs' },
      { zh: '蛇颈龙', en: 'Plesiosaurs' },
      { zh: '鱼龙', en: 'Ichthyosaurs' },
    ],
    rewardCredits: 20_000,
    maxWinners: 5,
    runFeeCredits: 200,
    maxRunsPerUser: 3,
    runCooldownMinutes: 360,
    keepPublicDays: 90,
    passRule: { accuracy: 7, citation: 6 },
    deadline: '2099-12-31',
    ...changes,
  };
}

function question(index: number, kind: 'answer' | 'decline' = 'answer') {
  return {
    id: null,
    kind,
    question: `${SECRET} ${index}: how did mosasaurs swim?`,
    variants: [{ text: `${SECRET} ${index}, in other words?`, draft: false }],
    referenceAnswer: kind === 'answer' ? `${SECRET} answer ${index}` : '',
    rubric: kind === 'answer' ? [`${SECRET} rubric ${index}`] : [],
  };
}

const full = () => [question(1), question(2), question(3), question(4), question(5, 'decline')];

async function draft(changes: Record<string, unknown> = {}, questions: unknown[] = full()) {
  const admin = await consoleAdministrator();
  const { id } = await bounties.createBounty(admin.id, { fields: fields(changes), questions });
  return { admin, id };
}

const rowOf = async (id: string) => (await db().select().from(schema.bounty).where(eq(schema.bounty.id, id)))[0]!;
const questionsOf = async (id: string) => db().select().from(schema.bountyQuestion).where(eq(schema.bountyQuestion.bountyId, id)).orderBy(schema.bountyQuestion.ordinal);
const auditOf = async (id: string) => db().select().from(schema.adminAudit).where(eq(schema.adminAudit.target, id)).orderBy(schema.adminAudit.createdAt);
const refused = async (work: Promise<unknown>, code: string) => {
  const error = await work.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(AdminInputError);
  expect((error as InstanceType<typeof AdminInputError>).code).toBe(code);
};
/** Saves the editor as loaded, with changes to its fields and questions. */
async function save(id: string, change: { fields?: Record<string, unknown>; questions?: (stored: Awaited<ReturnType<typeof questionsOf>>) => unknown[]; revision?: number } = {}) {
  const admin = await consoleAdministrator();
  const row = await rowOf(id);
  const stored = await questionsOf(id);
  const questions = change.questions
    ? change.questions(stored)
    : stored.map((item) => ({ id: item.id, kind: item.kind, question: item.question, variants: item.variants, referenceAnswer: item.referenceAnswer, rubric: item.kind === 'decline' ? [] : item.rubric }));
  return bounties.saveBounty(admin.id, id, { revision: change.revision ?? row.revision, fields: fields({ title: row.title, ...change.fields }), questions });
}
const keep = (item: Awaited<ReturnType<typeof questionsOf>>[number]) => ({ id: item.id, kind: item.kind, question: item.question, variants: item.variants, referenceAnswer: item.referenceAnswer, rubric: item.kind === 'decline' ? [] : item.rubric });

describeWithDb('a bounty draft', () => {
  it('is created with its questions in order, a slug from its title, and an audit without question text', async () => {
    const { id } = await draft();
    const row = await rowOf(id);
    expect(row).toMatchObject({ status: 'draft', revision: 0, budgetCredits: 100_000, rewardCredits: 20_000 });
    expect(row.slug).toMatch(/^cretaceous-marine-reptiles-[a-z0-9-]*[0-9a-f]{6}$/);
    const stored = await questionsOf(id);
    expect(stored.map((item) => [item.ordinal, item.kind])).toEqual([[1, 'answer'], [2, 'answer'], [3, 'answer'], [4, 'answer'], [5, 'decline']]);
    /* A decline question gets the one fixed rubric line, in the questions' language (O3). */
    expect(stored[4]).toMatchObject({ referenceAnswer: '', rubric: [DECLINE_RUBRIC.en] });
    const entries = await auditOf(id);
    expect(entries.map((entry) => entry.action)).toEqual(['bounty.create']);
    expect(JSON.stringify(entries)).not.toContain(SECRET);
  });

  it('refuses numbers out of range, a bad deadline and more than ten questions, writing nothing', async () => {
    const admin = await consoleAdministrator();
    await refused(bounties.createBounty(admin.id, { fields: fields({ rewardCredits: 0 }), questions: [] }), 'invalid_numbers');
    await refused(bounties.createBounty(admin.id, { fields: fields({ deadline: '2099-02-30' }), questions: [] }), 'invalid_deadline');
    await refused(bounties.createBounty(admin.id, { fields: fields({ subject: 'chemistry' }), questions: [] }), 'invalid_subject');
    await refused(bounties.createBounty(admin.id, { fields: fields(), questions: Array.from({ length: 11 }, (_, index) => question(index)) }), 'too_many_questions');
    await refused(bounties.createBounty(admin.id, { fields: fields(), questions: [{ ...question(1), rubric: ['x'.repeat(201)] }] }), 'invalid_text');
  });

  it('saves against the revision it was loaded with, and a second tab’s save is refused', async () => {
    const { id } = await draft();
    const first = await save(id, { fields: { rewardCredits: 25_000 } });
    expect(first).toMatchObject({ revision: 1, fields: { rewardCredits: 25_000 } });
    await refused(save(id, { fields: { rewardCredits: 30_000 }, revision: 0 }), 'stale');
    expect((await rowOf(id)).rewardCredits).toBe(25_000);
    const update = (await auditOf(id)).find((entry) => entry.action === 'bounty.update')!;
    expect(update.before).toMatchObject({ rewardCredits: 20_000 });
    expect(update.after).toMatchObject({ rewardCredits: 25_000 });
    expect(Object.keys(update.after as object)).not.toContain('title');
  });

  it('adds, edits and deletes questions while a draft, closing the gaps; a client that reorders them is refused', async () => {
    const { id } = await draft();
    const before = await questionsOf(id);
    await save(id, { questions: (stored) => [keep(stored[0]!), { ...keep(stored[2]!), question: `${SECRET} edited` }, keep(stored[3]!), keep(stored[4]!), question(6), question(7)] });
    const after = await questionsOf(id);
    expect(after.map((item) => item.ordinal)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(after.map((item) => item.id).slice(0, 4)).toEqual([before[0]!.id, before[2]!.id, before[3]!.id, before[4]!.id]);
    expect(after[1]!.question).toBe(`${SECRET} edited`);
    expect(after.slice(4).map((item) => item.question)).toEqual([question(6).question, question(7).question]);
    const update = (await auditOf(id)).filter((entry) => entry.action === 'bounty.update').at(-1)!;
    expect(update.after).toMatchObject({ questions: { before: 5, after: 6, changed: true } });
    expect(JSON.stringify(update)).not.toContain(SECRET);
    await refused(save(id, { questions: (stored) => [keep(stored[1]!), keep(stored[0]!), ...stored.slice(2).map(keep)] }), 'invalid_questions');
    await refused(save(id, { questions: (stored) => [...stored.map(keep), { ...question(9), id: crypto.randomUUID() }] }), 'invalid_questions');
  });

  it('treats a missing revision as stale on every write but featuring', async () => {
    const { admin, id } = await draft();
    const row = await rowOf(id);
    await refused(bounties.saveBounty(admin.id, id, { fields: fields({ title: row.title }), questions: undefined }), 'stale');
    await refused(bounties.publishBounty(admin.id, id, undefined), 'stale');
    await refused(bounties.moveBounty(admin.id, id, { move: 'cancel', reason: 'x' }), 'stale');
    await refused(bounties.deleteBountyDraft(admin.id, id, undefined), 'stale');
    expect(await rowOf(id)).toMatchObject({ status: 'draft', revision: 0 });
  });

  it('drops a new question card left blank, and refuses one with content but no question', async () => {
    const blank = { id: null, kind: 'answer', question: '  ', variants: [{ text: '', draft: false }], referenceAnswer: '', rubric: [''] };
    const { id } = await draft({}, [question(1), blank, question(2)]);
    expect((await questionsOf(id)).map((item) => item.question)).toEqual([question(1).question, question(2).question]);
    await refused(save(id, { questions: (stored) => [...stored.map(keep), { ...blank, referenceAnswer: 'An answer' }] }), 'empty_question');
    await refused(save(id, { questions: (stored) => stored.map((item, index) => (index === 0 ? { ...keep(item), question: '' } : keep(item))) }), 'empty_question');
    expect(await questionsOf(id)).toHaveLength(2);
  });

  it('is deleted with its questions and trial runs; anything published is not', async () => {
    const { admin, id } = await draft();
    await bounties.deleteBountyDraft(admin.id, id, 0);
    expect(await db().select().from(schema.bounty).where(eq(schema.bounty.id, id))).toHaveLength(0);
    expect(await questionsOf(id)).toHaveLength(0);
    expect((await auditOf(id)).map((entry) => entry.action)).toEqual(['bounty.create', 'bounty.delete']);
    const published = await draft();
    await bounties.publishBounty(admin.id, published.id, 0);
    await refused(bounties.deleteBountyDraft(admin.id, published.id, 1), 'wrong_status');
  });

  it('opens in the editor with its questions, and that is audited', async () => {
    const { admin, id } = await draft();
    const view = await bounties.openBountyEditor(admin, id);
    expect(view?.questions).toHaveLength(5);
    expect((await auditOf(id)).at(-1)).toMatchObject({ action: 'bounty.questions.view', after: { questions: 5 } });
    expect(await bounties.openBountyEditor(admin, crypto.randomUUID())).toBeNull();
  });
});

describe('the terms gate (O1)', () => {
  it('waits for the terms unless this is clearly not the real site', () => {
    const required = (env: Record<string, string>, nodeEnv = 'production') => bounties.termsRequired(env, nodeEnv);
    expect(required({ RE0_ENV: 'production' })).toBe(true);
    expect(required({ RE0_ENV: 'production', RE0_NOINDEX: '1' })).toBe(true);
    expect(required({ RE0_ENV: 'production', VERCEL_ENV: 'preview' })).toBe(true);
    expect(required({ RE0_ENV: 'staging' })).toBe(true);
    expect(required({ VERCEL_ENV: 'production' })).toBe(true);
    expect(required({ VERCEL_ENV: 'development' })).toBe(true);
    expect(required({})).toBe(true);
    expect(required({ RE0_ENV: 'test' })).toBe(false);
    expect(required({ VERCEL_ENV: 'preview' })).toBe(false);
    expect(required({ RE0_ENV: 'production' }, 'development')).toBe(false);
    expect(required({ RE0_ENV: 'production' }, 'test')).toBe(false);
  });
});

describeWithDb('publishing', () => {
  it('lists everything a draft still needs, and publishes one that has it', async () => {
    const admin = await consoleAdministrator();
    const { id: empty } = await bounties.createBounty(admin.id, {
      fields: fields({ title: { zh: '', en: '' }, brief: { zh: '只有中文', en: '' }, knowledgePoints: [{ zh: '一个', en: '' }], deadline: '2020-01-01' }),
      questions: [{ ...question(1), referenceAnswer: '', rubric: [] }, { ...question(2), variants: [{ text: 'drafted', draft: true }] }, question(3, 'decline'), question(4, 'decline'), question(5, 'decline')],
    });
    const blocked = await bounties.publishBounty(admin.id, empty, 0);
    expect(blocked).toEqual({
      ok: false,
      problems: ['missing_title', 'missing_brief', 'knowledge_points', 'decline_count', 'missing_reference', 'missing_rubric', 'missing_variant', 'deadline_past'],
    });
    expect((await rowOf(empty)).status).toBe('draft');

    const { id } = await draft();
    const published = await bounties.publishBounty(admin.id, id, 0);
    expect(published.ok).toBe(true);
    const row = await rowOf(id);
    expect(row).toMatchObject({ status: 'live', publishedBy: admin.id, revision: 1 });
    expect(row.publishedAt).not.toBeNull();
    expect((await auditOf(id)).at(-1)).toMatchObject({ action: 'bounty.publish', after: { status: 'live', budgetCredits: 100_000, questions: 5 } });
    expect(await bounties.publishBounty(admin.id, id, 1)).toEqual({ ok: false, problems: ['not_draft'] });
  });

  it('waits for the terms in production (O1), not elsewhere', async () => {
    const { admin, id } = await draft();
    await db().update(schema.bountySettings).set({ termsConfirmedAt: null }).where(eq(schema.bountySettings.id, 1));
    vi.stubEnv('RE0_ENV', 'production');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('RE0_NOINDEX', '');
    vi.stubEnv('VERCEL_ENV', '');
    expect(bounties.termsRequired()).toBe(true);
    expect(await bounties.publishBounty(admin.id, id, 0)).toEqual({ ok: false, problems: ['terms_unconfirmed'] });
    /* A production server with crawlers kept out is still production. */
    vi.stubEnv('RE0_NOINDEX', '1');
    expect(await bounties.publishBounty(admin.id, id, 0)).toEqual({ ok: false, problems: ['terms_unconfirmed'] });
    /* So is one with a VERCEL_ENV that does not belong there. */
    vi.stubEnv('RE0_NOINDEX', '');
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(await bounties.publishBounty(admin.id, id, 0)).toEqual({ ok: false, problems: ['terms_unconfirmed'] });
    await db().update(schema.bountySettings).set({ termsConfirmedAt: new Date(), termsConfirmedBy: admin.id }).where(eq(schema.bountySettings.id, 1));
    expect((await bounties.publishBounty(admin.id, id, 0)).ok).toBe(true);
    await db().update(schema.bountySettings).set({ termsConfirmedAt: null, termsConfirmedBy: null }).where(eq(schema.bountySettings.id, 1));
  });

  it('fits every open budget under the cap: of two publishes at once that cannot both fit, one goes', async () => {
    const admin = await consoleAdministrator();
    const open = (await db().select().from(schema.bounty).where(inArray(schema.bounty.status, ['live', 'paused', 'full']))).reduce((sum, row) => sum + row.budgetCredits - row.awardedCredits, 0);
    await db().update(schema.bountySettings).set({ maxOpenBudget: open + 150_000 }).where(eq(schema.bountySettings.id, 1));
    const [one, two] = [await draft(), await draft()];
    const results = await Promise.all([bounties.publishBounty(admin.id, one.id, 0), bounties.publishBounty(admin.id, two.id, 0)]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toEqual({ ok: false, problems: ['over_budget'] });
    /* Raising the reward of the one that went past the cap is refused too. */
    const live = results[0]!.ok ? one.id : two.id;
    await refused(save(live, { fields: { rewardCredits: 40_000 } }), 'over_budget');
    await db().update(schema.bountySettings).set({ maxOpenBudget: ROOMY }).where(eq(schema.bountySettings.id, 1));
  });
});

describeWithDb('a published bounty', () => {
  async function live() {
    const { admin, id } = await draft();
    expect((await bounties.publishBounty(admin.id, id, 0)).ok).toBe(true);
    return { admin, id };
  }

  it('keeps its questions complete while nobody has entered, and never deletes one', async () => {
    const { id } = await live();
    await save(id, { questions: (stored) => stored.map((item, index) => (index === 0 ? { ...keep(item), question: `${SECRET} sharper` } : keep(item))) });
    expect((await questionsOf(id))[0]!.question).toBe(`${SECRET} sharper`);
    await refused(save(id, { questions: (stored) => stored.map((item, index) => (index === 0 ? { ...keep(item), referenceAnswer: '' } : keep(item))) }), 'questions_incomplete');
    await refused(save(id, { questions: (stored) => [...stored.map(keep), question(6)].slice(1) }), 'questions_locked');
    expect(await questionsOf(id)).toHaveLength(5);
  });

  it('once someone has entered: questions locked, reward and fee only up, places not below those taken, deadline only later, run limits only looser (Q24)', async () => {
    const { id } = await live();
    await db().update(schema.bounty).set({ lockedAt: new Date(), slotsTaken: 2 }).where(eq(schema.bounty.id, id));
    await refused(save(id, { questions: (stored) => stored.map((item, index) => (index === 0 ? { ...keep(item), question: 'changed' } : keep(item))) }), 'questions_locked');
    await refused(save(id, { fields: { rewardCredits: 19_999 } }), 'reward_lowered');
    await refused(save(id, { fields: { runFeeCredits: 100 } }), 'fee_lowered');
    await refused(save(id, { fields: { maxWinners: 1 } }), 'places_below_taken');
    await refused(save(id, { fields: { deadline: '2099-12-30' } }), 'deadline_earlier');
    await refused(save(id, { fields: { maxRunsPerUser: 2 } }), 'runs_tightened');
    await refused(save(id, { fields: { runCooldownMinutes: 361 } }), 'runs_tightened');
    await refused(save(id, { fields: { passRule: { accuracy: 8, citation: 6 } } }), 'pass_rule_changed');
    await refused(save(id, { fields: { lang: 'zh' } }), 'language_changed');
    await refused(save(id, { fields: { keepPublicDays: 91 } }), 'keep_public_changed');
    /* Up, later and looser go; text stays editable; two places taken of two makes it full. */
    const view = await save(id, { fields: { rewardCredits: 21_000, runFeeCredits: 250, maxWinners: 2, deadline: '2100-01-31', maxRunsPerUser: 4, runCooldownMinutes: 60, scope: { zh: '新范围', en: 'New scope' } } });
    expect(view).toMatchObject({ status: 'full', fields: { rewardCredits: 21_000, maxWinners: 2 } });
    expect((await rowOf(id)).budgetCredits).toBe(42_000);
  });

  it('pauses, resumes, ends; cancels only with a reason; refuses moves its status forbids', async () => {
    const { admin, id } = await live();
    expect(await bounties.moveBounty(admin.id, id, { move: 'pause', revision: 1 })).toEqual({ status: 'paused', revision: 2 });
    await refused(bounties.moveBounty(admin.id, id, { move: 'pause', revision: 2 }), 'wrong_status');
    await refused(bounties.moveBounty(admin.id, id, { move: 'resume', revision: 1 }), 'stale');
    expect(await bounties.moveBounty(admin.id, id, { move: 'resume', revision: 2 })).toEqual({ status: 'live', revision: 3 });
    await refused(bounties.moveBounty(admin.id, id, { move: 'cancel', revision: 3 }), 'reason_required');
    expect(await bounties.moveBounty(admin.id, id, { move: 'cancel', revision: 3, reason: 'Duplicate of another bounty' })).toEqual({ status: 'cancelled', revision: 4 });
    expect(await rowOf(id)).toMatchObject({ cancelReason: 'Duplicate of another bounty' });
    await refused(bounties.moveBounty(admin.id, id, { move: 'end', revision: 4 }), 'wrong_status');
    await refused(save(id), 'bounty_closed');
    expect((await auditOf(id)).map((entry) => entry.action).slice(-4)).toEqual(['bounty.publish', 'bounty.pause', 'bounty.resume', 'bounty.cancel']);
  });

  it('is the home page’s one bounty until another takes its place or it ends (O13)', async () => {
    const [first, second] = [await live(), await live()];
    const admin = first.admin;
    expect(await bounties.featureBounty(admin.id, first.id, { featured: true })).toEqual({ featured: true });
    expect(await bounties.featureBounty(admin.id, second.id, { featured: true })).toEqual({ featured: true });
    const rows = await db().select().from(schema.bounty).where(inArray(schema.bounty.id, [first.id, second.id]));
    expect(rows.filter((row) => row.featuredAt !== null).map((row) => row.id)).toEqual([second.id]);
    /* Featuring is not an edit: the editor's revision stands. */
    expect((await rowOf(second.id)).revision).toBe(1);
    await bounties.moveBounty(admin.id, second.id, { move: 'end', revision: 1 });
    expect((await rowOf(second.id)).featuredAt).toBeNull();
    await refused(bounties.featureBounty(admin.id, second.id, { featured: true }), 'wrong_status');
    const { id: unpublished } = await draft();
    await refused(bounties.featureBounty(admin.id, unpublished, { featured: true }), 'wrong_status');
    /* Pausing takes it off too, and resuming does not put it back. */
    expect(await bounties.featureBounty(admin.id, first.id, { featured: true })).toEqual({ featured: true });
    await bounties.moveBounty(admin.id, first.id, { move: 'pause', revision: 1 });
    expect((await rowOf(first.id)).featuredAt).toBeNull();
    await bounties.moveBounty(admin.id, first.id, { move: 'resume', revision: 2 });
    expect((await rowOf(first.id)).featuredAt).toBeNull();
  });

  it('takes two featurings at once one after the other, never two featured and never a 500', async () => {
    const [first, second, third] = [await live(), await live(), await live()];
    const admin = first.admin;
    const results = await Promise.all([first, second, third].map((item) => bounties.featureBounty(admin.id, item.id, { featured: true })));
    expect(results).toEqual([{ featured: true }, { featured: true }, { featured: true }]);
    const featured = await db().select({ id: schema.bounty.id }).from(schema.bounty).where(isNotNull(schema.bounty.featuredAt));
    expect(featured).toHaveLength(1);
    expect([first.id, second.id, third.id]).toContain(featured[0]!.id);
    await bounties.featureBounty(admin.id, featured[0]!.id, { featured: false });
  });

  it('counts as entered once any entry exists, even before locked_at is written', async () => {
    const { id } = await live();
    const subject = uniqueName('bentry');
    const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'E', avatarUrl: null }, 'en', '/');
    const [ree] = await db().insert(schema.ree).values({ ownerId: userId, name: 'Entered', slug: uniqueName('bentree') }).returning();
    await db().insert(schema.bountyEntry).values({ bountyId: id, reeId: ree!.id, userId });
    expect((await rowOf(id)).lockedAt).toBeNull();
    await refused(save(id, { questions: (stored) => stored.map((item, index) => (index === 0 ? { ...keep(item), question: 'changed' } : keep(item))) }), 'questions_locked');
    await refused(save(id, { fields: { rewardCredits: 19_999 } }), 'reward_lowered');
    await refused(save(id, { fields: { keepPublicDays: 30 } }), 'keep_public_changed');
  });

  it('refuses a deadline already past while live, paused or full; a draft may keep one', async () => {
    const { admin, id } = await live();
    await refused(save(id, { fields: { deadline: '2020-01-01' } }), 'deadline_past');
    await bounties.moveBounty(admin.id, id, { move: 'pause', revision: 1 });
    await refused(save(id, { fields: { deadline: '2020-01-01' } }), 'deadline_past');
    const { id: drafted } = await draft();
    expect((await save(drafted, { fields: { deadline: '2020-01-01' } })).fields.deadline).toBe('2020-01-01');
  });
});

describeWithDb('the list and the settings', () => {
  it('lists every bounty with its counts, and the four figures leave trials out', async () => {
    const { admin, id } = await draft();
    const subject = uniqueName('blist');
    const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'L', avatarUrl: null }, 'en', '/');
    const [ree] = await db().insert(schema.ree).values({ ownerId: userId, name: 'Listed', slug: uniqueName('blree') }).returning();
    await db().insert(schema.bountyRun).values({ bountyId: id, reeId: ree!.id, feeCredits: 0, seed: 1, snapshot: { asOf: new Date().toISOString(), systemPromptDigest: '', knowledge: [] }, totalCount: 5, trialBy: admin.id, slotState: 'none', status: 'passed' });
    const before = await bounties.bountyFigures(admin);
    const row = (await bounties.listBounties(admin)).find((item) => item.id === id);
    expect(row).toMatchObject({ status: 'draft', questions: 5, entries: 0, runs: 0, featured: false, revision: 0 });
    expect(await bounties.bountyFigures(admin)).toEqual(before);
    await db().delete(schema.bounty).where(eq(schema.bounty.id, id));
  });

  it('saves the cap, the defaults and the terms against their revision, and new drafts start from the defaults', async () => {
    const admin = await consoleAdministrator();
    const now = await bounties.readBountySettings(admin);
    const values = { maxOpenBudget: 2_000_000, defaultRunFee: 300, defaultMaxRuns: 4, defaultCooldownMinutes: 120, defaultKeepPublicDays: 120, termsConfirmed: true };
    expect(await bounties.saveBountySettings(admin.id, { ...values, revision: now.revision })).toEqual({ revision: now.revision + 1 });
    await refused(bounties.saveBountySettings(admin.id, { ...values, revision: now.revision }), 'stale');
    await refused(bounties.saveBountySettings(admin.id, { ...values, defaultMaxRuns: 0, revision: now.revision + 1 }), 'invalid_settings');
    const saved = await bounties.readBountySettings(admin);
    expect(saved).toMatchObject({ maxOpenBudget: 2_000_000, defaultRunFee: 300, revision: now.revision + 1 });
    expect(saved.termsConfirmedAt).not.toBeNull();
    expect(await bounties.newBountyFields(admin, 'zh')).toMatchObject({ runFeeCredits: 300, maxRunsPerUser: 4, runCooldownMinutes: 120, keepPublicDays: 120, lang: 'zh', rewardCredits: 20_000 });
    const entry = (await db().select().from(schema.adminAudit).where(and(eq(schema.adminAudit.action, 'bounty.settings'), eq(schema.adminAudit.administratorId, admin.id)))).at(-1)!;
    expect(entry.after).toMatchObject({ maxOpenBudget: 2_000_000, termsConfirmed: true });
    await bounties.saveBountySettings(admin.id, {
      maxOpenBudget: ROOMY,
      defaultRunFee: BOUNTY_DEFAULTS.runFeeCredits,
      defaultMaxRuns: BOUNTY_DEFAULTS.maxRunsPerUser,
      defaultCooldownMinutes: BOUNTY_DEFAULTS.runCooldownMinutes,
      defaultKeepPublicDays: BOUNTY_DEFAULTS.keepPublicDays,
      termsConfirmed: false,
      revision: now.revision + 1,
    });
  });

  it('takes the accounts that may not enter by email or id, stores their ids, refuses ones it cannot find, and audits the list', async () => {
    const admin = await consoleAdministrator();
    const account = async () => {
      const subject = uniqueName('excluded');
      const email = `${subject}@example.test`;
      const { userId } = await createSession({ provider: 'github', subject, handle: subject, email, displayName: 'X', avatarUrl: null }, 'en', '/');
      return { userId, email };
    };
    const [one, two] = [await account(), await account()];
    const current = await bounties.readBountySettings(admin);
    const values = {
      maxOpenBudget: current.maxOpenBudget,
      defaultRunFee: current.defaultRunFee,
      defaultMaxRuns: current.defaultMaxRuns,
      defaultCooldownMinutes: current.defaultCooldownMinutes,
      defaultKeepPublicDays: current.defaultKeepPublicDays,
      termsConfirmed: current.termsConfirmedAt !== null,
    };
    const kept = current.excludedUsers.map((user) => user.id);
    const { revision } = await bounties.saveBountySettings(admin.id, { ...values, excludedAccounts: [...kept, ` ${one.email.toUpperCase()} `, two.userId, one.userId], revision: current.revision });
    const saved = await bounties.readBountySettings(admin);
    expect(saved.excludedUsers.map((user) => user.id)).toEqual([...kept, one.userId, two.userId]);
    expect(saved.excludedUsers.at(-1)).toMatchObject({ id: two.userId, email: two.email });
    const [row] = await db().select({ ids: schema.bountySettings.excludedUserIds }).from(schema.bountySettings);
    expect(row!.ids).toEqual([...kept, one.userId, two.userId]);
    const audited = (await db().select().from(schema.adminAudit).where(and(eq(schema.adminAudit.action, 'bounty.settings'), eq(schema.adminAudit.administratorId, admin.id)))).at(-1)!;
    expect((audited.before as { excludedUserIds: string[] }).excludedUserIds).toEqual(kept);
    expect((audited.after as { excludedUserIds: string[] }).excludedUserIds).toEqual([...kept, one.userId, two.userId]);

    /* Left out, the list stays; an unknown email or id is refused by name, and nothing is saved. */
    const { revision: next } = await bounties.saveBountySettings(admin.id, { ...values, revision });
    expect((await bounties.readBountySettings(admin)).excludedUsers).toHaveLength(kept.length + 2);
    const unknown = await bounties.saveBountySettings(admin.id, { ...values, excludedAccounts: [one.email, 'nobody@example.test', crypto.randomUUID()], revision: next }).catch((error: unknown) => error);
    expect(unknown).toBeInstanceOf(bounties.ExcludedAccountsError);
    expect((unknown as InstanceType<typeof bounties.ExcludedAccountsError>).code).toBe('unknown_accounts');
    expect((unknown as InstanceType<typeof bounties.ExcludedAccountsError>).accounts).toEqual(['nobody@example.test', expect.any(String)]);
    await refused(bounties.saveBountySettings(admin.id, { ...values, excludedAccounts: 'x', revision: next }), 'invalid_settings');
    expect((await bounties.readBountySettings(admin)).revision).toBe(next);

    /* Through the route, the refusal names them. */
    vi.stubEnv('APP_BASE_URL', 'http://localhost:3000');
    session.token = (await openAdminSession(admin.id)).token;
    const put = (payload: unknown) =>
      settingsRoute.PUT(new NextRequest('http://localhost:3000/api/admin/bounty-settings', { method: 'PUT', headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' }, body: JSON.stringify(payload) }));
    const response = await put({ ...values, excludedAccounts: ['ghost@example.test'], revision: next });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: 'unknown_accounts', accounts: ['ghost@example.test'] });
    expect((await put({ ...values, excludedAccounts: kept, revision: next })).status).toBe(200);
    expect((await bounties.readBountySettings(admin)).excludedUsers.map((user) => user.id)).toEqual(kept);
  });
});

describeWithDb('the figures', () => {
  it('counts only live bounties as running, not paused or full ones', async () => {
    const admin = await consoleAdministrator();
    const before = (await bounties.bountyFigures(admin)).live;
    const { id } = await draft();
    await bounties.publishBounty(admin.id, id, 0);
    expect((await bounties.bountyFigures(admin)).live).toBe(before + 1);
    await db().update(schema.bounty).set({ status: 'full' }).where(eq(schema.bounty.id, id));
    expect((await bounties.bountyFigures(admin)).live).toBe(before);
    await db().update(schema.bounty).set({ status: 'paused' }).where(eq(schema.bounty.id, id));
    expect((await bounties.bountyFigures(admin)).live).toBe(before);
  });
});

describeWithDb('the routes', () => {
  const base = 'http://localhost:3000';
  const request = (path: string, method: string, payload?: unknown, origin = base) =>
    new NextRequest(`${base}${path}`, { method, headers: { origin, 'content-type': 'application/json' }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
  const params = (id: string) => ({ params: Promise.resolve({ id }) });

  it('answers 401 without a console session and 403 from another origin, changing nothing', async () => {
    vi.stubEnv('APP_BASE_URL', base);
    const { id } = await draft();
    const calls = (origin?: string) => [
      bountiesRoute.POST(request('/api/admin/bounties', 'POST', { fields: fields(), questions: [] }, origin)),
      bountyRoute.PATCH(request(`/api/admin/bounties/${id}`, 'PATCH', { revision: 0, fields: fields() }, origin), params(id)),
      bountyRoute.DELETE(request(`/api/admin/bounties/${id}`, 'DELETE', { revision: 0 }, origin), params(id)),
      statusRoute.POST(request(`/api/admin/bounties/${id}/status`, 'POST', { move: 'cancel', reason: 'x', revision: 0 }, origin), params(id)),
      publishRoute.POST(request(`/api/admin/bounties/${id}/publish`, 'POST', { revision: 0 }, origin), params(id)),
      featureRoute.POST(request(`/api/admin/bounties/${id}/feature`, 'POST', { featured: true }, origin), params(id)),
      paraphrasesRoute.POST(request('/api/admin/bounties/paraphrases', 'POST', { question: 'Q?', lang: 'en' }, origin)),
    ];
    expect((await Promise.all(calls())).map((response) => response.status)).toEqual([401, 401, 401, 401, 401, 401, 401]);
    const admin = await consoleAdministrator();
    session.token = (await openAdminSession(admin.id)).token;
    expect((await Promise.all(calls('https://attacker.test'))).map((response) => response.status)).toEqual([403, 403, 403, 403, 403, 403, 403]);
    expect(await rowOf(id)).toMatchObject({ status: 'draft', revision: 0 });
  });

  it('answers a blank question with 422 empty_question and a missing revision with 409 stale', async () => {
    vi.stubEnv('APP_BASE_URL', base);
    const { admin, id } = await draft();
    session.token = (await openAdminSession(admin.id)).token;
    const row = await rowOf(id);
    const noQuestion = { id: null, kind: 'answer', question: '', variants: [], referenceAnswer: 'An answer', rubric: [] };
    const blank = await bountyRoute.PATCH(request(`/api/admin/bounties/${id}`, 'PATCH', { revision: 0, fields: fields({ title: row.title }), questions: [noQuestion] }), params(id));
    expect(blank.status).toBe(422);
    expect(await blank.json()).toMatchObject({ error: 'empty_question' });
    const stale = await statusRoute.POST(request(`/api/admin/bounties/${id}/status`, 'POST', { move: 'cancel', reason: 'x' }), params(id));
    expect(stale.status).toBe(409);
  });
});

describeWithDb('drafting paraphrases', () => {
  it('asks the model, keeps three new wordings, logs the call as bounty_variant, and audits no text', async () => {
    const admin = await consoleAdministrator();
    const { id } = await draft();
    const asked = `${SECRET} How did plesiosaurs swim?`;
    const result = await bounties.draftParaphrases(admin.id, { question: asked, lang: 'en', bountyId: id });
    expect(result.paraphrases).toEqual([`Put another way: ${asked}`, `In other words, ${asked}`, `Asked once more: ${asked}`]);
    const calls = await db().select().from(schema.modelCall).where(eq(schema.modelCall.purpose, 'bounty_variant'));
    expect(calls.length).toBeGreaterThan(0);
    const entry = (await auditOf(id)).at(-1)!;
    expect(entry).toMatchObject({ action: 'bounty.variants', after: { drafted: 3 } });
    expect(JSON.stringify(entry)).not.toContain(SECRET);
  });

  it('answers variants_unavailable when the model fails or says nothing usable', async () => {
    const admin = await consoleAdministrator();
    await refused(bounties.draftParaphrases(admin.id, { question: 'Q?', lang: 'en' }, async () => { throw new Error('down'); }), 'variants_unavailable');
    await refused(bounties.draftParaphrases(admin.id, { question: 'Q?', lang: 'en' }, async () => 'Q?\n\n'), 'variants_unavailable');
    await refused(bounties.draftParaphrases(admin.id, { question: '', lang: 'en' }), 'invalid_question');
    await refused(bounties.draftParaphrases(admin.id, { question: 'Q?', lang: 'en', bountyId: crypto.randomUUID() }, async () => 'A?'), 'not_found');
    await refused(bounties.draftParaphrases(admin.id, { question: 'Q?', lang: 'en', bountyId: 'nope' }, async () => 'A?'), 'not_found');
  });
});
