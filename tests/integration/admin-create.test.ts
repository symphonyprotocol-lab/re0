/**
 * The console's 新建用户 and 新建 Ree for a user, behind ADMIN_CREATE_ACCOUNTS:
 * driven through the real routes and pages with a real console session (only
 * Next's request context is stubbed, and GitHub's directory, as nothing may
 * leave the machine here). Off, the buttons are not on the pages and the
 * routes answer 404; on, an account gets exactly the welcome reward a
 * sign-up gets, a Ree costs the user nothing as on the site, a non-console
 * caller is refused, and every create writes one audit row.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { and, eq, sql } from 'drizzle-orm';
import { isValidElement, type ReactNode } from 'react';
import { TEST_DATABASE_URL, uniqueName } from './setup';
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
const { openAdminSession } = await import('@/lib/services/admin');
const { createSession, isAccountClash, registerAccount } = await import('@/lib/services/auth');
const { balanceOf } = await import('@/lib/services/credits');
const { welcomeCredits } = await import('@/lib/services/signup-reward');
const { githubDirectory } = await import('@/lib/services/admin-create');
const { GithubTokenRejected } = await import('@/lib/infra/identity/github');
const { CreateReeButton, CreateUserButton } = await import('@/components/admin/admin-create');
const usersRoute = await import('@/app/api/admin/users/route');
const githubRoute = await import('@/app/api/admin/users/github/route');
const userReesRoute = await import('@/app/api/admin/users/[id]/rees/route');
const emailRoute = await import('@/app/api/admin/users/email/route');
const usersPage = await import('@/app/admin/(console)/users/page');
const userPage = await import('@/app/admin/(console)/users/[id]/page');

const BASE = 'http://localhost:3000';
const request = (path: string, method = 'GET', payload?: unknown, origin = BASE) =>
  new NextRequest(`${BASE}${path}`, { method, headers: { origin, 'content-type': 'application/json' }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

/* A made-up GitHub: logins to profiles, as GitHub's /users/{login} would answer. */
const GITHUB = new Map<string, { id: string; login: string; name: string | null; avatarUrl: string | null; type: string }>();
function githubUser(type = 'User') {
  const login = uniqueName('gh').replace(/[^A-Za-z0-9-]/g, '').slice(0, 39);
  const profile = { id: String(Math.floor(Math.random() * 9e12) + 1e12), login, name: `GitHub ${login}`, avatarUrl: 'https://avatars.githubusercontent.com/u/1', type };
  GITHUB.set(login.toLowerCase(), profile);
  return profile;
}

async function signInConsole() {
  const admin = await consoleAdministrator();
  session.admin = (await openAdminSession(admin.id)).token;
  return admin;
}

async function signedUpUser(): Promise<{ id: string; token: string }> {
  const subject = uniqueName('signup');
  const result = await createSession({ provider: 'github', subject, handle: subject, email: `${subject}@example.test`, displayName: 'Signed up', avatarUrl: null }, 'zh', '/');
  return { id: result.userId, token: result.sessionToken };
}

const ledgerOf = (userId: string) => db().select().from(schema.creditEntry).where(eq(schema.creditEntry.userId, userId));
const grantsOf = (userId: string) => db().select().from(schema.creditGrant).where(eq(schema.creditGrant.userId, userId));
const auditsOf = (action: string, target: string) => db().select().from(schema.adminAudit).where(and(eq(schema.adminAudit.action, action), eq(schema.adminAudit.target, target)));
const usersWithEmail = async (email: string) => (await db().select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email))).length;
const bySubject = async (subject: string) => (await db().select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.providerSubject, subject))).length;
const reesOf = (userId: string) => db().select().from(schema.ree).where(eq(schema.ree.ownerId, userId));

/** Whether a page's element tree holds `component` (client components are not rendered here: they are only elements). */
function contains(node: ReactNode, component: unknown): boolean {
  if (Array.isArray(node)) return node.some((child) => contains(child, component));
  if (!isValidElement(node)) return false;
  if (node.type === component) return true;
  return Object.values(node.props as Record<string, unknown>).some((value) => (Array.isArray(value) || isValidElement(value) ? contains(value as ReactNode, component) : false));
}


/** Until a statement waits for a lock (another transaction's uncommitted account row). */
async function blocked() {
  await vi.waitFor(
    async () => {
      const { rows } = await db().execute<{ n: number }>(sql`select count(distinct pid)::int as n from pg_locks where not granted`);
      expect(Number(rows[0]!.n)).toBeGreaterThan(0);
    },
    { timeout: 8_000, interval: 25 },
  );
}

