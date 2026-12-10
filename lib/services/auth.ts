/**
 * Sign-in with Google or GitHub (ported from the old auth use cases), the
 * user session, and sign-out.
 *
 * The OAuth handshake -- state, PKCE verifier, nonce, where to return --
 * travels in one sealed short-lived cookie, so the callback needs no store.
 * A first sign-in creates the user and grants the welcome credits in the
 * same transaction as the session (rebuild-proposal.md 2.3), gives it its
 * invite code and, when it came through an invite link, credits the
 * invitation to the inviter there too (lib/services/invites.ts).
 */
import { and, eq, gt, inArray, lt } from 'drizzle-orm';
import { OAUTH_STATE_TTL_MS, DISPLAY_NAME_MAX } from '@/lib/constants';
import {
  AuthFailure,
  safeReturnTo,
  sessionExpiryFrom,
  shouldSlide,
  type IdentityProfile,
  type IdentityProvider,
} from '@/lib/domain/auth';
import { seal, unseal } from '@/lib/infra/crypto/sealed';
import { authSecret } from '@/lib/infra/crypto/secrets';
import { codeChallengeS256, hmacSha256, randomToken, timingSafeEqual } from '@/lib/infra/crypto/tokens';
import { db, schema, type Tx } from '@/lib/infra/db';
import * as github from '@/lib/infra/identity/github';
import * as google from '@/lib/infra/identity/google';
import { grantWelcome } from '@/lib/services/credits';
import { attributeInvitation, ensureInviteCode, type Attribution } from '@/lib/services/invites';
import { normalizeInviteCode } from '@/lib/domain/invites';

export interface Handshake {
  provider: IdentityProvider;
  state: string;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
  expiresAt: number;
  /** The invite code the visitor arrived with; it counts only if this sign-in creates the account. */
  invite?: string | null;
}

export interface IdentityAdapter {
  authorizeUrl(input: { provider: IdentityProvider; state: string; nonce: string; codeChallenge: string; redirectUri: string }): string;
  exchange(input: { provider: IdentityProvider; code: string; codeVerifier: string; nonce: string; redirectUri: string }): Promise<IdentityProfile>;
}

export const identityAdapter: IdentityAdapter = {
  authorizeUrl: (input) =>
    input.provider === 'github'
      ? github.authorizeUrl({ state: input.state, redirectUri: input.redirectUri })
      : google.authorizeUrl(input),
  exchange: (input) =>
    input.provider === 'github'
      ? github.exchange({ code: input.code, redirectUri: input.redirectUri })
      : google.exchange(input),
};

export function sessionTokenHash(token: string): Promise<string> {
  return hmacSha256(authSecret(), `session:${token}`);
}

export async function beginOAuth(input: {
  provider: IdentityProvider;
  returnTo: unknown;
  redirectUri: string;
  invite?: unknown;
  now?: Date;
  adapter?: IdentityAdapter;
}): Promise<{ redirectUrl: string; handshake: string; expiresAt: number }> {
  const now = input.now ?? new Date();
  const handshake: Handshake = {
    provider: input.provider,
    state: randomToken(),
    nonce: randomToken(),
    codeVerifier: randomToken(),
    returnTo: safeReturnTo(input.returnTo),
    expiresAt: now.getTime() + OAUTH_STATE_TTL_MS,
    invite: normalizeInviteCode(input.invite),
  };
  const redirectUrl = (input.adapter ?? identityAdapter).authorizeUrl({
    provider: input.provider,
    state: handshake.state,
    nonce: handshake.nonce,
    codeChallenge: await codeChallengeS256(handshake.codeVerifier),
    redirectUri: input.redirectUri,
  });
  return { redirectUrl, handshake: await seal('oauth-handshake', handshake), expiresAt: handshake.expiresAt };
}

/** A handshake sealed before purposes: an OAuth one names a provider and no purpose. Ten minutes at most. */
const legacyHandshake = (payload: unknown) => typeof payload === 'object' && payload !== null && typeof (payload as { provider?: unknown }).provider === 'string' && !('purpose' in payload);

