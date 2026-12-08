/**
 * One bounty from end to end (docs/design/bounties.md), through the route
 * handlers and service entry points the console, the entrant and the cron
 * use, with the fake model only: the console confirms the terms and sets the
 * cap, writes a bounty with its questions, runs the publish check and
 * publishes; a person enters a public Ree with knowledge, accepting the
 * terms; a blind test holds the fee and passes on the cron's ticks; the pass
 * is confirmed and paid; part of the reward is withdrawn and paid out, a
 * second payout waits; then the Ree is taken down for a violation: the
 * waiting payout is released, only what is left of the reward is taken back
 * and returns to the bounty's budget, the account is barred from bounties
 * and payouts, its other earnings stay in the balance. The person's credits are
 * summed from the ledger at every step, and no question, reference answer
 * or rubric line reaches anything the person is shown or any log line.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { startFakeOpenAi, type FakeOpenAi } from '../fixtures/fake-openai';
import { consoleAdministrator } from '../fixtures/console-administrator';

const session = vi.hoisted(() => ({ admin: null as string | null, user: null as string | null }));
vi.mock('next/headers', async () => {
  const { ADMIN_SESSION_COOKIE, SESSION_COOKIE } = await import('@/lib/http/cookies');
  return {
    cookies: async () => ({
      get: (name: string) => (name === ADMIN_SESSION_COOKIE && session.admin ? { value: session.admin } : name === SESSION_COOKIE && session.user ? { value: session.user } : undefined),
    }),
    headers: async () => new Headers(),
  };
});

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { db, schema } = await import('@/lib/infra/db');
const { createSession } = await import('@/lib/services/auth');
const { openAdminSession } = await import('@/lib/services/admin');
const adminBounties = await import('@/lib/services/admin-bounties');
const knowledge = await import('@/lib/services/knowledge');
const rees = await import('@/lib/services/rees');
const runs = await import('@/lib/services/bounty-runs');
const takedown = await import('@/lib/services/bounty-takedown');
const payouts = await import('@/lib/services/payouts');
const { takeDownRee } = await import('@/lib/services/admin-rees');
const { earnedBalance } = await import('@/lib/services/earned');
const { addGrant, balanceOf } = await import('@/lib/services/credits');
const { newReeDraft } = await import('@/lib/domain/ree');
const { forgetModelCache } = await import('@/lib/infra/ai/models');
const settingsRoute = await import('@/app/api/admin/bounty-settings/route');
const createRoute = await import('@/app/api/admin/bounties/route');
const editRoute = await import('@/app/api/admin/bounties/[id]/route');
const publishRoute = await import('@/app/api/admin/bounties/[id]/publish/route');
const reviewRoute = await import('@/app/api/admin/bounties/entries/[id]/review/route');
const awardRoute = await import('@/app/api/admin/bounties/entries/[id]/award/route');
const approvePayoutRoute = await import('@/app/api/admin/payouts/[id]/approve/route');
const paidRoute = await import('@/app/api/admin/payouts/[id]/paid/route');
const bountyRoute = await import('@/app/api/bounties/[slug]/route');
const entriesRoute = await import('@/app/api/bounties/[slug]/entries/route');
const startRoute = await import('@/app/api/bounties/entries/[id]/runs/route');
const progressRoute = await import('@/app/api/bounties/runs/[id]/route');
const billingRoute = await import('@/app/api/billing/payouts/route');

/** In every question, paraphrase, reference answer and rubric line: never in anything the entrant sees or any log line. */
const SECRET = 'E2EQSECRET';
const PAGE = 'Mosasaurs were marine reptiles of the Late Cretaceous. Mosasaurs swam by moving their tails, like sharks, through warm shallow seas.';
const ASK = 'How did mosasaurs swim, these marine reptiles of the Late Cretaceous seas?';
const DAY = 86_400_000;
const REWARD = 20_000;
const PLACES = 2;
const FEE = 200;
/** Earnings the person has from answering questions, withdrawable since yesterday: a takedown leaves them alone. */
const OTHER_EARNINGS = 5_000;
const FIRST_PAYOUT = 8_000;
const SECOND_PAYOUT = 5_000;

const base = 'http://localhost:3000';
const created: string[] = [];
const people: string[] = [];
const logged: string[] = [];
/** Every response body the entrant's own requests got. */
const shown: string[] = [];
let fake: FakeOpenAi;
let settingsBefore: typeof schema.bountySettings.$inferSelect | undefined;

