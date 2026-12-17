/**
 * Videos are retired (docs/design/agent-first.md 1.2): what this release
 * settles of work the release before accepted, exactly once. An unfinished
 * export is refunded by its owner's cancel or by the cron, however those
 * overlap; a script hold left open is refunded by the cron; a finished export,
 * its charge and its file are never touched by either. The kept
 * `finishScript`, which nothing in this release calls, is tested on its own.
 * The holds, rows and completed exports are fixtures: the old deployment's
 * code does not run here, so nothing here shows how it behaves. Blob and the
 * voice are stubbed; the model is the local fake.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { pointModelsAt, TEST_DATABASE_URL, uniqueName } from './setup';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { startFakeOpenAi, type FakeOpenAi } from '../fixtures/fake-openai';

const blobs = vi.hoisted(() => new Map<string, number>());
const speak = vi.hoisted(() => vi.fn());
vi.mock('@/lib/infra/ai/speech', async (original) => ({
  ...await original<typeof import('@/lib/infra/ai/speech')>(),
  speakDemoLines: speak,
}));
vi.mock('@/lib/infra/blob', () => ({
  blobSize: async (path: string) => blobs.get(path) ?? null,
  deleteBlob: async (path: string) => void blobs.delete(path),
  writeNarration: async (pathname: string, wav: Buffer) => void blobs.set(pathname, wav.length),
}));

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const { balanceOf, placeHold, settleHold } = await import('@/lib/services/credits');
const knowledge = await import('@/lib/services/knowledge');
const rees = await import('@/lib/services/rees');
const video = await import('@/lib/services/video');
const billing = await import('@/lib/services/billing');
const cron = await import('@/app/api/cron/abandon-exports/route');
const { db, schema } = await import('@/lib/infra/db');
const { newReeDraft } = await import('@/lib/domain/ree');
const { forgetModelCache } = await import('@/lib/infra/ai/models');
const { messages } = await import('@/i18n');

/* The fixtures' amounts: 5 a script, four voiced lines at 0.00024 USD each (10 credits), holding up to 54 for the voice; 50 an export. */
const SCRIPT_CREDITS = 5;
const VOICE_CREDITS = 10;
const SCRIPT_HOLD = SCRIPT_CREDITS + 54;
const EXPORT_CREDITS = 50;
const VOICE = { configId: null, name: 'Voice', transport: 'gateway' as const, baseUrl: null, model: 'openai/tts-1', apiKey: 'test-voice-key', timeoutMs: 10_000, source: 'environment' as const };
const take = Buffer.alloc(2 * 24_000 * 2);
for (let sample = 0; sample < take.length; sample += 2) take.writeInt16LE(1_200, sample);

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

let fake: FakeOpenAi;

beforeAll(async () => {
  fake = await startFakeOpenAi();
  pointModelsAt(fake.baseUrl);
  forgetModelCache();
});
beforeEach(() => {
  speak.mockReset();
  speak.mockImplementation(async (_voice: unknown, lines: readonly string[]) => lines.map(() => ({ pcm: take, costUsd: '0.00024' })));
});
afterAll(async () => {
  await fake?.close();
});

const POLICY = 'Refund policy. Refunds are issued to the original payment method within 14 days of the request.';

async function owner() {
  const subject = uniqueName('v');
  const { userId } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: subject, avatarUrl: null }, 'zh', '/');
  return userId;
}