function verifyHandshake(handshake: Handshake | null, provider: IdentityProvider, state: string | null, code: string | null, now: Date): Handshake {
  if (!handshake || typeof handshake.state !== 'string') throw new AuthFailure('oauth_failed', 'missing or unreadable handshake');
  if (handshake.expiresAt <= now.getTime()) throw new AuthFailure('oauth_failed', 'handshake expired');
  if (handshake.provider !== provider) throw new AuthFailure('oauth_failed', 'handshake provider mismatch');
  if (!state || !timingSafeEqual(handshake.state, state)) throw new AuthFailure('oauth_failed', 'state mismatch');
  if (!code) throw new AuthFailure('oauth_failed', 'callback carried no code');
  return handshake;
}

/**
 * The invite code a sealed handshake carries, for the callback's way back to
 * `/login` when sign-in is cancelled or fails, so a retry still counts the
 * invitation. Expiry is not checked: it only refills the login page.
 */
export async function handshakeInvite(sealedHandshake: string | null | undefined): Promise<string | null> {
  const handshake = await unseal<Handshake>('oauth-handshake', sealedHandshake, legacyHandshake).catch(() => null);
  return normalizeInviteCode(handshake?.invite);
}

/** The page the sign-in started from, read back on a failure (like the invite), so the retry returns there; a safe path or null. */
export async function handshakeReturnTo(sealedHandshake: string | null | undefined): Promise<string | null> {
  const handshake = await unseal<Handshake>('oauth-handshake', sealedHandshake, legacyHandshake).catch(() => null);
  return typeof handshake?.returnTo === 'string' && safeReturnTo(handshake.returnTo) === handshake.returnTo ? handshake.returnTo : null;
}

export interface CompleteOAuthResult {
  sessionToken: string;
  expiresAt: Date;
  returnTo: string;
  userId: string;
  created: boolean;
  /** The account's language: the stored one, or for a new account the one it was created with. */
  lang: 'zh' | 'en';
  /** What became of an invite code: `none` without one or for an existing account. */
  invitation: Attribution;
}

export async function completeOAuth(input: {
  provider: IdentityProvider;
  code: string | null;
  state: string | null;
  sealedHandshake: string | null | undefined;
  redirectUri: string;
  lang: 'zh' | 'en';
  now?: Date;
  adapter?: IdentityAdapter;
}): Promise<CompleteOAuthResult> {
  const now = input.now ?? new Date();
  const handshake = verifyHandshake(await unseal<Handshake>('oauth-handshake', input.sealedHandshake, legacyHandshake), input.provider, input.state, input.code, now);
  const profile = await (input.adapter ?? identityAdapter).exchange({
    provider: input.provider,
    code: input.code!,
    codeVerifier: handshake.codeVerifier,
    nonce: handshake.nonce,
    redirectUri: input.redirectUri,
  });
  return createSession(profile, input.lang, handshake.returnTo, now, { invite: handshake.invite });
}

/** Finds or creates the user for a verified identity and opens a session. */
export async function createSession(
  profile: IdentityProfile,
  lang: 'zh' | 'en',
  returnTo: string,
  now = new Date(),
  options: { invite?: unknown } = {},
): Promise<CompleteOAuthResult> {
  const sessionToken = randomToken();
  const expiresAt = sessionExpiryFrom(now);
  const tokenHash = await sessionTokenHash(sessionToken);

  const open = () => db().transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: schema.user.id, disabledAt: schema.user.disabledAt, lang: schema.user.lang })
      .from(schema.user)
      .where(and(eq(schema.user.provider, profile.provider), eq(schema.user.providerSubject, profile.subject)))
      .limit(1);
    if (existing) {
      if (existing.disabledAt) throw new AuthFailure('account_disabled', 'account is disabled');
      /* Email and handle follow the provider; the name and avatar are the user's own once set. */
      await tx
        .update(schema.user)
        .set({ email: profile.email, providerHandle: profile.handle, lastLoginAt: now })
        .where(eq(schema.user.id, existing.id));
      await tx.insert(schema.session).values({ id: tokenHash, userId: existing.id, expiresAt });
      return { userId: existing.id, created: false, lang: existing.lang, invitation: 'none' as Attribution };
    }
    const { id: userId } = await registerAccount(tx, profile, lang, now, { signedIn: true });
    const invitation = await attributeInvitation(tx, userId, options.invite, now);
    await tx.insert(schema.session).values({ id: tokenHash, userId, expiresAt });
    return { userId, created: true, lang, invitation };
  });
  /*
   * The account appeared between the look-up and the insert (the console's
   * 新建用户 for this GitHub account, or a second tab signing in): this
   * attempt rolled back whole, and the next one finds the account.
   */
  let opened: Awaited<ReturnType<typeof open>>;
  try {
    opened = await open();
  } catch (error) {
    if (!isAccountClash(error)) throw error;
    opened = await open();
  }
  const { userId, created, lang: accountLang, invitation } = opened;

  return { sessionToken, expiresAt, returnTo, userId, created, lang: accountLang, invitation };
}

