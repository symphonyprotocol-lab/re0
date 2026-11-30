/**
 * Moderation uses the console list's scope (lib/services/console-posts.ts):
 * taking down and restoring a post, reviewing a quote, taking down and
 * restoring an AI answer or a Ree's answer, and an administrator's access to
 * a post's images work on the public posts the list can show, and answer
 * anything else as a record that does not exist, changing nothing. The rule
 * is checked under the post's lock. Authors and readers see images as
 * before.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { TEST_DATABASE_URL, uniqueName } from './setup';

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const session = vi.hoisted(() => ({ admin: '', user: '' }));
vi.mock('next/headers', async () => {
  const { ADMIN_SESSION_COOKIE, SESSION_COOKIE } = await import('@/lib/http/cookies');
  return {
    cookies: async () => ({
      get: (name: string) => {
        const value = name === ADMIN_SESSION_COOKIE ? session.admin : name === SESSION_COOKIE ? session.user : '';
        return value ? { value } : undefined;
      },
    }),
    headers: async () => new Headers(),
  };
});
vi.mock('@/lib/infra/blob', async (original) => ({
  ...(await original<typeof import('@/lib/infra/blob')>()),
  streamBlob: async (pathname: string) => ({ stream: new Response(pathname).body, contentType: 'image/png' }),
}));

const { createSession } = await import('@/lib/services/auth');
const { openAdminSession } = await import('@/lib/services/admin');
const posts = await import('@/lib/services/posts');
const { adminPublicQa } = await import('@/lib/services/public-qa');
const { deleteFollowup } = await import('@/lib/services/post-followups');
const rees = await import('@/lib/services/rees');
const { newReeDraft } = await import('@/lib/domain/ree');
const { db, schema } = await import('@/lib/infra/db');
const { consoleAdministrator } = await import('../fixtures/console-administrator');
const routes = {
  post: (await import('@/app/api/admin/posts/[id]/route')).POST,
  quote: (await import('@/app/api/admin/posts/[id]/quote-review/route')).POST,
  ai: (await import('@/app/api/admin/posts/ai-answers/[aiId]/route')).POST,
  qa: (await import('@/app/api/admin/rees/[id]/public-qa/[qaId]/route')).POST,
  media: (await import('@/app/media/[...path]/route')).GET,
};

type Post = typeof schema.post.$inferInsert;

async function account(prefix: string) {
  const subject = uniqueName(prefix);
  const { userId, sessionToken } = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: prefix, avatarUrl: null }, 'en', '/');
  return { userId, sessionToken };
}

async function makeRee() {
  const { userId } = await account('scope-owner');
  await rees.saveDraft(userId, { ...newReeDraft(), name: uniqueName('Scope desk'), category: 'business', step: 4, reached: 4 });
  const { ree } = await rees.createReeFromDraft(userId);
  await db().update(schema.ree).set({ isPublic: true, isPublished: true }).where(eq(schema.ree.id, ree.id));
  return ree.id;
}

interface Fixture {
  id: string;
  author: { userId: string; sessionToken: string };
  reeId: string;
  answerId: string;
  aiId: string;
  imageId: string;
  quotingId: string;
}

/** A settled post with one reported Ree answer, one reported AI answer, an image, its own reports, a quote flag, and a post quoting it. */
async function makePost(values: Partial<Post> = {}, hidden = false): Promise<Fixture> {
  const author = await account('scope-author');
  const reeId = await makeRee();
  const now = new Date();
  const base = { userId: author.userId, source: 'post' as const, lang: 'en' as const, status: 'published' as const, publishedAt: now, answerState: 'done' as const, answeredAt: now };
  const [made] = await db().insert(schema.post).values({ ...base, question: uniqueName('scope'), answerCount: hidden ? 0 : 1, reportCount: 1, quoteReviewAt: now, ...values }).returning({ id: schema.post.id });
  const id = made!.id;
  await db().insert(schema.postReport).values({ postId: id, reporterKey: 'net:post' });
  const [given] = await db().insert(schema.postAnswer).values({ postId: id, reeId, state: 'answered', text: 'Yes.', answeredAt: now, reportCount: 1, hiddenBy: hidden ? 'admin' : null }).returning({ id: schema.postAnswer.id });
  await db().insert(schema.postAnswerReport).values({ answerId: given!.id, reporterKey: 'net:answer' });
  const [ai] = await db()
    .insert(schema.postAiAnswer)
    .values({ postId: id, userId: author.userId, state: 'answered', text: 'Maybe.', answeredAt: now, reportCount: 1, review: hidden ? 'rejected' : 'passed', hiddenBy: hidden ? 'admin' : null })
    .returning({ id: schema.postAiAnswer.id });
  await db().insert(schema.postAiAnswerReport).values({ aiAnswerId: ai!.id, reporterKey: 'net:ai' });
  const [image] = await db()
    .insert(schema.postImage)
    .values({ postId: id, position: 0, pathname: `post-images/${author.userId}/${crypto.randomUUID()}.png`, contentType: 'image/png', bytes: 10 })
    .returning({ id: schema.postImage.id });
  const [quoting] = await db().insert(schema.post).values({ ...base, question: uniqueName('quoting'), quoteKind: 'post', quotePostId: id, quoteAnswerId: given!.id }).returning({ id: schema.post.id });
  return { id, author, reeId, answerId: given!.id, aiId: ai!.id, imageId: image!.id, quotingId: quoting!.id };
}