/** A Ree, with a ready source when `content` is given. */
async function reeOf(userId: string, content?: string) {
  await rees.saveDraft(userId, { ...newReeDraft(), name: uniqueName('Ree').slice(0, 40), description: 'Answers about refunds.', category: 'business', isPublic: true, step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(userId);
  if (content) {
    const id = await knowledge.addKnowledge(userId, ree, { kind: 'text', title: 'Refund policy notes', content });
    await knowledge.processKnowledge(id);
  }
  return (await rees.ownedRee(db(), userId, ree.id))!;
}

type Ree = Awaited<ReturnType<typeof reeOf>>;

/** A started script, as a fixture: its hold, and what `finishScript` takes. */
async function startScript(ree: Ree, at = new Date()) {
  const holdId = await db().transaction((tx) => placeHold(tx, { userId: ree.ownerId, kind: 'video', ledger: 'video_script', amount: SCRIPT_HOLD, refId: ree.id, reeId: ree.id, note: ree.name }, at));
  const current = (await videoRow(ree.id)) ?? { revision: 0, music: true, scenes: null };
  return { ree, holdId, current, template: 'product-demo' as const, voice: VOICE, speechRate: 15, scriptCredits: SCRIPT_CREDITS };
}

/** A started export, as a fixture: its row, and its hold unless it cost nothing. */
async function startExport(ree: Ree, { cost = EXPORT_CREDITS, at = new Date(), upload = true } = {}) {
  const id = randomUUID();
  const pathname = `videos/${ree.id}/${id}.mp4`;
  const holdId = await db().transaction(async (tx) => {
    await tx.insert(schema.videoExport).values({ id, reeId: ree.id, userId: ree.ownerId, contentVersion: id, template: 'product-demo', aspect: '16:9', costCredits: cost, createdAt: at });
    return cost > 0 ? placeHold(tx, { userId: ree.ownerId, kind: 'video', ledger: 'video_export', amount: cost, refId: id, reeId: ree.id, note: ree.name }, at) : null;
  });
  if (upload) blobs.set(pathname, 2_400_000);
  return { id, pathname, holdId };
}

type Started = Awaited<ReturnType<typeof startExport>>;

/** A completed export, as a fixture: the row marked done and its hold settled in one transaction. `midway` runs with the export row locked. */
async function completeExport(ree: Ree, started: Started, cost: number, midway?: () => Promise<void>) {
  await db().transaction(async (tx) => {
    const [row] = await tx.select().from(schema.videoExport).where(eq(schema.videoExport.id, started.id)).for('update');
    expect(row!.status).toBe('started');
    await midway?.();
    await tx.update(schema.videoExport).set({ status: 'done', blobUrl: started.pathname, bytes: 2_400_000, finishedAt: new Date() }).where(eq(schema.videoExport.id, started.id));
    if (started.holdId) await settleHold(tx, started.holdId, cost, { reeId: ree.id, note: ree.name, ledger: 'video_export' });
  });
}

async function videoRow(reeId: string) {
  const [row] = await db().select().from(schema.reeVideo).where(eq(schema.reeVideo.reeId, reeId));
  return row ?? null;
}

async function exportRow(id: string) {
  const [row] = await db().select().from(schema.videoExport).where(eq(schema.videoExport.id, id));
  return row!;
}

async function holdStatus(id: string | null) {
  const [row] = await db().select({ status: schema.creditHold.status }).from(schema.creditHold).where(eq(schema.creditHold.id, id!));
  return row!.status;
}

/** The user's video entries, oldest first (processing knowledge writes entries of its own). */
async function entries(userId: string) {
  const rows = await db()
    .select({ reason: schema.creditEntry.reason, delta: schema.creditEntry.delta })
    .from(schema.creditEntry)
    .where(eq(schema.creditEntry.userId, userId))
    .orderBy(schema.creditEntry.createdAt);
  return rows.filter((row) => row.reason.startsWith('video_'));
}

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
  return 'accepted';
}

describeWithDb('the kept finishScript, which nothing in this release calls', () => {
  it('settles the exact cost, and itself deletes no narration it replaces', async () => {
    const userId = await owner();
    const ree = await reeOf(userId, POLICY);
    const before = await balanceOf(db(), userId);
    const started = await startScript(ree);
    expect(await balanceOf(db(), userId)).toBe(before - SCRIPT_HOLD);
    const row = await video.finishScript(started);
    expect(row).toMatchObject({ generated: true, revision: 1, template: 'product-demo', generationCost: SCRIPT_CREDITS + VOICE_CREDITS });
    expect(await balanceOf(db(), userId)).toBe(before - SCRIPT_CREDITS - VOICE_CREDITS);
    expect(await entries(userId)).toEqual([
      { reason: 'video_script', delta: -SCRIPT_HOLD },
      { reason: 'video_script', delta: SCRIPT_HOLD - SCRIPT_CREDITS - VOICE_CREDITS },
    ]);
    const narration = `video-narration/${ree.id}/${row.scenes!.demo!.audioId}.wav`;
    expect(blobs.has(narration)).toBe(true);

    const again = await video.finishScript(await startScript(ree));
    expect(again.revision).toBe(2);
    expect(await balanceOf(db(), userId)).toBe(before - 2 * (SCRIPT_CREDITS + VOICE_CREDITS));
    expect(blobs.has(narration)).toBe(true);

    /* The cron finds nothing to give back, however late it looks. */
    await video.abandonExports(new Date(Date.now() + 60 * 60_000));
    expect(await balanceOf(db(), userId)).toBe(before - 2 * (SCRIPT_CREDITS + VOICE_CREDITS));
  });

  it('releases the whole hold once when it fails, and leaves the saved script', async () => {
    const userId = await owner();
    const ree = await reeOf(userId, POLICY);
    const saved = await video.finishScript(await startScript(ree));
    const before = await balanceOf(db(), userId);
    speak.mockRejectedValueOnce(new Error('voice unavailable'));
    const started = await startScript(ree);
    expect(await code(video.finishScript(started))).toBe('script_failed');
    expect(await holdStatus(started.holdId)).toBe('released');
    expect((await entries(userId)).slice(-2)).toEqual([{ reason: 'video_script', delta: -SCRIPT_HOLD }, { reason: 'video_refund', delta: SCRIPT_HOLD }]);
    await video.abandonExports(new Date(Date.now() + 60 * 60_000));
    expect(await balanceOf(db(), userId)).toBe(before);
    expect((await videoRow(ree.id))!).toMatchObject({ revision: saved.revision, scenes: saved.scenes });
  });

  it('releases the hold when a narration never fits', async () => {
    const userId = await owner();
    const ree = await reeOf(userId, `${POLICY} ENDLESS NARRATION`);
    const before = await balanceOf(db(), userId);
    expect(await code(video.finishScript(await startScript(ree)))).toBe('demo_script_unfit');
    expect(speak).not.toHaveBeenCalled();
    expect(await balanceOf(db(), userId)).toBe(before);
    expect(await videoRow(ree.id)).toBeNull();
  });

  it('neither charges nor refunds again when the cron released its hold first', async () => {
    const userId = await owner();
    const ree = await reeOf(userId, POLICY);
    const before = await balanceOf(db(), userId);
    const started = await startScript(ree, minutesAgo(31));
    const narrations = [...blobs.keys()].filter((path) => path.includes(ree.id));
    speak.mockImplementationOnce(async (_voice: unknown, lines: readonly string[]) => {
      await video.abandonExports();
      return lines.map(() => ({ pcm: take, costUsd: '0.00024' }));
    });
    expect(await code(video.finishScript(started))).toBe('script_failed');
    expect(await balanceOf(db(), userId)).toBe(before);
    expect(await entries(userId)).toEqual([{ reason: 'video_script', delta: -SCRIPT_HOLD }, { reason: 'video_refund', delta: SCRIPT_HOLD }]);
    expect(await videoRow(ree.id)).toBeNull();
    expect([...blobs.keys()].filter((path) => path.includes(ree.id))).toEqual(narrations);
  });
});

describeWithDb('script holds left open', () => {
  it('are refunded by the cron after 30 minutes, not before, and only once', async () => {
    const userId = await owner();
    const ree = await reeOf(userId);
    const before = await balanceOf(db(), userId);
    const started = await startScript(ree, minutesAgo(29));
    await video.abandonExports();
    expect(await holdStatus(started.holdId)).toBe('held');
    expect(await balanceOf(db(), userId)).toBe(before - SCRIPT_HOLD);

    const later = new Date(Date.now() + 2 * 60_000);
    await Promise.all([video.abandonExports(later), video.abandonExports(later)]);
    await video.abandonExports(later);
    expect(await holdStatus(started.holdId)).toBe('released');
    expect(await balanceOf(db(), userId)).toBe(before);
    expect(await entries(userId)).toEqual([{ reason: 'video_script', delta: -SCRIPT_HOLD }, { reason: 'video_refund', delta: SCRIPT_HOLD }]);
  });
});

describeWithDb('exports already started', () => {
  it('gives an expired one its exact hold back and removes its unfinished upload', async () => {
    const userId = await owner();
    const ree = await reeOf(userId);
    const before = await balanceOf(db(), userId);
    const started = await startExport(ree, { at: minutesAgo(31) });
    expect(await balanceOf(db(), userId)).toBe(before - EXPORT_CREDITS);
    expect((await video.abandonExports()).exports).toBeGreaterThanOrEqual(1);
    expect(await exportRow(started.id)).toMatchObject({ status: 'abandoned', costCredits: EXPORT_CREDITS });
    expect(await holdStatus(started.holdId)).toBe('released');
    expect(blobs.has(started.pathname)).toBe(false);
    for (let run = 0; run < 2; run += 1) await video.abandonExports();
    expect(await balanceOf(db(), userId)).toBe(before);
    expect(await entries(userId)).toEqual([{ reason: 'video_export', delta: -EXPORT_CREDITS }, { reason: 'video_refund', delta: EXPORT_CREDITS }]);
  });

  it('closes an expired first export, which held nothing, without touching the ledger', async () => {
    const userId = await owner();
    const ree = await reeOf(userId);
    const before = await balanceOf(db(), userId);
    const started = await startExport(ree, { cost: 0, at: minutesAgo(31), upload: false });
    await video.abandonExports();
    expect((await exportRow(started.id)).status).toBe('abandoned');
    expect(await balanceOf(db(), userId)).toBe(before);
    expect(await entries(userId)).toEqual([]);
  });

  it('leaves one under 30 minutes old alone', async () => {
    const ree = await reeOf(await owner());
    const started = await startExport(ree, { at: minutesAgo(29) });
    await video.abandonExports();
    expect((await exportRow(started.id)).status).toBe('started');
    expect(await holdStatus(started.holdId)).toBe('held');
    expect(blobs.has(started.pathname)).toBe(true);
    expect(await video.cancelExport(ree.ownerId, ree.id, started.id)).toBe(true);
  });

  it('lets only the owner cancel, refunds at once, and refuses a second cancel', async () => {
    const userId = await owner();
    const ree = await reeOf(userId);
    const before = await balanceOf(db(), userId);
    const paid = await startExport(ree);
    const free = await startExport(ree, { cost: 0 });
    expect(await code(video.cancelExport(await owner(), ree.id, paid.id))).toBe('not_found');
    expect(await code(video.cancelExport(userId, ree.id, 'not-a-uuid'))).toBe('not_found');
    expect((await exportRow(paid.id)).status).toBe('started');
    expect(await video.cancelExport(userId, ree.id, paid.id)).toBe(true);
    expect(await video.cancelExport(userId, ree.id, free.id)).toBe(true);
    expect(await video.cancelExport(userId, ree.id, paid.id)).toBe(false);
    await video.abandonExports(new Date(Date.now() + 60 * 60_000));
    expect(await balanceOf(db(), userId)).toBe(before);
    expect(await entries(userId)).toEqual([{ reason: 'video_export', delta: -EXPORT_CREDITS }, { reason: 'video_refund', delta: EXPORT_CREDITS }]);
    expect(blobs.has(paid.pathname)).toBe(false);
  });

  it('still releases one whose Ree was deleted meanwhile', async () => {
    const userId = await owner();
    const ree = await reeOf(userId);
    const before = await balanceOf(db(), userId);
    const started = await startExport(ree, { at: minutesAgo(31) });
    await db().update(schema.ree).set({ deletedAt: new Date() }).where(eq(schema.ree.id, ree.id));
    expect(await code(video.cancelExport(userId, ree.id, started.id))).toBe('not_found');
    await video.abandonExports();
    expect((await exportRow(started.id)).status).toBe('abandoned');
    expect(await balanceOf(db(), userId)).toBe(before);
  });

  it('never touches a finished export, its charge or its file', async () => {
    const userId = await owner();
    const ree = await reeOf(userId);
    const before = await balanceOf(db(), userId);
    const started = await startExport(ree, { at: minutesAgo(90) });
    await completeExport(ree, started, EXPORT_CREDITS);
    const done = await exportRow(started.id);
    await video.abandonExports();
    expect(await video.cancelExport(userId, ree.id, started.id)).toBe(false);
    expect(await exportRow(started.id)).toEqual(done);
    expect(await balanceOf(db(), userId)).toBe(before - EXPORT_CREDITS);
    expect(await entries(userId)).toEqual([{ reason: 'video_export', delta: -EXPORT_CREDITS }, { reason: 'video_export', delta: 0 }]);
    expect(blobs.has(started.pathname)).toBe(true);
  });

  it('skips one whose row another transaction is completing: charged once, its file kept', async () => {
    const userId = await owner();
    const ree = await reeOf(userId);
    const before = await balanceOf(db(), userId);
    const started = await startExport(ree, { at: minutesAgo(31) });
    await completeExport(ree, started, EXPORT_CREDITS, async () => void (await video.abandonExports()));
    await video.abandonExports();
    expect((await exportRow(started.id)).status).toBe('done');
    expect(await holdStatus(started.holdId)).toBe('settled');
    expect(await balanceOf(db(), userId)).toBe(before - EXPORT_CREDITS);
    expect((await entries(userId)).map((entry) => entry.reason)).toEqual(['video_export', 'video_export']);
    expect(blobs.has(started.pathname)).toBe(true);
  });

  it('refunds each export exactly once when cancels and cron runs overlap', async () => {
    const userId = await owner();
    const ree = await reeOf(userId);
    const before = await balanceOf(db(), userId);
    for (let round = 0; round < 5; round += 1) {
      const started = await startExport(ree, { at: minutesAgo(31) });
      await Promise.all([
        video.cancelExport(userId, ree.id, started.id),
        video.abandonExports(),
        video.cancelExport(userId, ree.id, started.id),
        video.abandonExports(),
      ]);
      expect((await exportRow(started.id)).status).toBe('abandoned');
      const refunds = await db().select().from(schema.creditEntry).where(and(eq(schema.creditEntry.refId, started.id), eq(schema.creditEntry.reason, 'video_refund')));
      expect(refunds.map((entry) => entry.delta)).toEqual([EXPORT_CREDITS]);
      expect(blobs.has(started.pathname)).toBe(false);
    }
    expect(await balanceOf(db(), userId)).toBe(before);
  });

  it('closes at most 200 exports a run, the rest on the next', async () => {
    const userId = await owner();
    const ree = await reeOf(userId);
    await video.abandonExports();
    await db().insert(schema.videoExport).values(Array.from({ length: 203 }, () => ({ reeId: ree.id, userId, contentVersion: randomUUID(), template: 'product-demo' as const, aspect: '16:9' as const, createdAt: minutesAgo(31) })));
    expect((await video.abandonExports()).exports).toBe(200);
    expect((await video.abandonExports()).exports).toBe(3);
    expect((await video.abandonExports()).exports).toBe(0);
  });

  it('runs from the cron route, with its secret only', async () => {
    const userId = await owner();
    const before = await balanceOf(db(), userId);
    const started = await startExport(await reeOf(userId), { at: minutesAgo(31) });
    const call = (secret: string) => cron.GET(new NextRequest('http://localhost:3000/api/cron/abandon-exports', { headers: { authorization: `Bearer ${secret}` } }));
    vi.stubEnv('CRON_SECRET', 'cron-test-secret');
    try {
      expect((await call('wrong')).status).toBe(401);
      expect((await exportRow(started.id)).status).toBe('started');
      expect((await call('cron-test-secret')).status).toBe(200);
    } finally {
      vi.unstubAllEnvs();
    }
    expect((await exportRow(started.id)).status).toBe('abandoned');
    expect(await balanceOf(db(), userId)).toBe(before);
  });
});

describeWithDb('past video charges and refunds', () => {
  it('stay in the activity list, its filter and its total, named in both languages', async () => {
    const userId = await owner();
    const ree = await reeOf(userId);
    const charged = await startExport(ree);
    await completeExport(ree, charged, EXPORT_CREDITS);
    const script = await startScript(ree);
    await db().transaction((tx) => settleHold(tx, script.holdId, 15, { reeId: ree.id, note: ree.name, ledger: 'video_script' }));
    const refunded = await startExport(ree);
    expect(await video.cancelExport(userId, ree.id, refunded.id)).toBe(true);

    const query = { q: '', page: 1, size: 50 };
    const spend = await billing.listEntries(userId, { ...query, activity: 'spend' });
    /* The export charged exactly what it held: its settlement moved nothing, so its hold's row is the charge. */
    const reasons = ['video_export', 'video_export', 'video_refund', 'video_script', 'video_script'];
    expect(spend.items.map((entry) => entry.reason).filter((reason) => reason.startsWith('video_')).sort()).toEqual(reasons);
    expect(spend.items.filter((entry) => entry.settled).map((entry) => [entry.reason, entry.delta, entry.settled])).toEqual([['video_export', -EXPORT_CREDITS, { reason: 'video_export', charged: EXPORT_CREDITS }]]);
    const all = await billing.listEntries(userId, { ...query, activity: 'all' });
    expect(all.items.map((entry) => entry.reason).filter((reason) => reason.startsWith('video_')).sort()).toEqual(reasons);
    expect(all.summary.spend).toBe(EXPORT_CREDITS + 15);
    for (const locale of ['zh', 'en'] as const) {
      const text = JSON.stringify(messages(locale).billing);
      for (const name of locale === 'zh' ? ['视频脚本', '视频导出', '视频 · 未完成退回'] : ['Video script', 'Video export', 'Video · not completed, refunded']) expect(text).toContain(name);
    }
  });
});
