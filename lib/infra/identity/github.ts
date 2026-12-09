/**
 * GitHub OAuth, web application flow. GitHub's authorize endpoint has no
 * `code_challenge`, so the handshake relies on `state` alone (sealed in a
 * short-lived cookie).
 *
 * Two grants: sign-in asks for identity only (`read:user user:email`);
 * "连接 GitHub" (2.2) asks for repository read access and keeps the token.
 * The connect grant uses the GitHub App in `GITHUB_APP_CLIENT_ID/SECRET` when
 * one is configured -- its permissions (Contents: read-only) are set on the
 * app, so the grant is truly read-only -- and otherwise the sign-in OAuth app
 * with the `repo` scope, the narrowest OAuth-app scope that reads private
 * repositories.
 */
import { AuthFailure, type IdentityProfile } from '@/lib/domain/auth';

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const API_URL = 'https://api.github.com';
const SCOPE = 'read:user user:email';
const TIMEOUT_MS = 8_000;

function clientId(): string {
  const value = process.env.GITHUB_OAUTH_CLIENT_ID;
  if (!value) throw new Error('GITHUB_OAUTH_CLIENT_ID is not set');
  return value;
}

function clientSecret(): string {
  const value = process.env.GITHUB_OAUTH_CLIENT_SECRET;
  if (!value) throw new Error('GITHUB_OAUTH_CLIENT_SECRET is not set');
  return value;
}

export function authorizeUrl(input: { state: string; redirectUri: string }): string {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set('client_id', clientId());
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('scope', SCOPE);
  url.searchParams.set('state', input.state);
  url.searchParams.set('allow_signup', 'true');
  return url.toString();
}

interface Client {
  id: string;
  secret: string;
  /** The OAuth-app scope; a GitHub App takes its permissions from the app instead. */
  scope: string | null;
}

function connectClient(): Client {
  const appId = process.env.GITHUB_APP_CLIENT_ID?.trim();
  const appSecret = process.env.GITHUB_APP_CLIENT_SECRET?.trim();
  if (appId && appSecret) return { id: appId, secret: appSecret, scope: null };
  return { id: clientId(), secret: clientSecret(), scope: CONNECT_SCOPE };
}

export function githubRepositoryAccess() {
  const app = Boolean(process.env.GITHUB_APP_CLIENT_ID?.trim() && process.env.GITHUB_APP_CLIENT_SECRET?.trim());
  const slug = process.env.GITHUB_APP_SLUG?.trim() ?? '';
  const install = app && /^[a-z0-9-]+$/i.test(slug);
  return {
    app,
    url: install
      ? `https://github.com/apps/${slug}/installations/new`
      : app ? 'https://github.com/settings/installations' : 'https://github.com/settings/applications',
  };
}

/** The OAuth-app fallback's scope for "连接 GitHub". */
export const CONNECT_SCOPE = 'repo read:user';

export function connectAuthorizeUrl(input: { state: string; redirectUri: string }): string {
  const client = connectClient();
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set('client_id', client.id);
  url.searchParams.set('redirect_uri', input.redirectUri);
  if (client.scope) url.searchParams.set('scope', client.scope);
  url.searchParams.set('state', input.state);
  url.searchParams.set('allow_signup', 'false');
  return url.toString();
}

export interface RepositoryGrant {
  accessToken: string;
  login: string;
  scope: string;
}

/** Exchanges the connect callback's code for a token that reads the user's repositories. */
export async function exchangeForRepositoryGrant(input: { code: string; redirectUri: string }): Promise<RepositoryGrant> {
  const client = connectClient();
  const { token, scope } = await tokenFor(client, input.code, input.redirectUri);
  const profile = await apiGet<GithubUser>('/user', token);
  return { accessToken: token, login: profile.login, scope: scope ?? (client.scope ? client.scope : 'github_app') };
}

async function accessToken(code: string, redirectUri: string): Promise<string> {
  return (await tokenFor({ id: clientId(), secret: clientSecret(), scope: SCOPE }, code, redirectUri)).token;
}