/**
 * Makes an account for `subject` in a transaction of its own and holds it
 * uncommitted: anyone who looks it up now misses it, and whoever then inserts
 * the same account waits on it. `commit` lets it land.
 */
async function holdAccount(subject: string) {
  let commit!: () => void;
  const gate = new Promise<void>((resolve) => (commit = resolve));
  let inserted!: () => void;
  const ready = new Promise<void>((resolve) => (inserted = resolve));
  const done = db().transaction(async (tx) => {
    const account = await registerAccount(tx, { provider: 'github', subject, handle: 'held', email: 'held@example.test', displayName: 'Held', avatarUrl: null }, 'zh', new Date(), { signedIn: false });
    inserted();
    await gate;
    return account;
  });
  await ready;
  return { commit, done };
}

const newRee = (changes: Record<string, unknown> = {}) => ({ name: uniqueName('Console Ree').slice(0, 40), description: 'Made in the console.', category: 'technology', systemPrompt: '', queryFee: 25, isPublic: false, ...changes });

beforeAll(() => {
  vi.spyOn(githubDirectory, 'lookup').mockImplementation(async (login) => GITHUB.get(login.toLowerCase()) ?? null);
});
afterEach(() => {
  vi.unstubAllEnvs();
  session.admin = null;
  session.user = null;
});
afterAll(() => {
  vi.restoreAllMocks();
});

describeWithDb('ADMIN_CREATE_ACCOUNTS off', () => {
  it('leaves both buttons off the pages', async () => {
    vi.stubEnv('ADMIN_CREATE_ACCOUNTS', '');
    await signInConsole();
    const owner = await signedUpUser();
    const list = await usersPage.default({ searchParams: Promise.resolve({}) });
    expect(contains(list, CreateUserButton)).toBe(false);
    const rees = await userPage.default({ params: Promise.resolve({ id: owner.id }), searchParams: Promise.resolve({ tab: 'rees' }) });
    expect(contains(rees, CreateReeButton)).toBe(false);
  });

  it.each(['', '0', 'false', 'yes', 'on'])('refuses every route with 404 when it is %j, creating nothing', async (value) => {
    vi.stubEnv('ADMIN_CREATE_ACCOUNTS', value);
    await signInConsole();
    const owner = await signedUpUser();
    const github = githubUser();
    const email = `${uniqueName('off')}@example.test`.toLowerCase();
    const responses = await Promise.all([
      usersRoute.POST(request('/api/admin/users', 'POST', { kind: 'console', name: 'Nobody', email, lang: 'zh' })),
      usersRoute.POST(request('/api/admin/users', 'POST', { kind: 'github', login: github.login, githubId: github.id, name: '', email, lang: 'en' })),
      githubRoute.GET(request(`/api/admin/users/github?login=${github.login}`)),
      userReesRoute.POST(request(`/api/admin/users/${owner.id}/rees`, 'POST', newRee()), params(owner.id)),
    ]);
    expect(responses.map((response) => response.status)).toEqual([404, 404, 404, 404]);
    /* Without a console session it is 401 either way: the switch's state says nothing to a stranger. */
    session.admin = null;
    const anonymous = await Promise.all([
      usersRoute.POST(request('/api/admin/users', 'POST', { kind: 'console', name: 'Nobody', email, lang: 'zh' })),
      githubRoute.GET(request(`/api/admin/users/github?login=${github.login}`)),
      emailRoute.GET(request(`/api/admin/users/email?email=${email}`)),
      userReesRoute.POST(request(`/api/admin/users/${owner.id}/rees`, 'POST', newRee()), params(owner.id)),
    ]);
    expect(anonymous.map((response) => response.status)).toEqual([401, 401, 401, 401]);
    expect(await usersWithEmail(email)).toBe(0);
    expect(await bySubject(github.id)).toBe(0);
    expect(await reesOf(owner.id)).toHaveLength(0);
  });

  it('keeps the users list itself working', async () => {
    vi.stubEnv('ADMIN_CREATE_ACCOUNTS', '');
    await signInConsole();
    const response = await usersRoute.GET(request('/api/admin/users'));
    expect(response.status).toBe(200);
  });
});