/** Everything a moderation action could touch, for "nothing changed". */
async function snapshot(made: Fixture) {
  return {
    posts: await db().select().from(schema.post).where(inArray(schema.post.id, [made.id, made.quotingId])).orderBy(schema.post.id),
    answers: await db().select().from(schema.postAnswer).where(eq(schema.postAnswer.postId, made.id)),
    followups: await db().select().from(schema.postFollowup).where(eq(schema.postFollowup.postId, made.id)),
    ai: await db().select().from(schema.postAiAnswer).where(eq(schema.postAiAnswer.postId, made.id)),
    reports: [
      await db().select().from(schema.postReport).where(eq(schema.postReport.postId, made.id)),
      await db().select().from(schema.postAnswerReport).where(eq(schema.postAnswerReport.answerId, made.answerId)),
      await db().select().from(schema.postAiAnswerReport).where(eq(schema.postAiAnswerReport.aiAnswerId, made.aiId)),
    ],
    notices: await db().select().from(schema.notice).where(eq(schema.notice.userId, made.author.userId)),
    audits: await db().select().from(schema.adminAudit).where(inArray(schema.adminAudit.target, [made.id, made.aiId, made.answerId, made.reeId])),
  };
}

function call(body: unknown): NextRequest {
  return new NextRequest('http://localhost:3000/api/admin', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' }, body: JSON.stringify(body) });
}
const ctx = <T,>(params: T) => ({ params: Promise.resolve(params) });

type Ids = Pick<Fixture, 'id' | 'reeId' | 'answerId' | 'aiId'>;
const hide = {
  'post.hide': (ids: Ids) => routes.post(call({ show: false }), ctx({ id: ids.id })),
  'post.ai.hide': (ids: Ids) => routes.ai(call({ show: false }), ctx({ aiId: ids.aiId })),
  'ree.qa.hide': (ids: Ids) => routes.qa(call({ show: false }), ctx({ id: ids.reeId, qaId: ids.answerId })),
};
const restore = {
  'post.restore': (ids: Ids) => routes.post(call({ show: true }), ctx({ id: ids.id })),
  'post.ai.restore': (ids: Ids) => routes.ai(call({ show: true }), ctx({ aiId: ids.aiId })),
  'ree.qa.restore': (ids: Ids) => routes.qa(call({ show: true }), ctx({ id: ids.reeId, qaId: ids.answerId })),
};
const review = {
  'post.quote.keep': (ids: Ids) => routes.quote(call({ action: 'keep' }), ctx({ id: ids.id })),
  'post.quote.hide_answers': (ids: Ids) => routes.quote(call({ action: 'hide_answers' }), ctx({ id: ids.id })),
};
const actions = { ...hide, ...restore, ...review };

async function reply(response: Response | Promise<Response>) {
  const settled = await response;
  return { status: settled.status, body: (await settled.json()) as unknown };
}

const media = (imageId: string, query = '') => routes.media(new NextRequest(`http://localhost:3000/media/post-images/${imageId}${query}`), ctx({ path: ['post-images', imageId] }));
async function mediaAs(who: { admin?: boolean; user?: string }, imageId: string, query = '') {
  const kept = { ...session };
  session.admin = who.admin ? kept.admin : '';
  session.user = who.user ?? '';
  try {
    const response = await media(imageId, query);
    return { status: response.status, cache: response.headers.get('cache-control') };
  } finally {
    Object.assign(session, kept);
  }
}

async function until(check: () => Promise<boolean>, what: string): Promise<void> {
  for (let tries = 0; tries < 400; tries += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Runs `change` in a transaction of its own, starts `action` while it is open, and commits once the action waits for it. */
async function during<T>(change: (tx: Parameters<Parameters<ReturnType<typeof db>['transaction']>[0]>[0]) => Promise<unknown>, action: () => Promise<T>): Promise<T> {
  let running!: Promise<T>;
  await db().transaction(async (tx) => {
    const result = await tx.execute(sql`select pg_backend_pid()::int as pid`);
    const pid = Number((result.rows[0] as { pid: number }).pid);
    await change(tx);
    running = action();
    running.catch(() => undefined);
    await until(async () => {
      const waiting = await db().execute(sql`select count(*)::int as n from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`);
      return Number((waiting.rows[0] as { n: number }).n) > 0;
    }, 'the action to wait');
  });
  return running;
}

const trashed = { deletedAt: new Date() };
const outside: [string, Partial<Post>][] = [
  ['private', { visibility: 'private' }],
  ['private, taken down', { visibility: 'private', status: 'hidden', hiddenBy: 'admin' }],
  ['published, in the trash', trashed],
  ['taken down, in the trash', { status: 'hidden', hiddenBy: 'admin', ...trashed }],
  ['waiting for review', { status: 'pending', publishedAt: null }],
  ['refused by review', { status: 'rejected', publishedAt: null }],
];

describeWithDb('moderation uses the console list\'s scope', () => {
  beforeEach(async () => {
    const administrator = await consoleAdministrator();
    session.admin = (await openAdminSession(administrator.id)).token;
    session.user = '';
  });

  it('takes down and restores what the list shows, each in the log', async () => {
    const shown = await makePost();
    for (const [action, run] of [...Object.entries(hide), ['post.quote.keep', review['post.quote.keep']] as const]) {
      expect(await reply(run(shown)), action).toEqual({ status: 200, body: expect.objectContaining({ ok: true }) });
    }
    let after = await snapshot(shown);
    expect(after.posts.find((row) => row.id === shown.id)).toMatchObject({ status: 'hidden', hiddenBy: 'admin', quoteReviewAt: null, answerCount: 0 });
    expect(after.posts.find((row) => row.id === shown.quotingId)!.quoteReviewAt).not.toBeNull();
    expect(after.answers[0]!.hiddenBy).toBe('admin');
    expect(after.ai[0]).toMatchObject({ review: 'rejected', hiddenBy: 'admin' });

    /* Taken down, it is still listed: it and its answers are restored, reports cleared. */
    expect((await posts.adminPosts({ view: 'hidden', limit: 1_000 })).map((row) => row.id)).toContain(shown.id);
    expect((await adminPublicQa(shown.reeId)).map((row) => row.id)).toContain(shown.answerId);
    for (const [action, run] of [restore['post.ai.restore'], restore['ree.qa.restore'], restore['post.restore']].map((entry, index) => [index, entry] as const)) {
      expect((await reply(run(shown))).status, String(action)).toBe(200);
    }
    after = await snapshot(shown);
    expect(after.posts.find((row) => row.id === shown.id)).toMatchObject({ status: 'published', hiddenBy: null, reportCount: 0, answerCount: 1 });
    expect(after.answers[0]).toMatchObject({ hiddenBy: null, reportCount: 0 });
    expect(after.ai[0]).toMatchObject({ review: 'passed', hiddenBy: null, reportCount: 0 });
    expect(after.reports).toEqual([[], [], []]);
    expect(after.audits.map((row) => row.action).sort()).toEqual([...Object.keys(hide), ...Object.keys(restore), 'post.quote.keep'].sort());
  });

  it('reviews a quote on a listed post, taken down or not', async () => {
    for (const values of [{}, { status: 'hidden', hiddenBy: 'reports' }] as Partial<Post>[]) {
      const made = await makePost(values);
      expect((await reply(review['post.quote.hide_answers'](made))).status).toBe(200);
      const after = await snapshot(made);
      expect(after.answers[0]!.hiddenBy).toBe('admin');
      expect(after.posts.find((row) => row.id === made.id)!.quoteReviewAt).toBeNull();
      expect(after.audits.map((row) => row.action)).toEqual(['post.quote.hide_answers']);
    }
  });

  it.each(outside)('answers for a post outside it (%s) as for one that does not exist, and changes nothing', async (_name, values) => {
    const missing = { id: crypto.randomUUID(), reeId: crypto.randomUUID(), answerId: crypto.randomUUID(), aiId: crypto.randomUUID() };
    /* Once with its answers shown and once with them taken down, so every action meets the state it needs. */
    for (const hidden of [false, true]) {
      const made = await makePost(values, hidden);
      expect((await posts.adminPosts({ view: 'all', limit: 10_000 })).map((row) => row.id)).not.toContain(made.id);
      const before = await snapshot(made);
      for (const [action, run] of Object.entries(actions)) {
        expect(await reply(run(made)), action).toEqual(await reply(run(missing)));
      }
      expect(await snapshot(made)).toEqual(before);
      expect(before.audits).toEqual([]);

      const refused = await mediaAs({ admin: true }, made.imageId);
      expect(refused).toEqual(await mediaAs({ admin: true }, crypto.randomUUID()));
      expect(refused.status).toBe(404);
      expect((await mediaAs({ admin: true }, made.imageId, '?size=thumb')).status).toBe(404);
    }
  });

  it('counts for the banner only the quotes the list shows, and a trashed one waits again once restored', async () => {
    const before = await posts.quoteReviewCount();
    const made = await makePost();
    expect(await posts.quoteReviewCount()).toBe(before + 1);
    expect(await posts.setPostTrashed(made.author.userId, made.id, true)).toBe(true);
    expect(await posts.quoteReviewCount()).toBe(before);
    expect((await reply(review['post.quote.keep'](made))).status).toBe(409);
    expect(await posts.setPostTrashed(made.author.userId, made.id, false)).toBe(true);
    expect(await posts.quoteReviewCount()).toBe(before + 1);
    expect((await reply(review['post.quote.keep'](made))).status).toBe(200);
  });

  it('restores a taken-down post again once its author takes it out of the trash', async () => {
    const made = await makePost({ status: 'hidden', hiddenBy: 'reports' });
    await posts.setPostTrashed(made.author.userId, made.id, true);
    expect((await reply(restore['post.restore'](made))).status).toBe(409);
    await posts.setPostTrashed(made.author.userId, made.id, false);
    expect((await reply(restore['post.restore'](made))).status).toBe(200);
  });

  it('keeps a follow-up\'s own rule: its Ree answer follows the follow-up, its AI answer is listed with the post', async () => {
    const made = await makePost();
    const now = new Date();
    const [followup] = await db()
      .insert(schema.postFollowup)
      .values({ postId: made.id, userId: made.author.userId, question: 'And then?', lang: 'en', status: 'published', publishedAt: now, answerState: 'done', answeredAt: now })
      .returning({ id: schema.postFollowup.id });
    const [given] = await db().insert(schema.postAnswer).values({ postId: made.id, followupId: followup!.id, reeId: made.reeId, state: 'answered', text: 'Then.', answeredAt: now }).returning({ id: schema.postAnswer.id });
    const [ai] = await db().insert(schema.postAiAnswer).values({ postId: made.id, followupId: followup!.id, userId: made.author.userId, state: 'answered', text: 'Later.', answeredAt: now, review: 'passed' }).returning({ id: schema.postAiAnswer.id });
    const ids = { ...made, answerId: given!.id, aiId: ai!.id };
    expect((await reply(hide['ree.qa.hide'](ids))).status).toBe(200);
    expect((await reply(restore['ree.qa.restore'](ids))).status).toBe(200);

    /* Its asker deletes the follow-up while the answer is being taken down. */
    const raced = await during(
      (tx) => tx.update(schema.postFollowup).set({ deletedAt: now }).where(eq(schema.postFollowup.id, followup!.id)),
      () => reply(hide['ree.qa.hide'](ids)),
    );
    expect(raced.status).toBe(409);
    expect((await db().select().from(schema.postAnswer).where(eq(schema.postAnswer.id, given!.id)))[0]!.hiddenBy).toBeNull();
    expect((await adminPublicQa(made.reeId)).map((row) => row.id)).not.toContain(given!.id);
    expect(await deleteFollowup(made.author.userId, followup!.id)).toBe(false);

    /* The list shows every AI answer of a post it lists, so this one can still be acted on. */
    expect((await posts.adminPosts({ view: 'all', limit: 10_000 })).find((row) => row.id === made.id)!.ai.map((entry) => entry.id)).toContain(ai!.id);
    expect((await reply(hide['post.ai.hide'](ids))).status).toBe(200);
  });

  it.each(Object.entries(actions))('%s waits for a post being moved to the trash, then refuses and changes nothing', async (action, run) => {
    const restoring = action in restore;
    const made = await makePost(action === 'post.restore' ? { status: 'hidden', hiddenBy: 'admin' } : {}, restoring);
    const before = await snapshot(made);
    const at = new Date();
    const raced = await during(
      (tx) => tx.update(schema.post).set({ deletedAt: at }).where(eq(schema.post.id, made.id)),
      () => reply(run(made)),
    );
    expect(raced).toEqual({ status: 409, body: expect.objectContaining({ error: expect.anything() }) });
    const after = await snapshot(made);
    expect(after).toEqual({ ...before, posts: before.posts.map((row) => (row.id === made.id ? { ...row, deletedAt: at } : row)) });

    /* Out of the trash, the same action works: only the trash stood in its way. */
    expect(await posts.setPostTrashed(made.author.userId, made.id, false)).toBe(true);
    expect((await reply(run(made))).status).toBe(200);
  });

  it.each(Object.entries(actions))('%s waits for a post being deleted for good, then answers as for a missing one', async (action, run) => {
    const made = await makePost(action === 'post.restore' ? { status: 'hidden', hiddenBy: 'admin' } : {}, action in restore);
    const raced = await during(
      (tx) => tx.delete(schema.post).where(eq(schema.post.id, made.id)),
      () => reply(run(made)),
    );
    expect(raced.status).toBe(409);
    const after = await snapshot(made);
    expect(after.audits).toEqual([]);
    expect(after.posts.find((row) => row.id === made.quotingId)!.quoteReviewAt).toBeNull();
  });

  it.each(Object.entries(actions))('%s holds the post until it is done, so moving it to the trash waits', async (action, run) => {
    const made = await makePost(action === 'post.restore' ? { status: 'hidden', hiddenBy: 'admin' } : {}, action in restore);
    let trashing!: Promise<boolean>;
    /* A stand-in holds the audit table, so the action stops at its last write with its locks held. */
    const acted = await (async () => {
      let running!: Promise<{ status: number; body: unknown }>;
      await db().transaction(async (tx) => {
        const result = await tx.execute(sql`select pg_backend_pid()::int as pid`);
        const pid = Number((result.rows[0] as { pid: number }).pid);
        await tx.execute(sql`lock table ${schema.adminAudit} in share mode`);
        running = reply(run(made));
        running.catch(() => undefined);
        const blocked = async (by: number) => ((await db().execute(sql`select pid::int as pid from pg_stat_activity where ${by}::int = any(pg_blocking_pids(pid))`)).rows as { pid: number }[]).map((row) => Number(row.pid));
        let acting = 0;
        await until(async () => Boolean((acting = (await blocked(pid))[0] ?? 0)), 'the action to reach the log');
        trashing = posts.setPostTrashed(made.author.userId, made.id, true);
        trashing.catch(() => undefined);
        await until(async () => (await blocked(acting)).length > 0, 'the move to the trash to wait');
      });
      return running;
    })();
    expect(acted.status).toBe(200);
    expect(await trashing).toBe(true);
    const after = await snapshot(made);
    expect(after.audits.map((row) => row.action)).toEqual([action]);
    expect(after.posts.find((row) => row.id === made.id)!.deletedAt).not.toBeNull();
  });
});

describeWithDb('post images by the same scope', () => {
  beforeEach(async () => {
    const administrator = await consoleAdministrator();
    session.admin = (await openAdminSession(administrator.id)).token;
    session.user = '';
  });

  it('shows an administrator the images of listed posts, taken down ones too, and keeps no copy', async () => {
    for (const values of [{}, { status: 'hidden', hiddenBy: 'admin' }, { status: 'hidden', hiddenBy: 'reports' }] as Partial<Post>[]) {
      const made = await makePost(values);
      expect(await mediaAs({ admin: true }, made.imageId)).toEqual({ status: 200, cache: 'private, no-store' });
      expect(await mediaAs({ admin: true }, made.imageId, '?size=thumb')).toEqual({ status: 200, cache: 'private, no-store' });
      /* The next request after it leaves the list is refused. */
      await posts.setPostTrashed(made.author.userId, made.id, true);
      expect((await mediaAs({ admin: true }, made.imageId)).status).toBe(404);
      await posts.setPostTrashed(made.author.userId, made.id, false);
      expect((await mediaAs({ admin: true }, made.imageId)).status).toBe(200);
    }
  });

  it('leaves what authors and readers see, and how long their browsers keep it, as it was', async () => {
    const reader = await account('scope-reader');
    const kept = { status: 200, cache: 'private, max-age=300' };
    const cases: [Partial<Post>, boolean][] = [[{}, true], [{ status: 'hidden', hiddenBy: 'admin' }, false], ...outside.map(([, values]): [Partial<Post>, boolean] => [values, false])];
    for (const [values, open] of cases) {
      const made = await makePost(values);
      expect(await mediaAs({ user: made.author.sessionToken }, made.imageId)).toEqual(kept);
      for (const who of [{ user: reader.sessionToken }, {}]) {
        const seen = await mediaAs(who, made.imageId);
        if (open) expect(seen).toEqual(kept);
        else expect(seen.status).toBe(404);
      }
      /* An author who is also signed in to the console still sees their own. */
      expect((await mediaAs({ admin: true, user: made.author.sessionToken }, made.imageId)).status).toBe(200);
    }
  });
});