beforeAll(async () => {
  if (!TEST_DATABASE_URL) return;
  fake = await startFakeOpenAi();
  pointModelsAt(fake.baseUrl);
  forgetModelCache();
  vi.stubEnv('APP_BASE_URL', base);
  [settingsBefore] = await db().select().from(schema.bountySettings).where(eq(schema.bountySettings.id, 1));
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    const original = console[level].bind(console);
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => (arg instanceof Error ? `${arg.name} ${arg.message} ${arg.stack ?? ''}` : typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '));
      original(...args);
    });
  }
});
afterAll(async () => {
  if (!TEST_DATABASE_URL) return;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  session.admin = null;
  session.user = null;
  if (people.length) await db().delete(schema.bountyBan).where(inArray(schema.bountyBan.userId, people));
  if (created.length) {
    await db().delete(schema.bountyAppeal).where(inArray(schema.bountyAppeal.bountyId, created));
    await db().update(schema.bountyEntry).set({ passingRunId: null }).where(inArray(schema.bountyEntry.bountyId, created));
    await db().delete(schema.bountyRun).where(inArray(schema.bountyRun.bountyId, created));
    await db().delete(schema.bountyEntry).where(inArray(schema.bountyEntry.bountyId, created));
    await db().delete(schema.bounty).where(inArray(schema.bounty.id, created));
  }
  if (settingsBefore) {
    const { maxOpenBudget, termsConfirmedAt, termsConfirmedBy, overlapThresholdPct, excludedUserIds } = settingsBefore;
    await db().update(schema.bountySettings).set({ maxOpenBudget, termsConfirmedAt, termsConfirmedBy, overlapThresholdPct, excludedUserIds }).where(eq(schema.bountySettings.id, 1));
  }
  await fake?.close();
});

/* ---------------------------------------------------------------- helpers */

