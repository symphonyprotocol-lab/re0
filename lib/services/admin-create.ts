/**
 * The console's 新建用户 and 新建 Ree (for a user), behind
 * `ADMIN_CREATE_ACCOUNTS` (lib/environment.ts). Neither has rules of its
 * own: an account is made by `registerAccount`, the step a first sign-in
 * takes (the welcome credits and their ledger entry included), and a Ree by
 * `createRee`, what the wizard and MCP's `create_ree` call (a Ree costs no
 * credits there, so none here). Each writes its audit record in the same
 * transaction as what it made.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { CONSOLE_SUBJECT_PREFIX, githubLogin, parseNewAccount } from '@/lib/domain/admin-create';
import { AuthFailure } from '@/lib/domain/auth';
import { db, schema } from '@/lib/infra/db';
import { serverReadToken } from '@/lib/infra/connectors/github';
import { GithubTokenRejected, publicGithubUser, type GithubPublicUser } from '@/lib/infra/identity/github';
import { AdminInputError, audit } from '@/lib/services/admin';
import { isAccountClash, registerAccount } from '@/lib/services/auth';
import { createRee, type Ree } from '@/lib/services/rees';

/** Where GitHub profiles come from; tests put a fake in its place, as nothing may leave the machine there. */
export const githubDirectory = {
  lookup: (login: string): Promise<GithubPublicUser | null> => publicGithubUser(login, serverReadToken()),
};

async function lookup(login: string): Promise<GithubPublicUser> {
  let found: GithubPublicUser | null;
  try {
    found = await githubDirectory.lookup(login);
  } catch (error) {
    if (error instanceof GithubTokenRejected) throw new AdminInputError('github_token_rejected');
    if (error instanceof AuthFailure) throw new AdminInputError('github_unavailable');
    throw error;
  }
  if (!found) throw new AdminInputError('github_not_found');
  if (found.type !== 'User') throw new AdminInputError('github_not_user');
  return found;
}

async function accountFor(subject: string): Promise<{ id: string } | undefined> {
  const [row] = await db()
    .select({ id: schema.user.id })
    .from(schema.user)
    .where(and(eq(schema.user.provider, 'github'), eq(schema.user.providerSubject, subject)))
    .limit(1);
  return row;
}

/**
 * The GitHub profile a login names, for the administrator to confirm before
 * creating, and the re0 account already bound to it, if one is.
 */
export async function findGithubAccount(rawLogin: unknown): Promise<GithubPublicUser & { existingUserId: string | null }> {
  const login = githubLogin(rawLogin);
  if (!login) throw new AdminInputError('github_login');
  const profile = await lookup(login);
  return { ...profile, existingUserId: (await accountFor(profile.id))?.id ?? null };
}

/**
 * 新建用户: a GitHub account bound to the confirmed login's id, or a
 * console account nobody can sign in to. The welcome credits come with it,
 * as they do with a first sign-in.
 */
export async function createAccount(administratorId: string, raw: Record<string, unknown>, now = new Date()): Promise<{ id: string; welcomeCredits: number }> {
  const input = parseNewAccount(raw);
  if ('error' in input) throw new AdminInputError(input.error);
  let profile: { provider: 'github'; subject: string; handle: string | null; email: string; displayName: string | null; avatarUrl: string | null };
  if (input.kind === 'github') {
    const github = await lookup(input.login);
    /* The login now names another account than the one the administrator saw: they confirm again. */
    if (github.id !== input.githubId) throw new AdminInputError('github_changed');
    if (await accountFor(github.id)) throw new AdminInputError('account_exists');
    profile = { provider: 'github', subject: github.id, handle: github.login, email: input.email, displayName: github.name ?? github.login, avatarUrl: github.avatarUrl };
  } else {
    profile = { provider: 'github', subject: `${CONSOLE_SUBJECT_PREFIX}${randomUUID()}`, handle: null, email: input.email, displayName: null, avatarUrl: null };
  }
  try {
    return await db().transaction(async (tx) => {
      const { id, welcomeCredits: credits } = await registerAccount(tx, profile, input.lang, now, { signedIn: false, name: input.name });
      await audit(tx, {
        administratorId,
        action: 'user.create',
        target: id,
        after: {
          kind: input.kind,
          ...(input.kind === 'github' ? { githubLogin: profile.handle, githubId: profile.subject } : {}),
          lang: input.lang,
          welcomeCredits: credits,
        },
      });
      return { id, welcomeCredits: credits };
    });
  } catch (error) {
    /* Someone signed in with that GitHub account, or another administrator made it, in the meantime. */
    if (input.kind === 'github' && isAccountClash(error)) throw new AdminInputError('account_exists');
    throw error;
  }
}

/**
 * The accounts already using an email (case aside), for the 新建用户 form's
 * warning: a second account with it is allowed, but the console's tools that
 * find an account by email then find more than one.
 */
export async function accountsWithEmail(raw: unknown): Promise<{ count: number; firstId: string | null }> {
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!email || email.length > 254) return { count: 0, firstId: null };
  const rows = await db()
    .select({ id: schema.user.id })
    .from(schema.user)
    .where(sql`lower(${schema.user.email}) = ${email}`)
    .orderBy(asc(schema.user.createdAt))
    .limit(20);
  return { count: rows.length, firstId: rows[0]?.id ?? null };
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const texts = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

/**
 * 新建 Ree for a user: the wizard's fields, validated and saved by
 * `createRee` under that user's account, private and unpublished unless
 * `isPublic`. A disabled account gets none, as it cannot make one itself.
 */
export async function createReeForUser(administratorId: string, userId: string, raw: Record<string, unknown>): Promise<{ ree: Ree }> {
  const [owner] = await db().select({ id: schema.user.id, disabledAt: schema.user.disabledAt }).from(schema.user).where(eq(schema.user.id, userId)).limit(1);
  if (!owner) throw new AdminInputError('not_found');
  if (owner.disabledAt) throw new AdminInputError('account_disabled');
  const fields = {
    name: text(raw.name),
    description: text(raw.description),
    category: raw.category,
    tags: texts(raw.tags),
    systemPrompt: text(raw.systemPrompt),
    sampleQuestions: texts(raw.sampleQuestions),
    /* A number or nothing (0): the wizard's check reads `Number(...)`, which would take `true` as 1. */
    queryFee: raw.queryFee === undefined || raw.queryFee === null ? 0 : typeof raw.queryFee === 'number' ? raw.queryFee : Number.NaN,
    isPublic: raw.isPublic === true,
    color: raw.color,
  };
  return createRee(userId, fields, {
    onCreated: (tx, ree) =>
      audit(tx, {
        administratorId,
        action: 'ree.create',
        target: ree.id,
        after: { ownerId: userId, name: ree.name, category: ree.category, queryFee: ree.queryFee, isPublic: ree.isPublic },
      }),
  });
}
