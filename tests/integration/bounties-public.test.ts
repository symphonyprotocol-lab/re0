/**
 * Bounties for everyone (docs/design/bounties.md §7.1, §8.1, phase 4), with
 * the fake model: the public list, a bounty's page and its API never carry a
 * question, a variant, a reference answer or a rubric -- not even to the
 * person whose Ree answered them; who may enter which Ree, each refusal;
 * entering locks the bounty (bounty, then Ree, then entry) and fixes its
 * questions; the fee a run starts at; withdrawing. Entering records the
 * terms the person accepted; re0's own accounts (O7) are refused at entry,
 * at a run's start and at the award; any failed run may be appealed within
 * its 14 days; a person with many Rees can page and search them.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { startFakeOpenAi, type FakeOpenAi } from '../fixtures/fake-openai';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

let token: string | undefined;
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 're0_session' && token ? { value: token } : undefined) }),
  headers: async () => new Headers(),
}));

const { db, schema } = await import('@/lib/infra/db');
const { createSession, sessionTokenHash } = await import('@/lib/services/auth');
const listRoute = await import('@/app/api/bounties/route');
const bountyRoute = await import('@/app/api/bounties/[slug]/route');
const entriesRoute = await import('@/app/api/bounties/[slug]/entries/route');
const entryRoute = await import('@/app/api/bounties/entries/[id]/route');
const runRoute = await import('@/app/api/bounties/runs/[id]/route');
const startRoute = await import('@/app/api/bounties/entries/[id]/runs/route');
const appealsRoute = await import('@/app/api/bounties/appeals/route');
const reesRoute = await import('@/app/api/bounties/[slug]/rees/route');
const listPage = await import('@/app/(product)/(site)/bounties/page');
const detailPage = await import('@/app/(product)/(no-loading)/bounties/[slug]/page');
const knowledge = await import('@/lib/services/knowledge');
const rees = await import('@/lib/services/rees');
const runs = await import('@/lib/services/bounty-runs');
const bounties = await import('@/lib/services/bounties');
const { addGrant } = await import('@/lib/services/credits');
const { newReeDraft } = await import('@/lib/domain/ree');
const { forgetModelCache } = await import('@/lib/infra/ai/models');
const { BOUNTY_DEFAULTS, budgetOf, deadlineFor } = await import('@/lib/domain/bounty');

const SECRET = 'QSECRET';
/** The person accepted the bounty terms, as the enter dialog has them do. */
const ACCEPT = { acceptTerms: true } as const;
const PAGE = 'Mosasaurs were marine reptiles of the Late Cretaceous. Mosasaurs swam by moving their tails, like sharks, through warm shallow seas.';
const ASK = 'How did mosasaurs swim, these marine reptiles of the Late Cretaceous seas?';

let fake: FakeOpenAi;
const created: string[] = [];
const people: string[] = [];
const administrators: string[] = [];

beforeAll(async () => {
  fake = await startFakeOpenAi();
  pointModelsAt(fake.baseUrl);
  forgetModelCache();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  token = undefined;
  const made = (await db().select({ id: schema.bounty.id }).from(schema.bounty).where(inArray(schema.bounty.id, created))).map((row) => row.id);
  if (made.length) {
    await db().delete(schema.bountyBan).where(inArray(schema.bountyBan.userId, people));
    await db().delete(schema.bountyAppeal).where(inArray(schema.bountyAppeal.bountyId, made));
    await db().update(schema.bountyEntry).set({ passingRunId: null }).where(inArray(schema.bountyEntry.bountyId, made));
    await db().delete(schema.bountyRun).where(inArray(schema.bountyRun.bountyId, made));
    await db().delete(schema.bountyEntry).where(inArray(schema.bountyEntry.bountyId, made));
    await db().delete(schema.bounty).where(inArray(schema.bounty.id, made));
  }
  if (administrators.length) await db().delete(schema.administrator).where(inArray(schema.administrator.id, administrators));
  await fake?.close();
});

async function person(credits = 10_000, email?: string) {
  const subject = uniqueName('bp');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: email ?? `${subject}@example.test`, displayName: 'P', avatarUrl: null }, 'en', '/');
  if (credits > 0) await db().transaction((tx) => addGrant(tx, { userId, source: 'pack', amount: credits, reason: 'admin_adjust', refId: userId }));
  people.push(userId);
  return userId;
}