async function tokenFor(client: Client, code: string, redirectUri: string): Promise<{ token: string; scope: string | null }> {
  let response: Response;
  try {
    response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ client_id: client.id, client_secret: client.secret, code, redirect_uri: redirectUri }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch {
    throw new AuthFailure('provider_unavailable', 'github token endpoint unreachable');
  }
  if (!response.ok) throw new AuthFailure('provider_unavailable', `github token endpoint ${response.status}`);
  const body = (await response.json()) as { access_token?: string; scope?: string; error?: string };
  if (!body.access_token) {
    throw new AuthFailure('oauth_failed', `github token exchange rejected: ${body.error ?? 'no token'}`);
  }
  return { token: body.access_token, scope: typeof body.scope === 'string' ? body.scope : null };
}

async function apiGet<T>(path: string, token: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 're0',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch {
    throw new AuthFailure('provider_unavailable', `github ${path} unreachable`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new AuthFailure(
      response.status === 401 || response.status === 404 ? 'oauth_failed' : 'provider_unavailable',
      `github ${path} returned ${response.status}`,
    );
  }
  return (await response.json()) as T;
}

interface GithubUser {
  id: number;
  login: string;
  name: string | null;
  avatar_url: string | null;
}

interface GithubEmail {
  email: string;
  primary: boolean;
  verified: boolean;
}

export async function exchange(input: { code: string; redirectUri: string }): Promise<IdentityProfile> {
  const token = await accessToken(input.code, input.redirectUri);
  const [profile, emails] = await Promise.all([
    apiGet<GithubUser>('/user', token),
    apiGet<GithubEmail[]>('/user/emails', token),
  ]);
  const primary = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
  if (!primary) throw new AuthFailure('email_unverified', 'github account has no verified email');
  return {
    provider: 'github',
    subject: String(profile.id),
    handle: profile.login,
    email: primary.email,
    displayName: profile.name ?? profile.login,
    avatarUrl: profile.avatar_url,
  };
}

/** A GitHub account as its public profile shows it: what the console's 新建用户 binds an account to. */
export interface GithubPublicUser {
  /** The numeric id sign-in matches on (`exchange`'s `subject`). */
  id: string;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  /** `User` can sign in; an `Organization` cannot. */
  type: string;
}

/** GitHub refused the server's GITHUB_READ_TOKEN (wrong or expired): a setting to fix, not GitHub being down. */
export class GithubTokenRejected extends Error {
  constructor() {
    super('github refused GITHUB_READ_TOKEN');
    this.name = 'GithubTokenRejected';
  }
}

/**
 * The public profile of a GitHub login, or null when there is none. With
 * `GITHUB_READ_TOKEN` it uses that token's higher limit; without one it asks
 * anonymously. Nothing but the login is sent.
 */
export async function publicGithubUser(login: string, token: string | null): Promise<GithubPublicUser | null> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/users/${encodeURIComponent(login)}`, {
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 're0',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
      redirect: 'error',
    });
  } catch {
    throw new AuthFailure('provider_unavailable', 'github /users unreachable');
  }
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (response.status === 401 && token) {
    await response.body?.cancel();
    throw new GithubTokenRejected();
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new AuthFailure('provider_unavailable', `github /users returned ${response.status}`);
  }
  let profile: { id?: unknown; login?: unknown; name?: unknown; avatar_url?: unknown; type?: unknown };
  try {
    profile = (await response.json()) as typeof profile;
  } catch {
    throw new AuthFailure('provider_unavailable', 'github /users returned no JSON');
  }
  if (typeof profile !== 'object' || profile === null) throw new AuthFailure('provider_unavailable', 'github /users returned no profile');
  if (typeof profile.id !== 'number' || typeof profile.login !== 'string') throw new AuthFailure('provider_unavailable', 'github /users returned no id');
  return {
    id: String(profile.id),
    login: profile.login,
    name: typeof profile.name === 'string' && profile.name.trim() ? profile.name.trim() : null,
    avatarUrl: typeof profile.avatar_url === 'string' ? profile.avatar_url : null,
    type: typeof profile.type === 'string' ? profile.type : 'User',
  };
}
