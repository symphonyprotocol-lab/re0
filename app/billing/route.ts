import { NextResponse, type NextRequest } from 'next/server';
import { selfHosted } from '@/lib/environment';
import { appBaseUrl } from '@/lib/http/cookies';

/**
 * `/billing` lives on as a 302 to the settings tab (8.2, "路由命名"); signing
 * in is that page's business. On a server of our own the request's address is
 * the one it listens on, not the site's.
 */
export function GET(request: NextRequest) {
  return NextResponse.redirect(new URL('/settings?tab=balance', selfHosted() ? appBaseUrl() : request.url), 302);
}