async function reeOf(userId: string, { ready = true } = {}) {
  await rees.saveDraft(userId, { ...newReeDraft(), name: 'Marine reptiles', category: 'technology', step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(userId);
  if (ready) {
    const id = await knowledge.addKnowledge(userId, ree, { kind: 'text', title: 'Mosasaurs', content: PAGE });
    await knowledge.processKnowledge(id);
  }
  return ree;
}

/** A live bounty whose five questions, variants, reference answers and rubrics all carry `SECRET`. */
async function liveBounty(changes: Partial<typeof schema.bounty.$inferInsert> = {}) {
  const reward = BOUNTY_DEFAULTS.rewardCredits;
  const places = changes.maxWinners ?? BOUNTY_DEFAULTS.maxWinners;
  const [row] = await db()
    .insert(schema.bounty)
    .values({
      slug: uniqueName('bpub'),
      status: 'live',
      subject: 'paleo',
      title: { zh: '白垩纪海洋爬行动物', en: 'Cretaceous marine reptiles' },
      scope: { zh: '范围', en: 'Scope' },
      brief: { zh: '说明', en: 'Brief' },
      knowledgePoints: [{ zh: '沧龙', en: 'Mosasaurs' }],
      lang: 'en',
      rewardCredits: reward,
      maxWinners: places,
      budgetCredits: budgetOf(reward, places),
      runFeeCredits: 200,
      maxRunsPerUser: 3,
      runCooldownMinutes: 360,
      keepPublicDays: 90,
      passRule: BOUNTY_DEFAULTS.passRule,
      deadlineAt: deadlineFor('2099-12-31')!,
      publishedAt: new Date(),
      ...changes,
    })
    .returning();
  created.push(row!.id);
  await db()
    .insert(schema.bountyQuestion)
    .values(
      [0, 1, 2, 3, 4].map((at) => ({
        bountyId: row!.id,
        ordinal: at + 1,
        kind: 'answer' as const,
        question: `${ASK} ${SECRET}q${at}`,
        variants: [{ text: `${ASK} ${SECRET}v${at} Mosasaurs, marine reptiles, swam?`, draft: false }],
        referenceAnswer: `They swam with their tails ${SECRET}r${at}`,
        rubric: [`Says tails ${SECRET}b${at}`, `Cites a source ${SECRET}c${at}`],
      })),
    );
  return row!;
}

const bountyOf = async (id: string) => (await db().select().from(schema.bounty).where(eq(schema.bounty.id, id)))[0]!;
const entryOf = async (id: string) => (await db().select().from(schema.bountyEntry).where(eq(schema.bountyEntry.id, id)))[0]!;
const tick = () => runs.processBountyRuns({ budgetMs: 60_000, concurrency: 2 });

/** Signs `userId` in for the route handlers; null signs out. */
async function signIn(userId: string | null) {
  if (!userId) {
    token = undefined;
    return;
  }
  token = crypto.randomUUID();
  await db().insert(schema.session).values({ id: await sessionTokenHash(token), userId, expiresAt: new Date(Date.now() + 600_000) });
}

const HEADERS = { 'content-type': 'application/json', origin: 'http://localhost:3000', host: 'localhost:3000' };
const request = (path: string, init: { method?: string; body?: unknown } = {}) =>
  new NextRequest(`http://localhost:3000${path}`, { method: init.method ?? 'GET', headers: HEADERS, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) });
const enterVia = (slug: string, reeId: string, extra: Record<string, unknown> = { acceptTerms: true }) =>
  entriesRoute.POST(request(`/api/bounties/${slug}/entries`, { method: 'POST', body: { reeId, ...extra } }), { params: Promise.resolve({ slug }) });

/** Puts an account on the console's may-not-enter list (O7), or takes it off. */
const listAccount = (userId: string, on: boolean) =>
  db()
    .update(schema.bountySettings)
    .set({ excludedUserIds: on ? sql`array_append(${schema.bountySettings.excludedUserIds}, ${userId}::uuid)` : sql`array_remove(${schema.bountySettings.excludedUserIds}, ${userId}::uuid)` })
    .where(eq(schema.bountySettings.id, 1));

/** A finished, failed run of an entry, `daysAgo` days back. */
async function failedRun(entry: { id: string; bountyId: string; reeId: string; userId: string }, daysAgo: number) {
  const at = new Date(Date.now() - daysAgo * 86_400_000);
  const [run] = await db()
    .insert(schema.bountyRun)
    .values({
      bountyId: entry.bountyId,
      entryId: entry.id,
      reeId: entry.reeId,
      userId: entry.userId,
      status: 'failed',
      slotState: 'released',
      feeCredits: 200,
      seed: 1,
      snapshot: { asOf: at.toISOString(), systemPromptDigest: '', knowledge: [] },
      totalCount: 5,
      passedCount: 2,
      score: 40,
      createdAt: at,
      finishedAt: at,
    })
    .returning();
  return run!;
}

describeWithDb('what the public sees of a bounty', () => {
  it('never carries a question, a variant, a reference answer or a rubric: not in the API, not in the pages, not to the entrant whose Ree answered them', async () => {
    const row = await liveBounty();
    const userId = await person();
    const ree = await reeOf(userId);
    const entered = await bounties.enterBounty(userId, row.slug, ree.id, ACCEPT);
    expect(entered.ok).toBe(true);
    const entryId = entered.ok ? entered.entryId : '';
    const start = await runs.startBountyRun(userId, entryId, { feeShown: 200 });
    if (!start.ok) throw new Error(start.reason);
    for (let round = 0; round < 6; round += 1) await tick();

    await signIn(userId);
    const seen: string[] = [];
    seen.push(await (await listRoute.GET(request('/api/bounties'))).text());
    seen.push(await (await listRoute.GET(request('/api/bounties?subject=paleo&sort=reward'))).text());
    const detail = await bountyRoute.GET(request(`/api/bounties/${row.slug}`), { params: Promise.resolve({ slug: row.slug }) });
    const body = await detail.text();
    seen.push(body);
    /* The entrant does see their own run: how far it got and its result. */
    const viewer = JSON.parse(body).viewer;
    expect(viewer.entry.id).toBe(entryId);
    expect(viewer.runs[0].id).toBe(start.runId);
    expect(viewer.runs[0].totalCount).toBe(5);
    const progress = await runRoute.GET(request(`/api/bounties/runs/${start.runId}`), { params: Promise.resolve({ id: start.runId }) });
    expect(progress.status).toBe(200);
    seen.push(await progress.text());
    /* What the pages hand the browser: the RSC payload is their props. */
    seen.push(JSON.stringify((await detailPage.default({ params: Promise.resolve({ slug: row.slug }) })).props));
    seen.push(JSON.stringify((await listPage.default({ searchParams: Promise.resolve({}) })).props));
    await signIn(null);
    seen.push(JSON.stringify((await detailPage.default({ params: Promise.resolve({ slug: row.slug }) })).props));
    expect(seen.filter((text) => text.includes('Cretaceous marine reptiles'))).toHaveLength(seen.length - 1);
    for (const text of seen) expect(text).not.toContain(SECRET);
  });

  it('lists live, full and ended bounties by status, a draft or a paused one nowhere, and gives a draft no page', async () => {
    const live = await liveBounty({ subject: 'ling' });
    const full = await liveBounty({ subject: 'ling', status: 'full', maxWinners: 1, slotsTaken: 1 });
    const ended = await liveBounty({ subject: 'ling', status: 'ended' });
    const draft = await liveBounty({ subject: 'ling', status: 'draft' });
    const paused = await liveBounty({ subject: 'ling', status: 'paused' });
    const { items } = await bounties.listPublicBounties({ subject: 'ling' });
    const mine = items.filter((item) => [live, full, ended, draft, paused].some((row) => row.id === item.id));
    expect(mine.map((item) => item.id)).toEqual([live.id, full.id, ended.id]);
    expect(mine[0]!.questionCount).toBe(5);
    expect(await bounties.publicBounty(draft.slug)).toBeNull();
    expect((await bounties.publicBounty(paused.slug))?.status).toBe('paused');
    await signIn(null);
    expect((await bountyRoute.GET(request(`/api/bounties/${draft.slug}`), { params: Promise.resolve({ slug: draft.slug }) })).status).toBe(404);
  });

  it('dates a published bounty’s brief when it changes, never a draft’s, and not for another field', async () => {
    const { consoleAdministrator } = await import('../fixtures/console-administrator');
    const adminBounties = await import('@/lib/services/admin-bounties');
    const admin = await consoleAdministrator();
    const fields = (brief: { zh: string; en: string }, rewardCredits = 20_000) => ({
      subject: 'paleo',
      lang: 'en',
      title: { zh: '白垩纪海洋爬行动物', en: 'Cretaceous marine reptiles' },
      scope: { zh: '范围', en: 'Scope' },
      brief,
      knowledgePoints: [
        { zh: '沧龙', en: 'Mosasaurs' },
        { zh: '蛇颈龙', en: 'Plesiosaurs' },
        { zh: '鱼龙', en: 'Ichthyosaurs' },
      ],
      rewardCredits,
      maxWinners: 5,
      runFeeCredits: 200,
      maxRunsPerUser: 3,
      runCooldownMinutes: 360,
      keepPublicDays: 90,
      passRule: { accuracy: 7, citation: 6 },
      deadline: '2099-12-31',
    });
    const save = async (id: string, brief: { zh: string; en: string }, reward?: number) =>
      adminBounties.saveBounty(admin.id, id, { revision: (await bountyOf(id)).revision, fields: fields(brief, reward) });

    const live = await liveBounty();
    await save(live.id, { zh: '说明', en: 'Brief' }, 10_000);
    expect((await bountyOf(live.id)).briefUpdatedAt).toBeNull();
    await save(live.id, { zh: '新的说明', en: 'New brief' }, 10_000);
    const dated = (await bountyOf(live.id)).briefUpdatedAt;
    expect(dated).not.toBeNull();
    expect((await bounties.publicBounty(live.slug))?.briefUpdatedAt).toBe(dated!.toISOString());

    const draft = await liveBounty({ status: 'draft', publishedAt: null });
    await save(draft.id, { zh: '新的说明', en: 'New brief' });
    expect((await bountyOf(draft.id)).briefUpdatedAt).toBeNull();
  });
});

describeWithDb('entering', () => {
  it('locks the bounty for the first entry and fixes its questions; the next entry leaves the moment alone', async () => {
    const row = await liveBounty();
    expect(row.lockedAt).toBeNull();
    const first = await person();
    const firstRee = await reeOf(first);
    await signIn(first);
    const response = await enterVia(row.slug, firstRee.id);
    expect(response.status).toBe(201);
    const { entryId } = await response.json();
    expect((await entryOf(entryId)).status).toBe('entered');
    const locked = (await bountyOf(row.id)).lockedAt;
    expect(locked).not.toBeNull();
    const second = await person();
    const secondRee = await reeOf(second);
    await signIn(second);
    expect((await enterVia(row.slug, secondRee.id)).status).toBe(201);
    expect((await bountyOf(row.id)).lockedAt?.getTime()).toBe(locked!.getTime());
  });

  it('refuses each case with its reason, and the enter dialog greys the same Rees for the same reasons', async () => {
    const row = await liveBounty();
    const other = await liveBounty();
    const won = await liveBounty({ status: 'ended' });
    const userId = await person();
    const [inOther, hasWon, notReady, takenDown, gone, good] = [await reeOf(userId), await reeOf(userId), await reeOf(userId, { ready: false }), await reeOf(userId), await reeOf(userId), await reeOf(userId)];
    expect((await bounties.enterBounty(userId, other.slug, inOther.id, ACCEPT)).ok).toBe(true);
    const { grantId } = await db().transaction((tx) => addGrant(tx, { userId, source: 'earned', amount: 1, reason: 'admin_adjust', refId: won.id }));
    await db().insert(schema.bountyEntry).values({ bountyId: won.id, userId, reeId: hasWon.id, status: 'awarded', awardedAt: new Date(), awardGrantId: grantId });
    await db().update(schema.ree).set({ moderatedAt: new Date() }).where(eq(schema.ree.id, takenDown.id));
    await db().update(schema.ree).set({ deletedAt: new Date() }).where(eq(schema.ree.id, gone.id));
    const stranger = await person();
    const strangers = await reeOf(stranger);

    const reasons = async (reeId: string) => {
      const result = await bounties.enterBounty(userId, row.slug, reeId, ACCEPT);
      return result.ok ? 'ok' : result.reason;
    };
    expect(await reasons(inOther.id)).toBe('ree_in_other_bounty');
    expect(await reasons(hasWon.id)).toBe('ree_has_won');
    expect(await reasons(notReady.id)).toBe('ree_not_ready');
    expect(await reasons(takenDown.id)).toBe('ree_taken_down');
    expect(await reasons(gone.id)).toBe('ree_gone');
    expect(await reasons(strangers.id)).toBe('not_owner');
    expect(await reasons(crypto.randomUUID())).toBe('not_found');

    const item = (await bounties.publicBounty(row.slug))!;
    const view = await bounties.viewerState(userId, item);
    const why = Object.fromEntries(view.rees.map((ree) => [ree.id, ree.refusal]));
    expect(why[inOther.id]).toBe('ree_in_other_bounty');
    expect(why[hasWon.id]).toBe('ree_has_won');
    expect(why[notReady.id]).toBe('ree_not_ready');
    expect(why[takenDown.id]).toBe('ree_taken_down');
    expect(why[good.id]).toBeNull();
    expect(view.rees.find((ree) => ree.id === inOther.id)?.other?.en).toBe('Cretaceous marine reptiles');
    expect(view.rees.some((ree) => ree.id === gone.id)).toBe(false);
    expect(view.refusal).toBeNull();

    /* One entry per person; then that Ree, withdrawn, may not come back, but another may. */
    expect(await reasons(good.id)).toBe('ok');
    const another = await reeOf(userId);
    expect(await reasons(another.id)).toBe('already_entered');
    const entry = (await db().select().from(schema.bountyEntry).where(eq(schema.bountyEntry.reeId, good.id)))[0]!;
    expect(await bounties.withdrawEntry(userId, entry.id)).toEqual({ ok: true });
    expect(await reasons(good.id)).toBe('ree_entered_before');
    expect(await reasons(another.id)).toBe('ok');
  });

  it('refuses the barred, re0’s own accounts, and bounties that are paused, ended, past their deadline or drafts; a full one may still be entered', async () => {
    const cases: [string, Partial<typeof schema.bounty.$inferInsert>, string][] = [
      ['paused', { status: 'paused' }, 'closed'],
      ['ended', { status: 'ended' }, 'closed'],
      ['cancelled', { status: 'cancelled' }, 'closed'],
      ['past its deadline', { deadlineAt: new Date(Date.now() - 60_000) }, 'closed'],
      ['a draft', { status: 'draft' }, 'not_found'],
      ['full', { status: 'full', maxWinners: 1, slotsTaken: 1 }, 'ok'],
    ];
    for (const [label, changes, expected] of cases) {
      const row = await liveBounty(changes);
      const userId = await person();
      const ree = await reeOf(userId);
      const result = await bounties.enterBounty(userId, row.slug, ree.id, ACCEPT);
      expect(result.ok ? 'ok' : result.reason, label).toBe(expected);
      if (expected !== 'ok') expect((await bountyOf(row.id)).lockedAt, label).toBeNull();
    }

    const row = await liveBounty();
    const barred = await person();
    const barredRee = await reeOf(barred);
    await db().insert(schema.bountyBan).values({ userId: barred, reason: 'violation' });
    expect(await bounties.enterBounty(barred, row.slug, barredRee.id, ACCEPT)).toEqual({ ok: false, reason: 'banned' });
    expect((await bounties.viewerState(barred, (await bounties.publicBounty(row.slug))!)).refusal).toBe('banned');

    const official = await person();
    const officialRee = await reeOf(official);
    await db().update(schema.user).set({ role: 'official' }).where(eq(schema.user.id, official));
    expect(await bounties.enterBounty(official, row.slug, officialRee.id, ACCEPT)).toEqual({ ok: false, reason: 'staff' });

    const email = `${uniqueName('staff')}@example.test`;
    const [administrator] = await db().insert(schema.administrator).values({ name: 'Staff', email, passwordHash: 'x', totpSecretCipher: 'x' }).returning();
    administrators.push(administrator!.id);
    const staff = await person(10_000, email.toUpperCase());
    const staffRee = await reeOf(staff);
    expect(await bounties.enterBounty(staff, row.slug, staffRee.id, ACCEPT)).toEqual({ ok: false, reason: 'staff' });
    expect((await bounties.viewerState(staff, (await bounties.publicBounty(row.slug))!)).refusal).toBe('staff');
    expect((await bountyOf(row.id)).lockedAt).toBeNull();

    /* Through the API: signed out, a bad id, a refusal. */
    await signIn(null);
    expect((await enterVia(row.slug, staffRee.id)).status).toBe(401);
    await signIn(staff);
    expect((await enterVia(row.slug, 'not-a-uuid')).status).toBe(400);
    const refused = await enterVia(row.slug, staffRee.id);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe('staff');
  });

  it('lets one of two simultaneous entries of the same Ree in two bounties through, and one of one person’s two Rees in one bounty', async () => {
    const [a, b] = [await liveBounty(), await liveBounty()];
    const userId = await person();
    const ree = await reeOf(userId);
    const both = await Promise.all([bounties.enterBounty(userId, a.slug, ree.id, ACCEPT), bounties.enterBounty(userId, b.slug, ree.id, ACCEPT)]);
    expect(both.filter((result) => result.ok)).toHaveLength(1);
    expect(both.find((result) => !result.ok)).toMatchObject({ ok: false, reason: 'ree_in_other_bounty' });

    const c = await liveBounty();
    const other = await person();
    const [one, two] = [await reeOf(other), await reeOf(other)];
    const pair = await Promise.all([bounties.enterBounty(other, c.slug, one.id, ACCEPT), bounties.enterBounty(other, c.slug, two.id, ACCEPT)]);
    expect(pair.filter((result) => result.ok)).toHaveLength(1);
    expect(pair.find((result) => !result.ok)).toMatchObject({ ok: false, reason: 'already_entered' });
    expect((await db().select().from(schema.bountyEntry).where(eq(schema.bountyEntry.bountyId, c.id)))).toHaveLength(1);
  });
});

describeWithDb('starting a run and withdrawing', () => {
  it('refuses a run at a fee the page did not show (fee_changed), and starts one at the one it did', async () => {
    const row = await liveBounty();
    const userId = await person();
    const ree = await reeOf(userId);
    const entered = await bounties.enterBounty(userId, row.slug, ree.id, ACCEPT);
    if (!entered.ok) throw new Error(entered.reason);
    await signIn(userId);
    const start = (fee: number) => startRoute.POST(request(`/api/bounties/entries/${entered.entryId}/runs`, { method: 'POST', body: { fee } }), { params: Promise.resolve({ id: entered.entryId }) });
    const stale = await start(150);
    expect(stale.status).toBe(409);
    expect((await stale.json()).error).toBe('fee_changed');
    expect(await db().select().from(schema.bountyRun).where(eq(schema.bountyRun.entryId, entered.entryId))).toHaveLength(0);
    expect((await start(200)).status).toBe(201);
  });

  it('withdraws only an entry that is the caller’s, still entered, with no run open', async () => {
    const row = await liveBounty();
    const userId = await person();
    const ree = await reeOf(userId);
    const entered = await bounties.enterBounty(userId, row.slug, ree.id, ACCEPT);
    if (!entered.ok) throw new Error(entered.reason);
    const withdraw = (id: string) => entryRoute.DELETE(request(`/api/bounties/entries/${id}`, { method: 'DELETE' }), { params: Promise.resolve({ id }) });

    const stranger = await person();
    await signIn(stranger);
    expect((await withdraw(entered.entryId)).status).toBe(404);
    /* Someone else's run is not theirs to watch either. */
    const start = await runs.startBountyRun(userId, entered.entryId, { feeShown: 200 });
    if (!start.ok) throw new Error(start.reason);
    expect((await runRoute.GET(request(`/api/bounties/runs/${start.runId}`), { params: Promise.resolve({ id: start.runId }) })).status).toBe(404);

    await signIn(userId);
    const busy = await withdraw(entered.entryId);
    expect(busy.status).toBe(409);
    expect((await busy.json()).error).toBe('busy');
    for (let round = 0; round < 6; round += 1) await tick();
    const entry = await entryOf(entered.entryId);
    if (entry.status === 'entered') {
      expect((await withdraw(entered.entryId)).status).toBe(200);
      expect((await entryOf(entered.entryId)).status).toBe('withdrawn');
    } else {
      /* It passed: an entry past `entered` cannot be withdrawn. */
      const late = await withdraw(entered.entryId);
      expect(late.status).toBe(409);
      expect((await late.json()).error).toBe('not_entered');
    }
    expect((await withdraw(crypto.randomUUID())).status).toBe(404);
  });
});

describeWithDb('a rejected pass', () => {
  it('says why re0 rejected it, from its notice, and takes the page’s appeal once', async () => {
    const row = await liveBounty();
    const userId = await person();
    const ree = await reeOf(userId);
    const entered = await bounties.enterBounty(userId, row.slug, ree.id, ACCEPT);
    if (!entered.ok) throw new Error(entered.reason);
    const reviewedAt = new Date(Date.now() - 86_400_000);
    await db().update(schema.bountyEntry).set({ status: 'rejected', rejections: 1, reviewNote: 'Add sources, please.', reviewedAt }).where(eq(schema.bountyEntry.id, entered.entryId));
    const item = (await bounties.publicBounty(row.slug))!;
    /* No notice (yet): the page falls back to the admin's note. */
    expect((await bounties.viewerState(userId, item)).entry?.rejectReason).toBeNull();
    for (const reason of ['more_lapsed', 'not_public', 'review'] as const) {
      await db().insert(schema.notice).values({ userId, kind: 'bounty_rejected', refId: entered.entryId, params: { bounty: row.id, titleZh: 't', titleEn: 't', ree: 'r', reason }, createdAt: new Date() });
      expect((await bounties.viewerState(userId, item)).entry?.rejectReason).toBe(reason);
    }

    /* The appeal dialog's request: `{ entryId, note }`. */
    await signIn(userId);
    const appeal = (body: unknown) => appealsRoute.POST(request('/api/bounties/appeals', { method: 'POST', body }));
    expect((await (await appeal({ entryId: entered.entryId, note: '' })).json()).error).toBe('invalid_note');
    expect((await appeal({ entryId: entered.entryId, note: 'They are my own notes.' })).status).toBe(201);
    const again = await appeal({ entryId: entered.entryId, note: 'Again.' });
    expect(again.status).toBe(409);
    expect((await again.json()).error).toBe('already_appealed');
    const state = await bounties.viewerState(userId, item);
    expect(state.appeals.map((one) => [one.kind, one.status, one.note])).toEqual([['rejection', 'open', 'They are my own notes.']]);
    expect(state.appealsLeft).toBe(2);
    await signIn(await person());
    expect((await appeal({ entryId: entered.entryId, note: 'Not mine.' })).status).toBe(404);
    await db().delete(schema.notice).where(eq(schema.notice.userId, userId));
  });

  it('finds a bounty’s slug from its id, as notices link to it, but not a draft’s', async () => {
    const row = await liveBounty();
    expect(await bounties.bountySlugOf(row.id)).toBe(row.slug);
    expect(await bounties.bountySlugOf('not-an-id')).toBeNull();
    const draft = await liveBounty({ status: 'draft', publishedAt: null });
    expect(await bounties.bountySlugOf(draft.id)).toBeNull();
  });
});

describeWithDb('the terms on entering', () => {
  it('refuses an entry without the acceptance, and records when and which terms with it', async () => {
    const row = await liveBounty();
    const userId = await person();
    const ree = await reeOf(userId);
    await signIn(userId);
    for (const extra of [{}, { acceptTerms: false }, { acceptTerms: 'yes' }]) {
      const refused = await enterVia(row.slug, ree.id, extra);
      expect(refused.status).toBe(422);
      expect((await refused.json()).error).toBe('terms_required');
    }
    /* The service refuses on its own too, whoever calls it, before reading or writing anything. */
    for (const terms of [{ acceptTerms: false }, {} as { acceptTerms: boolean }, undefined as unknown as { acceptTerms: boolean }]) {
      expect(await bounties.enterBounty(userId, row.slug, ree.id, terms)).toEqual({ ok: false, reason: 'terms_required' });
    }
    expect(await bounties.enterBounty(userId, 'no-such-bounty', ree.id, { acceptTerms: false })).toEqual({ ok: false, reason: 'terms_required' });
    expect(await db().select().from(schema.bountyEntry).where(eq(schema.bountyEntry.bountyId, row.id))).toHaveLength(0);
    expect((await bountyOf(row.id)).lockedAt).toBeNull();

    const [settings] = await db().select({ at: schema.bountySettings.termsConfirmedAt, by: schema.bountySettings.termsConfirmedBy }).from(schema.bountySettings);
    const version = new Date('2026-11-30T08:00:00.000Z');
    await db().update(schema.bountySettings).set({ termsConfirmedAt: version }).where(eq(schema.bountySettings.id, 1));
    try {
      const before = Date.now();
      const response = await enterVia(row.slug, ree.id);
      expect(response.status).toBe(201);
      const entry = await entryOf((await response.json()).entryId);
      expect(entry.termsAcceptedAt!.getTime()).toBeGreaterThanOrEqual(before - 1_000);
      expect(entry.termsVersionAt?.toISOString()).toBe(version.toISOString());
    } finally {
      await db().update(schema.bountySettings).set({ termsConfirmedAt: settings?.at ?? null, termsConfirmedBy: settings?.by ?? null }).where(eq(schema.bountySettings.id, 1));
    }
  });
});

describeWithDb('re0’s own accounts (O7)', () => {
  it('refuses an account the console lists, though its email is no administrator’s', async () => {
    const row = await liveBounty();
    const listed = await person();
    const ree = await reeOf(listed);
    const admins = await db().select({ email: schema.administrator.email }).from(schema.administrator);
    const [account] = await db().select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, listed));
    expect(admins.some((one) => one.email.toLowerCase() === account!.email?.toLowerCase())).toBe(false);
    await listAccount(listed, true);
    try {
      expect(await bounties.enterBounty(listed, row.slug, ree.id, ACCEPT)).toEqual({ ok: false, reason: 'staff' });
      expect((await bounties.viewerState(listed, (await bounties.publicBounty(row.slug))!)).refusal).toBe('staff');
      await signIn(listed);
      const refused = await enterVia(row.slug, ree.id);
      expect(refused.status).toBe(409);
      expect((await refused.json()).error).toBe('staff');
    } finally {
      await listAccount(listed, false);
    }
    expect((await bounties.enterBounty(listed, row.slug, ree.id, ACCEPT)).ok).toBe(true);
  });

  it('refuses a run and the reward to an account made official, or listed, after it entered', async () => {
    const { consoleAdministrator } = await import('../fixtures/console-administrator');
    const { awardEntry } = await import('@/lib/services/bounty-awards');
    const { adminFailure } = await import('@/lib/http/admin-lists');
    const { AdminInputError } = await import('@/lib/services/admin');
    const admin = await consoleAdministrator();
    for (const how of ['official', 'listed'] as const) {
      const row = await liveBounty();
      const userId = await person();
      const ree = await reeOf(userId);
      const entered = await bounties.enterBounty(userId, row.slug, ree.id, ACCEPT);
      if (!entered.ok) throw new Error(entered.reason);
      if (how === 'official') await db().update(schema.user).set({ role: 'official' }).where(eq(schema.user.id, userId));
      else await listAccount(userId, true);
      try {
        expect(await runs.startBountyRun(userId, entered.entryId, { feeShown: 200 }), how).toEqual({ ok: false, reason: 'staff' });
        await signIn(userId);
        const start = await startRoute.POST(request(`/api/bounties/entries/${entered.entryId}/runs`, { method: 'POST', body: { fee: 200 } }), { params: Promise.resolve({ id: entered.entryId }) });
        expect(start.status, how).toBe(409);
        expect((await start.json()).error, how).toBe('staff');
        expect(await db().select().from(schema.bountyRun).where(eq(schema.bountyRun.entryId, entered.entryId)), how).toHaveLength(0);
        expect((await bountyOf(row.id)).slotsTaken, how).toBe(0);

        /* Passed and confirmed before the change: the reward is refused, and the entry stays confirmed. */
        await db().update(schema.bountyEntry).set({ status: 'approved', approvedAt: new Date() }).where(eq(schema.bountyEntry.id, entered.entryId));
        await expect(awardEntry(admin.id, entered.entryId), how).rejects.toMatchObject({ code: 'staff' });
        expect((await entryOf(entered.entryId)).status, how).toBe('approved');
        expect((await bountyOf(row.id)).awardedCredits, how).toBe(0);
      } finally {
        if (how === 'listed') await listAccount(userId, false);
      }
    }
    expect(adminFailure(new AdminInputError('staff')).status).toBe(409);
  });
});

