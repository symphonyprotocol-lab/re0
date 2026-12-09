import type { NextRequest } from 'next/server';
import { rateLimited } from '@/lib/http/rate-limit';
import { fail, json } from '@/lib/http/respond';
import { apiUser } from '@/lib/http/session';
import { publicBounty, viewerRees } from '@/lib/services/bounties';

type Context = { params: Promise<{ slug: string }> };

/**
 * `?q=&offset=`: more of the caller's Rees for the enter dialog
 * (docs/design/bounties.md §7.1), past the first page the bounty's page
 * carries, or those whose name or handle matches `q`; each says whether it
 * may enter this bounty, and if not why. Answers `{ rees, more }`.
 */
export async function GET(request: NextRequest, context: Context) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const limited = await rateLimited('browse', { userId: user.id, headers: request.headers });
  if (limited) return limited;
  const { slug } = await context.params;
  const item = await publicBounty(slug);
  if (!item) return fail('not_found', 404);
  const params = request.nextUrl.searchParams;
  const offset = Number(params.get('offset') ?? 0);
  return json(await viewerRees(user.id, item, { q: (params.get('q') ?? '').slice(0, 100), offset: Number.isInteger(offset) && offset >= 0 ? Math.min(offset, 100_000) : 0 }));
}