/**
 * A new account, as sign-up makes it: the user row, the welcome credits and
 * its invite code, all in the caller's transaction. The first sign-in calls
 * it, and so does the console's 新建用户 (lib/services/admin-create.ts), so
 * both grant the same reward through the same ledger entries. `signedIn`
 * marks the account as having signed in just now; an account the console
 * made has not. Returns the account and the welcome credits it was granted.
 */
export async function registerAccount(
  tx: Tx,
  profile: Omit<IdentityProfile, 'handle'> & { handle: string | null },
  lang: 'zh' | 'en',
  now: Date,
  { signedIn, name: chosen }: { signedIn: boolean; name?: string },
): Promise<{ id: string; welcomeCredits: number }> {
  const name = (chosen?.trim() || profile.displayName?.trim() || profile.email.split('@')[0] || 'Ree user').slice(0, DISPLAY_NAME_MAX);
  const [user] = await tx
    .insert(schema.user)
    .values({
      email: profile.email,
      name,
      avatarBlob: profile.avatarUrl,
      lang,
      provider: profile.provider,
      providerSubject: profile.subject,
      providerHandle: profile.handle,
      lastLoginAt: signedIn ? now : null,
      createdAt: now,
    })
    .returning({ id: schema.user.id });
  const welcomeCredits = await grantWelcome(tx, user!.id, now);
  await ensureInviteCode(tx, user!.id);
  return { id: user!.id, welcomeCredits };
}

/** Postgres's unique violation on the account key `(provider, provider_subject)`, however the driver wraps it. */
export function isAccountClash(error: unknown): boolean {
  for (let current = error as { code?: unknown; constraint?: unknown; cause?: unknown } | null | undefined, depth = 0; current && depth < 5; current = current.cause as typeof current, depth += 1) {
    if (typeof current !== 'object') return false;
    if (current.code === '23505') return current.constraint === 'user_provider_subject_key';
  }
  return false;
}

export type SessionUser = typeof schema.user.$inferSelect;

/** The signed-in user for a cookie's token, sliding the session on use; null for anything else. */
export async function resolveSession(token: string | undefined | null, now = new Date()): Promise<SessionUser | null> {
  if (!token) return null;
  const id = await sessionTokenHash(token);
  const [row] = await db()
    .select({ user: schema.user, expiresAt: schema.session.expiresAt })
    .from(schema.session)
    .innerJoin(schema.user, eq(schema.user.id, schema.session.userId))
    .where(and(eq(schema.session.id, id), gt(schema.session.expiresAt, now)))
    .limit(1);
  if (!row || row.user.disabledAt) return null;
  if (shouldSlide(row.expiresAt, now)) {
    await db().update(schema.session).set({ expiresAt: sessionExpiryFrom(now) }).where(eq(schema.session.id, id));
  }
  return row.user;
}

export async function signOut(token: string | undefined | null): Promise<void> {
  if (!token) return;
  await db().delete(schema.session).where(eq(schema.session.id, await sessionTokenHash(token)));
}

/**
 * Deletes expired product and console sessions, in bounded batches (the
 * hourly rank job runs it). A resolved session is already refused past its
 * expiry; this only keeps the tables from growing.
 */
export async function clearExpiredSessions(now = new Date(), batch = 5_000): Promise<{ sessions: number; adminSessions: number }> {
  const sweep = async (table: typeof schema.session | typeof schema.adminSession) => {
    let removed = 0;
    for (let round = 0; round < 20; round += 1) {
      const rows = await db()
        .delete(table)
        .where(inArray(table.id, db().select({ id: table.id }).from(table).where(lt(table.expiresAt, now)).limit(batch)))
        .returning({ id: table.id });
      removed += rows.length;
      if (rows.length < batch) break;
    }
    return removed;
  };
  return { sessions: await sweep(schema.session), adminSessions: await sweep(schema.adminSession) };
}