describeWithDb('appealing an earlier failed run', () => {
  it('takes an appeal on any failed run still within its 14 days, not only the latest', async () => {
    const row = await liveBounty();
    const userId = await person();
    const ree = await reeOf(userId);
    const entered = await bounties.enterBounty(userId, row.slug, ree.id, ACCEPT);
    if (!entered.ok) throw new Error(entered.reason);
    const entry = { id: entered.entryId, bountyId: row.id, reeId: ree.id, userId };
    const stale = await failedRun(entry, 20);
    const older = await failedRun(entry, 5);
    const latest = await failedRun(entry, 1);
    const item = (await bounties.publicBounty(row.slug))!;
    expect((await bounties.viewerState(userId, item)).runs.map((run) => run.id)).toEqual([latest.id, older.id, stale.id]);

    await signIn(userId);
    const appeal = (body: unknown) => appealsRoute.POST(request('/api/bounties/appeals', { method: 'POST', body }));
    expect((await appeal({ runId: older.id, note: 'Question 3 was answered from my notes.' })).status).toBe(201);
    const late = await appeal({ runId: stale.id, note: 'Too late.' });
    expect(late.status).toBe(409);
    expect((await late.json()).error).toBe('too_late');
    expect((await appeal({ runId: latest.id, note: 'And this one.' })).status).toBe(201);
    const state = await bounties.viewerState(userId, item);
    expect(state.appeals.map((one) => one.runId).sort()).toEqual([older.id, latest.id].sort());
    expect(state.appealsLeft).toBe(1);
  });
});