const request = (path: string, method: string, payload?: unknown) =>
  new NextRequest(`${base}${path}`, { method, headers: { origin: base, host: 'localhost:3000', 'content-type': 'application/json' }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
const byId = (id: string) => ({ params: Promise.resolve({ id }) });
const bySlug = (slug: string) => ({ params: Promise.resolve({ slug }) });

/** A response's status and parsed body; `entrant` keeps the body to check it for hidden text. */
async function read(response: Response, entrant = false): Promise<{ status: number; body: Record<string, any> }> {
  const text = await response.text();
  if (entrant) shown.push(text);
  return { status: response.status, body: text ? JSON.parse(text) : {} };
}

/** The editor's fields for a bounty of `PLACES` places of `REWARD` each, its run fee `FEE`. */
function fields(title: string) {
  return {
    subject: 'paleo',
    lang: 'en',
    title: { zh: '白垩纪海洋爬行动物', en: title },
    scope: { zh: '沧龙、蛇颈龙、鱼龙。', en: 'Mosasaurs, plesiosaurs and ichthyosaurs.' },
    brief: { zh: '我们想要一个懂海洋爬行动物的 Ree。', en: 'We want a Ree that knows marine reptiles.' },
    knowledgePoints: [
      { zh: '沧龙', en: 'Mosasaurs' },
      { zh: '蛇颈龙', en: 'Plesiosaurs' },
      { zh: '鱼龙', en: 'Ichthyosaurs' },
    ],
    rewardCredits: REWARD,
    maxWinners: PLACES,
    runFeeCredits: FEE,
    maxRunsPerUser: 3,
    runCooldownMinutes: 360,
    keepPublicDays: 90,
    passRule: { accuracy: 7, citation: 6 },
    deadline: '2099-12-31',
  };
}

/**
 * Four questions to answer and one to decline, worded close to `PAGE` so the
 * fake model finds it and cites it whichever wording a run picks; the
 * decline one carries the fake's `DECLINE` marker. `draftAt`: that
 * question's only paraphrase is still a draft.
 */
function questions(draftAt = -1) {
  return [0, 1, 2, 3, 4].map((at) => {
    const decline = at === 4;
    const text = decline ? `DECLINE ${ASK}` : ASK;
    return {
      id: null,
      kind: decline ? 'decline' : 'answer',
      question: `${text} ${SECRET}q${at}`,
      variants: [{ text: `${text} ${SECRET}v${at} Mosasaurs, marine reptiles, swam?`, draft: at === draftAt }],
      referenceAnswer: decline ? '' : `They swam with their tails ${SECRET}r${at}`,
      rubric: decline ? [] : [`Says tails ${SECRET}b${at}`, `Cites a source ${SECRET}c${at}`],
    };
  });
}

/** The person's Ree with `PAGE` as its one ready source, public and published. */
async function publicRee(userId: string) {
  await rees.saveDraft(userId, { ...newReeDraft(), name: uniqueName('Marine reptiles'), category: 'technology', step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(userId);
  const id = await knowledge.addKnowledge(userId, ree, { kind: 'text', title: 'Mosasaurs', content: PAGE });
  await knowledge.processKnowledge(id);
  await db().update(schema.ree).set({ isPublic: true, isPublished: true }).where(eq(schema.ree.id, ree.id));
  return ree;
}

/** Writes and publishes a bounty from the console in one go (the second bounty; the first is written step by step). */
async function publishedBounty(title: string) {
  const made = await read(await createRoute.POST(request('/api/admin/bounties', 'POST', { fields: fields(title), questions: questions() })));
  expect(made.status).toBe(201);
  created.push(made.body.id);
  const published = await read(await publishRoute.POST(request(`/api/admin/bounties/${made.body.id}/publish`, 'POST', { revision: made.body.revision }), byId(made.body.id)));
  expect(published).toMatchObject({ status: 200, body: { status: 'live' } });
  return { id: made.body.id as string, slug: made.body.slug as string };
}

/** Verified, a PayPal address past its hold, and a minimum of its own: as bounty-review.test.ts's `payable`. */
async function payable(userId: string) {
  await db()
    .insert(schema.kycRecord)
    .values({ userId, status: 'verified', legalName: 'Mei Lin', country: 'Malaysia', documentKind: 'passport', documentLast4: '2048', documentExpires: '2030-01-01', taxForm: 'W-8BEN', taxDeclaredAt: new Date(), consentAt: new Date() });
  await db()
    .update(schema.user)
    .set({ paypalEmail: `${uniqueName('payee')}@example.test`, paypalEmailChangedAt: new Date(Date.now() - 30 * DAY), payoutMinCredits: 1_000 })
    .where(eq(schema.user.id, userId));
}

const tick = () => runs.processBountyRuns({ budgetMs: 60_000, concurrency: 2 });
const bountyRow = async (id: string) => (await db().select().from(schema.bounty).where(eq(schema.bounty.id, id)))[0]!;
const entryRow = async (id: string) => (await db().select().from(schema.bountyEntry).where(eq(schema.bountyEntry.id, id)))[0]!;
const runRow = async (id: string) => (await db().select().from(schema.bountyRun).where(eq(schema.bountyRun.id, id)))[0]!;
const grantRow = async (id: string) => (await db().select().from(schema.creditGrant).where(eq(schema.creditGrant.id, id)))[0]!;
const payoutRow = async (id: string) => (await db().select().from(schema.payout).where(eq(schema.payout.id, id)))[0]!;
const holdRow = async (id: string) => (await db().select().from(schema.creditHold).where(eq(schema.creditHold.id, id)))[0]!;
const noticesOf = async (userId: string) => db().select().from(schema.notice).where(eq(schema.notice.userId, userId));
const linesFor = async (refId: string) => db().select({ reason: schema.creditEntry.reason, delta: schema.creditEntry.delta }).from(schema.creditEntry).where(eq(schema.creditEntry.refId, refId));

/** The person's credits as the ledger has them: every entry's delta, summed. */
async function ledger(userId: string): Promise<number> {
  const [row] = await db().select({ n: sql<number>`coalesce(sum(${schema.creditEntry.delta}), 0)::bigint` }).from(schema.creditEntry).where(eq(schema.creditEntry.userId, userId));
  return Number(row!.n);
}

/** What the person's grants hold: the ledger must come to the same. */
async function grantsHold(userId: string): Promise<number> {
  const [row] = await db().select({ n: sql<number>`coalesce(sum(${schema.creditGrant.remaining}), 0)::bigint` }).from(schema.creditGrant).where(eq(schema.creditGrant.userId, userId));
  return Number(row!.n);
}

async function expectLedger(userId: string, expected: number, step: string) {
  expect(await ledger(userId), `ledger after ${step}`).toBe(expected);
  expect(await grantsHold(userId), `grants after ${step}`).toBe(expected);
}

/* ------------------------------------------------------------------ story */

describeWithDb('a bounty from authoring to a clawback', () => {
  const state = {} as {
    adminId: string;
    adminToken: string;
    title: string;
    bountyId: string;
    slug: string;
    userId: string;
    userToken: string;
    reeId: string;
    otherGrantId: string;
    /** The ledger once the person is set up: their welcome credits and a Pack, less what processing their two Rees' knowledge cost, and `OTHER_EARNINGS`. */
    start: number;
    spendable: number;
    entryId: string;
    runId: string;
    grantId: string;
    firstPayoutId: string;
    secondPayoutId: string;
    secondBountyId: string;
    secondEntryId: string;
    secondReeId: string;
  };

  it('1. authoring: confirms the terms and sets the cap against the revision, refuses to publish what is missing or over the cap, then publishes', async () => {
    const admin = await consoleAdministrator();
    state.adminId = admin.id;
    state.adminToken = (await openAdminSession(admin.id)).token;
    session.admin = state.adminToken;
    const now = await adminBounties.readBountySettings(admin);
    const defaults = { defaultRunFee: now.defaultRunFee, defaultMaxRuns: now.defaultMaxRuns, defaultCooldownMinutes: now.defaultCooldownMinutes, defaultKeepPublicDays: now.defaultKeepPublicDays };
    const budget = REWARD * PLACES;
    /* Room for this bounty less one credit: the publish check must refuse it. */
    const tight = { ...defaults, maxOpenBudget: now.committed + budget - 1, termsConfirmed: true };
    const stale = await read(await settingsRoute.PUT(request('/api/admin/bounty-settings', 'PUT', { ...tight, revision: now.revision - 1 })));
    expect(stale).toMatchObject({ status: 409, body: { error: 'stale' } });
    const saved = await read(await settingsRoute.PUT(request('/api/admin/bounty-settings', 'PUT', { ...tight, revision: now.revision })));
    expect(saved).toEqual({ status: 200, body: { revision: now.revision + 1 } });
    const terms = (await db().select().from(schema.bountySettings).where(eq(schema.bountySettings.id, 1)))[0]!;
    expect(terms).toMatchObject({ maxOpenBudget: tight.maxOpenBudget, termsConfirmedBy: admin.id });
    expect(terms.termsConfirmedAt).not.toBeNull();

    /* A draft whose second question's only paraphrase is still a draft. */
    state.title = uniqueName('Cretaceous marine reptiles');
    const made = await read(await createRoute.POST(request('/api/admin/bounties', 'POST', { fields: fields(state.title), questions: questions(1) })));
    expect(made.status).toBe(201);
    created.push(made.body.id);
    state.bountyId = made.body.id;
    state.slug = made.body.slug;
    expect(made.body).toMatchObject({ status: 'draft', revision: 0 });
    const stored = made.body.questions as { id: string; kind: string; question: string; variants: { text: string; draft: boolean }[]; referenceAnswer: string; rubric: string[] }[];
    expect(stored.map((item) => item.kind)).toEqual(['answer', 'answer', 'answer', 'answer', 'decline']);

    const blocked = await read(await publishRoute.POST(request(`/api/admin/bounties/${state.bountyId}/publish`, 'POST', { revision: 0 }), byId(state.bountyId)));
    expect(blocked).toEqual({ status: 422, body: { error: 'publish_blocked', problems: ['missing_variant', 'over_budget'] } });

    /* The editor's save takes the paraphrase; a second tab still on revision 0 is refused. */
    const kept = stored.map((item) => ({ ...item, variants: item.variants.map((variant) => ({ ...variant, draft: false })), rubric: item.kind === 'decline' ? [] : item.rubric }));
    const edited = await read(await editRoute.PATCH(request(`/api/admin/bounties/${state.bountyId}`, 'PATCH', { revision: 0, fields: fields(state.title), questions: kept }), byId(state.bountyId)));
    expect(edited).toMatchObject({ status: 200, body: { revision: 1, status: 'draft' } });
    const again = await read(await editRoute.PATCH(request(`/api/admin/bounties/${state.bountyId}`, 'PATCH', { revision: 0, fields: fields(state.title), questions: kept }), byId(state.bountyId)));
    expect(again).toMatchObject({ status: 409, body: { error: 'stale' } });

    const stillOver = await read(await publishRoute.POST(request(`/api/admin/bounties/${state.bountyId}/publish`, 'POST', { revision: 1 }), byId(state.bountyId)));
    expect(stillOver).toEqual({ status: 422, body: { error: 'publish_blocked', problems: ['over_budget'] } });
    /* Room for this bounty and the second one step 7 publishes. */
    const roomy = await read(await settingsRoute.PUT(request('/api/admin/bounty-settings', 'PUT', { ...tight, maxOpenBudget: now.committed + 2 * budget, revision: now.revision + 1 })));
    expect(roomy.status).toBe(200);
    const published = await read(await publishRoute.POST(request(`/api/admin/bounties/${state.bountyId}/publish`, 'POST', { revision: 1 }), byId(state.bountyId)));
    expect(published).toMatchObject({ status: 200, body: { status: 'live', revision: 2 } });
    expect(await bountyRow(state.bountyId)).toMatchObject({ status: 'live', publishedBy: admin.id, budgetCredits: budget, rewardCredits: REWARD, runFeeCredits: FEE, lockedAt: null, featuredAt: null });
    const audits = await db().select().from(schema.adminAudit).where(eq(schema.adminAudit.target, state.bountyId));
    expect(audits.map((row) => row.action)).toEqual(expect.arrayContaining(['bounty.create', 'bounty.update', 'bounty.publish']));
    for (const row of audits) expect(JSON.stringify(row)).not.toContain(SECRET);
    session.admin = null;
  });

  it('2. entry: a person with credits enters a public Ree with knowledge, accepting the terms; the bounty locks', async () => {
    const subject = uniqueName('e2e');
    const { userId, sessionToken } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'E2E', avatarUrl: null }, 'en', '/');
    people.push(userId);
    state.userId = userId;
    state.userToken = sessionToken;
    await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: 10_000, reason: 'admin_adjust', refId: userId }));
    const other = await db().transaction((tx) =>
      addGrant(tx, { userId, source: 'earned', amount: OTHER_EARNINGS, reason: 'query_fee_earned', refId: crypto.randomUUID(), withdrawableAt: new Date(Date.now() - DAY), fundingPurchaseId: null, bountyFunded: false }),
    );
    state.otherGrantId = other.grantId;
    state.reeId = (await publicRee(userId)).id;
    /* A second Ree, for another bounty in step 7; its knowledge is processed now, before the ledger's starting figure. */
    state.secondReeId = (await publicRee(userId)).id;
    state.spendable = await balanceOf(db(), userId);
    state.start = state.spendable + OTHER_EARNINGS;
    await expectLedger(userId, state.start, 'setting up');

    session.user = state.userToken;
    const page = await read(await bountyRoute.GET(request(`/api/bounties/${state.slug}`, 'GET'), bySlug(state.slug)), true);
    expect(page.status).toBe(200);
    expect(page.body.viewer).toMatchObject({ refusal: null, entry: null });
    expect(page.body.viewer.rees.find((item: { id: string }) => item.id === state.reeId)).toBeDefined();

    const enter = (payload: unknown) => entriesRoute.POST(request(`/api/bounties/${state.slug}/entries`, 'POST', payload), bySlug(state.slug));
    expect(await read(await enter({ reeId: state.reeId }), true)).toMatchObject({ status: 422, body: { error: 'terms_required' } });
    const entered = await read(await enter({ reeId: state.reeId, acceptTerms: true }), true);
    expect(entered.status).toBe(201);
    state.entryId = entered.body.entryId;
    const entry = await entryRow(state.entryId);
    const terms = (await db().select({ at: schema.bountySettings.termsConfirmedAt }).from(schema.bountySettings).where(eq(schema.bountySettings.id, 1)))[0]!;
    expect(entry).toMatchObject({ status: 'entered', userId, reeId: state.reeId, termsVersionAt: terms.at });
    expect(entry.termsAcceptedAt).not.toBeNull();
    expect((await bountyRow(state.bountyId)).lockedAt).not.toBeNull();
    /* Entering is free. */
    await expectLedger(userId, state.start, 'entering');
  });

  it('3. blind test: the fee is held, the cron passes the run, the fee is charged once and the pass waits for review', async () => {
    session.user = state.userToken;
    const started = await read(await startRoute.POST(request(`/api/bounties/entries/${state.entryId}/runs`, 'POST', { fee: FEE }), byId(state.entryId)), true);
    expect(started.status).toBe(201);
    state.runId = started.body.runId;
    const queued = await runRow(state.runId);
    expect(queued).toMatchObject({ status: 'queued', slotState: 'held', feeCredits: FEE, totalCount: 5, entryId: state.entryId });
    expect(await holdRow(queued.holdId!)).toMatchObject({ kind: 'bounty_run', amount: FEE, status: 'held', userId: state.userId });
    expect(await bountyRow(state.bountyId)).toMatchObject({ slotsTaken: 1, status: 'live' });
    expect(await balanceOf(db(), state.userId)).toBe(state.spendable - FEE);
    await expectLedger(state.userId, state.start - FEE, 'starting the run');

    const progress = async () => read(await progressRoute.GET(request(`/api/bounties/runs/${state.runId}`, 'GET'), byId(state.runId)), true);
    expect((await progress()).body).toMatchObject({ status: 'queued', totalCount: 5, done: 0, passedCount: null, score: null });

    for (let ticks = 0; ticks < 5 && (await runRow(state.runId)).status !== 'passed'; ticks += 1) await tick();
    const run = await runRow(state.runId);
    expect(run, 'the run after the cron').toMatchObject({ status: 'passed', slotState: 'kept', passedCount: 5, totalCount: 5 });
    const done = await progress();
    expect(done).toMatchObject({ status: 200, body: { id: state.runId, status: 'passed', totalCount: 5, done: 5, passedCount: 5, score: run.score } });
    expect(Object.keys(done.body).sort()).toEqual(['done', 'finishedAt', 'id', 'passedCount', 'score', 'status', 'totalCount']);

    /* Charged once: the hold and its settlement, nothing given back. */
    expect((await linesFor(state.runId)).sort((a, b) => a.reason.localeCompare(b.reason))).toEqual([
      { reason: 'bounty_run_fee', delta: 0 },
      { reason: 'bounty_run_hold', delta: -FEE },
    ]);
    expect((await holdRow(run.holdId!)).status).toBe('settled');
    await expectLedger(state.userId, state.start - FEE, 'the run passing');
    /* A public Ree: review starts at once, no place held for it to go public. */
    const waiting = await entryRow(state.entryId);
    expect(waiting).toMatchObject({ status: 'pending_review', passingRunId: state.runId, slotHeldUntil: null });
    expect(waiting.reviewDueAt!.getTime()).toBeGreaterThan(Date.now() + 6 * DAY);
    const passed = (await noticesOf(state.userId)).filter((row) => row.kind === 'bounty_run_passed');
    expect(passed.map((row) => [row.refId, row.params.public])).toEqual([[state.runId, 1]]);

    /* Another tick changes nothing. */
    await tick();
    expect(await linesFor(state.runId)).toHaveLength(2);
    expect(await bountyRow(state.bountyId)).toMatchObject({ slotsTaken: 1 });
    await expectLedger(state.userId, state.start - FEE, 'another tick');
  });

  it('4. review: the console confirms the pass', async () => {
    session.admin = state.adminToken;
    const approved = await read(await reviewRoute.POST(request(`/api/admin/bounties/entries/${state.entryId}/review`, 'POST', { action: 'approve' }), byId(state.entryId)));
    expect(approved).toEqual({ status: 200, body: { ok: true } });
    expect(await entryRow(state.entryId)).toMatchObject({ status: 'approved', approvedBy: state.adminId });
    const twice = await read(await reviewRoute.POST(request(`/api/admin/bounties/entries/${state.entryId}/review`, 'POST', { action: 'approve' }), byId(state.entryId)));
    expect(twice).toMatchObject({ status: 409, body: { error: 'stale' } });
    expect(await bountyRow(state.bountyId)).toMatchObject({ slotsTaken: 1 });
    await expectLedger(state.userId, state.start - FEE, 'review');
  });

  it('5. award: the reward is a withdrawable, bounty-funded grant, the entry keeps public, the person is told', async () => {
    session.admin = state.adminToken;
    const awarded = await read(await awardRoute.POST(request(`/api/admin/bounties/entries/${state.entryId}/award`, 'POST', { action: 'award' }), byId(state.entryId)));
    expect(awarded).toMatchObject({ status: 200, body: { reward: REWARD } });
    state.grantId = awarded.body.grantId;
    const grant = await grantRow(state.grantId);
    expect(grant).toMatchObject({ userId: state.userId, source: 'earned', bountyFunded: true, amount: REWARD, remaining: REWARD, clawedBackEntryId: null });
    expect(grant.withdrawableAt!.getTime()).toBeLessThanOrEqual(Date.now());
    expect(await linesFor(state.entryId)).toEqual([{ reason: 'bounty_reward', delta: REWARD }]);
    const entry = await entryRow(state.entryId);
    expect(entry).toMatchObject({ status: 'awarded', awardGrantId: state.grantId, awardedBy: state.adminId, clawedBackCredits: 0 });
    expect(entry.keepPublicUntil!.getTime() - entry.awardedAt!.getTime()).toBe(90 * DAY);
    /* One of two places paid: the bounty stays live. */
    expect(await bountyRow(state.bountyId)).toMatchObject({ awardedCredits: REWARD, status: 'live' });
    const notice = (await noticesOf(state.userId)).find((row) => row.kind === 'bounty_awarded');
    expect(notice).toMatchObject({ refId: state.entryId, params: { reward: REWARD, minimum: expect.any(Number), until: entry.keepPublicUntil!.toISOString() } });
    expect((await earnedBalance(db(), state.userId)).withdrawable).toBe(REWARD + OTHER_EARNINGS);
    await expectLedger(state.userId, state.start - FEE + REWARD, 'the award');
  });

  it('6. payout: part of the reward is requested, approved in the console and paid', async () => {
    await payable(state.userId);
    session.user = state.userToken;
    const overview = await read(await billingRoute.GET(request('/api/billing/payouts', 'GET')), true);
    expect(overview).toMatchObject({ status: 200, body: { stage: 'eligible', withdrawable: REWARD + OTHER_EARNINGS, minimum: 1_000 } });
    const asked = await read(await billingRoute.POST(request('/api/billing/payouts', 'POST', { credits: FIRST_PAYOUT })), true);
    expect(asked).toMatchObject({ status: 201, body: { payout: { status: 'pending', credits: FIRST_PAYOUT } } });
    state.firstPayoutId = asked.body.payout.id;
    /* The reward matures last of the earnings, so a payout draws on it first. */
    const hold = await holdRow((await payoutRow(state.firstPayoutId)).holdId!);
    expect(hold.allocations.map((part) => [part.grantId, part.amount])).toEqual([[state.grantId, FIRST_PAYOUT]]);
    await expectLedger(state.userId, state.start - FEE + REWARD - FIRST_PAYOUT, 'the first payout request');

    session.admin = state.adminToken;
    const approved = await read(await approvePayoutRoute.POST(request(`/api/admin/payouts/${state.firstPayoutId}/approve`, 'POST', {}), byId(state.firstPayoutId)));
    expect(approved).toMatchObject({ status: 200, body: { payout: { status: 'approved' } } });
    const paid = await read(await paidRoute.POST(request(`/api/admin/payouts/${state.firstPayoutId}/paid`, 'POST', { transferId: uniqueName('PAYPAL'), paid: '0.75' }), byId(state.firstPayoutId)));
    expect(paid).toMatchObject({ status: 200, body: { payout: { status: 'paid', paidCents: 75, feeCredits: 500 } } });
    expect((await linesFor(state.firstPayoutId)).map((line) => line.delta).sort((a, b) => a - b)).toEqual([-FIRST_PAYOUT, 0]);
    expect((await holdRow(hold.id)).status).toBe('settled');
    expect((await grantRow(state.grantId)).remaining).toBe(REWARD - FIRST_PAYOUT);
    const told = (await noticesOf(state.userId)).filter((row) => row.kind === 'payout' && row.refId === state.firstPayoutId).map((row) => row.params.status);
    expect(told.sort()).toEqual(['approved', 'paid']);
    await expectLedger(state.userId, state.start - FEE + REWARD - FIRST_PAYOUT, 'the payment');
  });

  it('7. clawback: a violation takedown releases the waiting payout, takes back only what is left into the bounty’s budget, bars the account from bounties and payouts and leaves its other earnings in the balance', async () => {
    session.user = state.userToken;
    const asked = await read(await billingRoute.POST(request('/api/billing/payouts', 'POST', { credits: SECOND_PAYOUT })), true);
    expect(asked).toMatchObject({ status: 201, body: { payout: { status: 'pending', credits: SECOND_PAYOUT } } });
    state.secondPayoutId = asked.body.payout.id;
    const secondHold = (await payoutRow(state.secondPayoutId)).holdId!;
    expect((await holdRow(secondHold)).allocations.map((part) => [part.grantId, part.amount])).toEqual([[state.grantId, SECOND_PAYOUT]]);
    await expectLedger(state.userId, state.start - FEE + REWARD - FIRST_PAYOUT - SECOND_PAYOUT, 'the second payout request');

    /* Meanwhile the person entered a second bounty with another Ree. */
    session.admin = state.adminToken;
    const second = await publishedBounty(uniqueName('Plesiosaur necks'));
    state.secondBountyId = second.id;
    const entered = await read(await entriesRoute.POST(request(`/api/bounties/${second.slug}/entries`, 'POST', { reeId: state.secondReeId, acceptTerms: true }), bySlug(second.slug)), true);
    expect(entered.status).toBe(201);
    state.secondEntryId = entered.body.entryId;

    const reclaim = REWARD - FIRST_PAYOUT;
    expect(await takedown.rewardStanding(db(), state.entryId)).toMatchObject({ reward: REWARD, paidOut: FIRST_PAYOUT, inPayouts: SECOND_PAYOUT, remaining: REWARD - FIRST_PAYOUT - SECOND_PAYOUT, reclaim });
    await takeDownRee(state.adminId, state.reeId, 'Copied from a book', new Date(), { category: 'violation', confirm: true });

    /* The waiting payout is rejected and its hold given back; the paid one stays paid. */
    expect(await payoutRow(state.secondPayoutId)).toMatchObject({ status: 'rejected', reviewNote: 'Copied from a book' });
    expect((await holdRow(secondHold)).status).toBe('released');
    expect(await payoutRow(state.firstPayoutId)).toMatchObject({ status: 'paid', paidCents: 75 });
    /* Only what was not withdrawn is taken back. */
    expect(await grantRow(state.grantId)).toMatchObject({ remaining: 0, clawedBackEntryId: state.entryId });
    expect(await entryRow(state.entryId)).toMatchObject({ status: 'awarded', clawedBackCredits: reclaim });
    expect((await linesFor(state.entryId)).sort((a, b) => a.reason.localeCompare(b.reason))).toEqual([
      { reason: 'bounty_reward', delta: REWARD },
      { reason: 'bounty_reward_clawback', delta: -reclaim },
    ]);
    expect((await linesFor(state.secondPayoutId)).map((line) => line.delta).sort((a, b) => a - b)).toEqual([-SECOND_PAYOUT, SECOND_PAYOUT]);
    /* What was taken back returns to the bounty's budget; the winner's place stays taken. */
    expect(await bountyRow(state.bountyId)).toMatchObject({ awardedCredits: FIRST_PAYOUT, slotsTaken: 1 });
    /* What was paid out left with the payment; the rest of the reward is gone again, so only the fee is spent. */
    await expectLedger(state.userId, state.start - FEE, 'the clawback');

    /* Barred for the violation, and the open entry elsewhere is settled. */
    const [ban] = await db().select().from(schema.bountyBan).where(eq(schema.bountyBan.userId, state.userId));
    expect(ban).toMatchObject({ reason: 'violation', entryId: state.entryId, createdBy: state.adminId });
    expect(await entryRow(state.secondEntryId)).toMatchObject({ status: 'disqualified' });
    expect((await db().select().from(schema.ree).where(eq(schema.ree.id, state.reeId)))[0]).toMatchObject({ isPublic: false, isPublished: false, moderatedBy: state.adminId });

    const notices = await noticesOf(state.userId);
    expect(notices.find((row) => row.kind === 'takedown' && row.refId === state.reeId)?.params).toMatchObject({ bountyClawback: reclaim, paidOut: FIRST_PAYOUT, payoutRejected: 1, titleEn: state.title });
    expect(notices.find((row) => row.kind === 'payout' && row.refId === state.secondPayoutId)).toMatchObject({ text: 'Copied from a book', params: { status: 'rejected', credits: SECOND_PAYOUT } });
    const audits = await db().select({ action: schema.adminAudit.action }).from(schema.adminAudit).where(inArray(schema.adminAudit.target, [state.bountyId, state.secondPayoutId, state.reeId]));
    expect(audits.map((row) => row.action)).toEqual(expect.arrayContaining(['bounty.takedown_clawback', 'payout.rejected', 'ree.takedown']));

    /* No more entering or running, through the routes the pages use. */
    session.user = state.userToken;
    const enterAgain = await read(await entriesRoute.POST(request(`/api/bounties/${state.slug}/entries`, 'POST', { reeId: state.secondReeId, acceptTerms: true }), bySlug(state.slug)), true);
    expect(enterAgain).toMatchObject({ status: 409, body: { error: 'banned' } });
    const runAgain = await read(await startRoute.POST(request(`/api/bounties/entries/${state.secondEntryId}/runs`, 'POST', { fee: FEE }), byId(state.secondEntryId)), true);
    expect(runAgain).toMatchObject({ status: 409, body: { error: 'banned' } });
    expect(await db().select().from(schema.bountyRun).where(eq(schema.bountyRun.entryId, state.secondEntryId))).toHaveLength(0);

    /* The other earnings and the spendable credits stay in the balance, but nothing can be withdrawn while the ban lasts. */
    expect(await grantRow(state.otherGrantId)).toMatchObject({ remaining: OTHER_EARNINGS, clawedBackEntryId: null });
    expect(await balanceOf(db(), state.userId)).toBe(state.spendable - FEE);
    const overview = await read(await billingRoute.GET(request('/api/billing/payouts', 'GET')), true);
    expect(overview).toMatchObject({ status: 200, body: { stage: 'bounty_banned', withdrawable: OTHER_EARNINGS } });
    const refusedPayout = await read(await billingRoute.POST(request('/api/billing/payouts', 'POST', { credits: OTHER_EARNINGS })), true);
    expect(refusedPayout).toMatchObject({ status: 409, body: { error: 'bounty_banned' } });
    expect((await db().select().from(schema.payout).where(eq(schema.payout.userId, state.userId))).map((row) => row.status).sort()).toEqual(['paid', 'rejected']);
    expect((await earnedBalance(db(), state.userId)).withdrawable).toBe(OTHER_EARNINGS);
    expect(await payouts.payoutOverview(state.userId)).toMatchObject({ withdrawable: OTHER_EARNINGS, open: null });
    const page = await read(await bountyRoute.GET(request(`/api/bounties/${state.slug}`, 'GET'), bySlug(state.slug)), true);
    expect(page.body.viewer).toMatchObject({ refusal: 'banned' });
  });

  it('8. nothing hidden leaks: no question, reference answer or rubric line in what the person was shown, their notices, the audit or a log line', async () => {
    expect(shown.length).toBeGreaterThan(10);
    for (const body of shown) expect(body).not.toContain(SECRET);
    const notices = await noticesOf(state.userId);
    expect(notices.length).toBeGreaterThan(0);
    for (const row of notices) expect(JSON.stringify(row)).not.toContain(SECRET);
    const audits = await db().select().from(schema.adminAudit).where(inArray(schema.adminAudit.target, created));
    for (const row of audits) expect(JSON.stringify(row)).not.toContain(SECRET);
    expect(logged.filter((line) => line.includes(SECRET))).toEqual([]);
    /* The run itself did carry them: the check above looks at the right text. */
    const answers = await db().select({ id: schema.bountyQuestion.id }).from(schema.bountyQuestion).where(and(eq(schema.bountyQuestion.bountyId, state.bountyId), sql`${schema.bountyQuestion.question} like ${`%${SECRET}%`}`));
    expect(answers).toHaveLength(5);
  });
});
