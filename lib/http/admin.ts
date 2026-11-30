/**
 * The console's session, separate from users': its own cookie and table, so
 * a product session never opens `/admin` (rebuild-proposal.md 2.5).
 */
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { NextResponse } from 'next/server';
import { ADMIN_SESSION_COOKIE, PATH_HEADER, cookieOptions } from '@/lib/http/cookies';
import { adminLoginHref } from '@/lib/http/admin-next';
import { fail } from '@/lib/http/respond';
import { sameOrigin } from '@/lib/http/session';
import { adminSessionIdledOut, resolveAdminSession, type Administrator } from '@/lib/services/admin';

const resolve = cache(async (activity: boolean): Promise<Administrator | null> => {
  const jar = await cookies();
  return resolveAdminSession(jar.get(ADMIN_SESSION_COOKIE)?.value, new Date(), { activity });
});

/** Only looks: the console's pages and API count as activity (below), the sign-in page and public media do not. */
export function currentAdministrator(): Promise<Administrator | null> {
  return resolve(false);
}

/** For the sign-in page: whether this browser's session ended for inactivity. */
export async function signedOutForInactivity(): Promise<boolean> {
  const jar = await cookies();
  return adminSessionIdledOut(jar.get(ADMIN_SESSION_COOKIE)?.value);
}

export async function requireAdministrator(): Promise<Administrator> {
  const administrator = await resolve(true);
  if (administrator) return administrator;
  // The middleware passes the requested page, so an expired session returns there after sign-in.
  redirect(adminLoginHref((await headers()).get(PATH_HEADER) ?? ''));
}

/** `activity: false` for requests a page makes by itself (polling), so an unattended tab still goes idle. */
export async function apiAdministrator(request: Request, { activity = true }: { activity?: boolean } = {}): Promise<Administrator | NextResponse> {
  if (request.method !== 'GET' && !sameOrigin(request.headers)) return fail('cross_origin', 403);
  return (await resolve(activity)) ?? fail('unauthorized', 401);
}

export function setAdminCookie(response: NextResponse, token: string, expiresAt: Date): void {
  response.cookies.set(ADMIN_SESSION_COOKIE, token, cookieOptions(expiresAt));
}

export function clearAdminCookie(response: NextResponse): void {
  response.cookies.set(ADMIN_SESSION_COOKIE, '', { ...cookieOptions(), maxAge: 0 });
}