describeWithDb('the enter dialog’s Rees', () => {
  it('puts the Rees that may enter first, pages the rest, and finds one by name or handle', async () => {
    const row = await liveBounty();
    const userId = await person();
    const ready = await reeOf(userId);
    await db().update(schema.ree).set({ updatedAt: new Date(Date.now() - 86_400_000) }).where(eq(schema.ree.id, ready.id));
    const extra = bounties.REE_PAGE + 5;
    const needle = uniqueName('needle');
    await db()
      .insert(schema.ree)
      .values(Array.from({ length: extra }, (_, at) => ({ ownerId: userId, name: at === extra - 1 ? 'Needle in a haystack' : `Empty ${at}`, slug: at === extra - 1 ? needle : uniqueName('empty') })));
    const item = (await bounties.publicBounty(row.slug))!;
    const first = await bounties.viewerState(userId, item);
    expect(first.rees).toHaveLength(bounties.REE_PAGE);
    expect(first.reesMore).toBe(true);
    expect(first.rees[0]).toMatchObject({ id: ready.id, refusal: null });
    expect(first.rees.slice(1).every((one) => one.refusal === 'ree_not_ready')).toBe(true);

    await signIn(userId);
    const page = async (query: string) => {
      const response = await reesRoute.GET(request(`/api/bounties/${row.slug}/rees?${query}`), { params: Promise.resolve({ slug: row.slug }) });
      expect(response.status).toBe(200);
      return (await response.json()) as { rees: { id: string; name: string }[]; more: boolean };
    };
    const rest = await page(`offset=${bounties.REE_PAGE}`);
    expect(rest.more).toBe(false);
    expect(rest.rees).toHaveLength(extra + 1 - bounties.REE_PAGE);
    const all = new Set([...first.rees, ...rest.rees].map((one) => one.id));
    expect(all.size).toBe(extra + 1);
    expect((await page('q=NEEDLE')).rees.map((one) => one.name)).toEqual(['Needle in a haystack']);
    expect((await page(`q=${encodeURIComponent(`@${needle}`)}`)).rees.map((one) => one.name)).toEqual(['Needle in a haystack']);
    expect((await page('q=%25')).rees).toEqual([]);

    /* Only one's own Rees, and only signed in. */
    await signIn(await person());
    expect((await page('q=needle')).rees).toEqual([]);
    await signIn(null);
    expect((await reesRoute.GET(request(`/api/bounties/${row.slug}/rees`), { params: Promise.resolve({ slug: row.slug }) })).status).toBe(401);
  });
});

describeWithDb('the home page’s bounty', () => {
  it('names a featured bounty only while its deadline is ahead', async () => {
    /* One bounty is featured at a time (`bounty_featured_key`). */
    const past = await liveBounty({ featuredAt: new Date(), deadlineAt: new Date(Date.now() - 60_000) });
    expect((await bounties.homeBounty()).featured?.id).not.toBe(past.id);
    await db().update(schema.bounty).set({ featuredAt: null }).where(eq(schema.bounty.id, past.id));
    const ahead = await liveBounty({ featuredAt: new Date() });
    expect((await bounties.homeBounty()).featured?.id).toBe(ahead.id);
    await db().update(schema.bounty).set({ featuredAt: null }).where(eq(schema.bounty.id, ahead.id));
  });
});