describeWithDb('ADMIN_CREATE_ACCOUNTS on', () => {
  it.each(['1', 'true', ' TRUE '])('shows both buttons when it is %j', async (value) => {
    vi.stubEnv('ADMIN_CREATE_ACCOUNTS', value);
    await signInConsole();
    const owner = await signedUpUser();
    expect(contains(await usersPage.default({ searchParams: Promise.resolve({}) }), CreateUserButton)).toBe(true);
    expect(contains(await userPage.default({ params: Promise.resolve({ id: owner.id }), searchParams: Promise.resolve({ tab: 'rees' }) }), CreateReeButton)).toBe(true);
  });

  it('refuses a caller without a console session (a signed-in user included) and another origin, creating nothing', async () => {
    vi.stubEnv('ADMIN_CREATE_ACCOUNTS', '1');
    const owner = await signedUpUser();
    const github = githubUser();
    const email = `${uniqueName('refused')}@example.test`.toLowerCase();
    const calls = (origin?: string) => [
      usersRoute.POST(request('/api/admin/users', 'POST', { kind: 'console', name: 'Nobody', email, lang: 'zh' }, origin)),
      githubRoute.GET(request(`/api/admin/users/github?login=${github.login}`, 'GET', undefined, origin)),
      userReesRoute.POST(request(`/api/admin/users/${owner.id}/rees`, 'POST', newRee(), origin), params(owner.id)),
    ];
    /* A product session is not a console session. */
    session.user = owner.token;
    expect((await Promise.all(calls())).map((response) => response.status)).toEqual([401, 401, 401]);
    session.user = null;
    expect((await Promise.all(calls())).map((response) => response.status)).toEqual([401, 401, 401]);
    await signInConsole();
    const crossSite = await Promise.all(calls('https://evil.example'));
    expect([crossSite[0]!.status, crossSite[2]!.status]).toEqual([403, 403]);
    /* A write with no Origin header (and no Referer) is refused too. */
    const bare = (path: string, payload: unknown) => new NextRequest(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const noOrigin = await Promise.all([
      usersRoute.POST(bare('/api/admin/users', { kind: 'console', name: 'Nobody', email, lang: 'zh' })),
      userReesRoute.POST(bare(`/api/admin/users/${owner.id}/rees`, newRee()), params(owner.id)),
    ]);
    expect(noOrigin.map((response) => response.status)).toEqual([403, 403]);
    expect(await usersWithEmail(email)).toBe(0);
    expect(await reesOf(owner.id)).toHaveLength(0);
  });

  it('creates a GitHub user bound to the confirmed id, with the sign-up reward once, and that GitHub account signs in to it', async () => {
    vi.stubEnv('ADMIN_CREATE_ACCOUNTS', '1');
    const admin = await signInConsole();
    const github = githubUser();
    const { credits } = await welcomeCredits();
    /* The reward a sign-up gets now (100,000 unless the console changed it): never zero here, or "granted once" would prove nothing. */
    expect(credits).toBeGreaterThan(0);

    const found = await githubRoute.GET(request(`/api/admin/users/github?login=${github.login}`));
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({ id: github.id, login: github.login, existingUserId: null });

    const response = await usersRoute.POST(request('/api/admin/users', 'POST', { kind: 'github', login: github.login, githubId: github.id, name: '', email: 'Person@Example.test', lang: 'en' }));
    expect(response.status).toBe(201);
    const { id, welcomeCredits: granted } = (await response.json()) as { id: string; welcomeCredits: number };
    expect(granted).toBe(credits);

    const [user] = await db().select().from(schema.user).where(eq(schema.user.id, id));
    expect(user).toMatchObject({ provider: 'github', providerSubject: github.id, providerHandle: github.login, email: 'person@example.test', name: github.name, lang: 'en', lastLoginAt: null });
    expect(await balanceOf(db(), id)).toBe(credits);
    const ledger = await ledgerOf(id);
    expect(ledger.filter((entry) => entry.reason === 'welcome')).toHaveLength(1);
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ delta: credits, reason: 'welcome' });
    expect((await grantsOf(id)).filter((grant) => grant.source === 'welcome')).toHaveLength(1);
    expect(await db().select().from(schema.inviteCode).where(eq(schema.inviteCode.userId, id))).toHaveLength(1);

    const audits = await auditsOf('user.create', id);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ administratorId: admin.id, after: { kind: 'github', githubLogin: github.login, githubId: github.id, lang: 'en', welcomeCredits: credits } });

    /* The same GitHub account signing in lands in this account, and gets no second reward. */
    const signIn = await createSession({ provider: 'github', subject: github.id, handle: github.login, email: 'verified@example.test', displayName: github.name, avatarUrl: null }, 'zh', '/');
    expect(signIn).toMatchObject({ userId: id, created: false });
    expect(await balanceOf(db(), id)).toBe(credits);
    expect((await ledgerOf(id)).filter((entry) => entry.reason === 'welcome')).toHaveLength(1);

    /* A second create for it, or a lookup, says it exists. */
    const again = await usersRoute.POST(request('/api/admin/users', 'POST', { kind: 'github', login: github.login, githubId: github.id, name: '', email: 'p@example.test', lang: 'en' }));
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: 'account_exists' });
    expect(await (await githubRoute.GET(request(`/api/admin/users/github?login=${github.login}`))).json()).toMatchObject({ existingUserId: id });
    expect(await auditsOf('user.create', id)).toHaveLength(1);
  });

  it('creates a console-only account nobody can sign in to, with the same reward', async () => {
    vi.stubEnv('ADMIN_CREATE_ACCOUNTS', '1');
    const admin = await signInConsole();
    const { credits } = await welcomeCredits();
    /* The reward a sign-up gets now (100,000 unless the console changed it): never zero here, or "granted once" would prove nothing. */
    expect(credits).toBeGreaterThan(0);
    const name = uniqueName('Console').slice(0, 40);
    const response = await usersRoute.POST(request('/api/admin/users', 'POST', { kind: 'console', name, email: 'desk@example.test', lang: 'zh' }));
    expect(response.status).toBe(201);
    const { id } = (await response.json()) as { id: string };
    const [user] = await db().select().from(schema.user).where(eq(schema.user.id, id));
    expect(user!.providerSubject).toMatch(/^console:[0-9a-f-]{36}$/);
    expect(user).toMatchObject({ provider: 'github', providerHandle: null, name, email: 'desk@example.test', lastLoginAt: null });
    expect(await balanceOf(db(), id)).toBe(credits);
    expect((await ledgerOf(id)).filter((entry) => entry.reason === 'welcome')).toHaveLength(1);
    const audits = await auditsOf('user.create', id);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ administratorId: admin.id, after: { kind: 'console', lang: 'zh', welcomeCredits: credits } });
  });

  it('refuses a bad form, an unknown or changed login and an organization, creating nothing', async () => {
    vi.stubEnv('ADMIN_CREATE_ACCOUNTS', '1');
    await signInConsole();
    const github = githubUser();
    const org = githubUser('Organization');
    const email = `${uniqueName('bad')}@example.test`.toLowerCase();
    const cases: [unknown, number, string][] = [
      [{ kind: 'console', name: '', email, lang: 'zh' }, 422, 'name'],
      [{ kind: 'console', name: 'A', email: 'not-an-email', lang: 'zh' }, 422, 'email'],
      [{ kind: 'console', name: 'A', email, lang: 'fr' }, 422, 'lang'],
      [{ kind: 'google', name: 'A', email, lang: 'zh' }, 422, 'kind'],
      [{ kind: 'github', login: 'bad login', githubId: '1', email, lang: 'zh' }, 422, 'github_login'],
      [{ kind: 'github', login: github.login, email, lang: 'zh' }, 422, 'github_unconfirmed'],
      [{ kind: 'github', login: github.login, githubId: '42', email, lang: 'zh' }, 409, 'github_changed'],
      [{ kind: 'github', login: 'no-such-person-here', githubId: '42', email, lang: 'zh' }, 404, 'github_not_found'],
      [{ kind: 'github', login: org.login, githubId: org.id, email, lang: 'zh' }, 422, 'github_not_user'],
    ];
    for (const [payload, status, error] of cases) {
      const response = await usersRoute.POST(request('/api/admin/users', 'POST', payload));
      expect([response.status, await response.json()]).toEqual([status, { error }]);
    }
    expect(await usersWithEmail(email)).toBe(0);
    expect(await bySubject(github.id)).toBe(0);
    expect(await bySubject(org.id)).toBe(0);
  });

  it('creates a Ree under the user with the wizard’s checks, charging nothing, and audits it', async () => {
    vi.stubEnv('ADMIN_CREATE_ACCOUNTS', '1');
    const admin = await signInConsole();
    const created = await usersRoute.POST(request('/api/admin/users', 'POST', { kind: 'console', name: 'Ree host', email: 'host@example.test', lang: 'en' }));
    const { id: userId } = (await created.json()) as { id: string };
    const balance = await balanceOf(db(), userId);
    const ledger = (await ledgerOf(userId)).length;

    const fields = newRee({ isPublic: true });
    const response = await userReesRoute.POST(request(`/api/admin/users/${userId}/rees`, 'POST', fields), params(userId));
    expect(response.status).toBe(201);
    const { id: reeId } = (await response.json()) as { id: string };
    const rees = await reesOf(userId);
    expect(rees).toHaveLength(1);
    expect(rees[0]).toMatchObject({ id: reeId, ownerId: userId, name: fields.name, category: 'technology', queryFee: 25, isPublic: true, isPublished: false });

    /* Free, as on the site: the balance and the ledger stay as they were. */
    expect(await balanceOf(db(), userId)).toBe(balance);
    expect(await ledgerOf(userId)).toHaveLength(ledger);

    const audits = await auditsOf('ree.create', reeId);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ administratorId: admin.id, after: { ownerId: userId, name: fields.name, queryFee: 25, isPublic: true } });

    /* The user's own Rees tab lists it. */
    const page = await userPage.default({ params: Promise.resolve({ id: userId }), searchParams: Promise.resolve({ tab: 'rees' }) });
    expect(JSON.stringify(page, (key, value) => (key === '_owner' || key === '_store' ? undefined : value))).toContain(fields.name);
  });

  it('refuses a Ree the wizard would refuse, for a disabled or unknown user, writing no Ree and no audit', async () => {
    vi.stubEnv('ADMIN_CREATE_ACCOUNTS', '1');
    await signInConsole();
    const owner = await signedUpUser();
    const balance = await balanceOf(db(), owner.id);
    const cases: [Record<string, unknown>, string][] = [
      [newRee({ name: '' }), 'name'],
      [newRee({ category: 'astrology' }), 'category'],
      [newRee({ queryFee: 10_001 }), 'fee'],
      [newRee({ queryFee: 1.5 }), 'fee'],
      [newRee({ queryFee: true }), 'fee'],
      [newRee({ queryFee: '25' }), 'fee'],
      [newRee({ description: 'x'.repeat(241) }), 'description'],
    ];
    for (const [payload, error] of cases) {
      const response = await userReesRoute.POST(request(`/api/admin/users/${owner.id}/rees`, 'POST', payload), params(owner.id));
      expect([response.status, (await response.json()).error]).toEqual([422, error]);
    }
    const unknown = crypto.randomUUID();
    const missing = await userReesRoute.POST(request(`/api/admin/users/${unknown}/rees`, 'POST', newRee()), params(unknown));
    expect([missing.status, await missing.json()]).toEqual([404, { error: 'not_found' }]);

    await db().update(schema.user).set({ disabledAt: new Date() }).where(eq(schema.user.id, owner.id));
    const disabled = await userReesRoute.POST(request(`/api/admin/users/${owner.id}/rees`, 'POST', newRee()), params(owner.id));
    expect([disabled.status, await disabled.json()]).toEqual([409, { error: 'account_disabled' }]);
    expect(contains(await userPage.default({ params: Promise.resolve({ id: owner.id }), searchParams: Promise.resolve({ tab: 'rees' }) }), CreateReeButton)).toBe(false);

    expect(await reesOf(owner.id)).toHaveLength(0);
    expect(await balanceOf(db(), owner.id)).toBe(balance);
    const audits = await db().select().from(schema.adminAudit).where(eq(schema.adminAudit.action, 'ree.create'));
    expect(audits.filter((row) => (row.after as { ownerId?: string }).ownerId === owner.id)).toHaveLength(0);
  });

  it('answers account_exists when the account lands between the check and the insert (a unique violation), granting nothing twice', async () => {
    vi.stubEnv('ADMIN_CREATE_ACCOUNTS', '1');
    await signInConsole();
    const github = githubUser();
    const held = await holdAccount(github.id);
    const creating = usersRoute.POST(request('/api/admin/users', 'POST', { kind: 'github', login: github.login, githubId: github.id, name: '', email: 'race@example.test', lang: 'en' }));
    await blocked();
    held.commit();
    const { id } = await held.done;
    const response = await creating;
    expect([response.status, await response.json()]).toEqual([409, { error: 'account_exists' }]);
    expect(await bySubject(github.id)).toBe(1);
    expect((await ledgerOf(id)).filter((entry) => entry.reason === 'welcome')).toHaveLength(1);
    expect(await auditsOf('user.create', id)).toHaveLength(0);
  });

  it('lets a first GitHub sign-in that loses the race to the console land in the console’s account, rewarded once', async () => {
    const github = githubUser();
    const held = await holdAccount(github.id);
    const signingIn = createSession({ provider: 'github', subject: github.id, handle: github.login, email: 'verified@example.test', displayName: github.name, avatarUrl: null }, 'en', '/');
    await blocked();
    held.commit();
    const { id } = await held.done;
    const signedIn = await signingIn;
    expect(signedIn).toMatchObject({ userId: id, created: false });
    expect(await bySubject(github.id)).toBe(1);
    expect((await ledgerOf(id)).filter((entry) => entry.reason === 'welcome')).toHaveLength(1);
    expect(await db().select().from(schema.session).where(eq(schema.session.userId, id))).toHaveLength(1);
  });

  it('counts only the account key as an existing account: other unique violations and errors go through', () => {
    const clash = { code: '23505', constraint: 'user_provider_subject_key' };
    expect(isAccountClash(clash)).toBe(true);
    expect(isAccountClash(Object.assign(new Error('wrapped'), { cause: clash }))).toBe(true);
    expect(isAccountClash({ code: '23505', constraint: 'invite_code_pkey' })).toBe(false);
    expect(isAccountClash(Object.assign(new Error('wrapped'), { cause: { code: '23503', constraint: 'user_provider_subject_key' } }))).toBe(false);
    expect(isAccountClash(new Error('boom'))).toBe(false);
  });

  it('warns about an email already in use without refusing it, and tells a rejected server token from GitHub being down', async () => {
    vi.stubEnv('ADMIN_CREATE_ACCOUNTS', '1');
    await signInConsole();
    const owner = await signedUpUser();
    const [{ email }] = (await db().select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, owner.id))) as [{ email: string }];
    const check = async (value: string) => (await emailRoute.GET(request(`/api/admin/users/email?${new URLSearchParams({ email: value })}`))).json();
    expect(await check(email.toUpperCase())).toEqual({ count: 1, firstId: owner.id });
    expect(await check(`${uniqueName('free')}@example.test`)).toEqual({ count: 0, firstId: null });
    const created = await usersRoute.POST(request('/api/admin/users', 'POST', { kind: 'console', name: 'Same email', email, lang: 'zh' }));
    expect(created.status).toBe(201);
    expect((await check(email)).count).toBe(2);

    const lookup = vi.mocked(githubDirectory.lookup);
    lookup.mockRejectedValueOnce(new GithubTokenRejected());
    const rejected = await githubRoute.GET(request('/api/admin/users/github?login=someone'));
    expect([rejected.status, await rejected.json()]).toEqual([502, { error: 'github_token_rejected' }]);
    const { AuthFailure } = await import('@/lib/domain/auth');
    lookup.mockRejectedValueOnce(new AuthFailure('provider_unavailable', 'down'));
    const down = await githubRoute.GET(request('/api/admin/users/github?login=someone'));
    expect([down.status, await down.json()]).toEqual([502, { error: 'github_unavailable' }]);
  });

  it('accepts old GitHub logins with trailing or doubled hyphens', async () => {
    vi.stubEnv('ADMIN_CREATE_ACCOUNTS', '1');
    await signInConsole();
    for (const login of ['old-name-', 'two--hyphens']) {
      const profile = { id: String(Math.floor(Math.random() * 9e12) + 1e12), login, name: null, avatarUrl: null, type: 'User' };
      GITHUB.set(login, profile);
      const found = await githubRoute.GET(request(`/api/admin/users/github?login=${login}`));
      expect([found.status, (await found.json()).login]).toEqual([200, login]);
    }
  });

  it('marks console-only accounts in the users list and its CSV', async () => {
    vi.stubEnv('ADMIN_CREATE_ACCOUNTS', '1');
    await signInConsole();
    const name = uniqueName('Listed').slice(0, 40);
    await usersRoute.POST(request('/api/admin/users', 'POST', { kind: 'console', name, email: 'listed@example.test', lang: 'zh' }));
    const list = (await (await usersRoute.GET(request(`/api/admin/users?q=${encodeURIComponent(name)}`))).json()) as { items: { name: string; signIn: string }[] };
    expect(list.items.map((row) => [row.name, row.signIn])).toEqual([[name, 'console']]);
    const csv = await (await usersRoute.GET(request(`/api/admin/users?format=csv&q=${encodeURIComponent(name)}`))).text();
    const [head, row] = csv.replace(/^\uFEFF/, '').split('\r\n');
    expect(head).toMatch(/"Sign-in"$/);
    expect(row).toMatch(/"console-only"$/);
  });
});
