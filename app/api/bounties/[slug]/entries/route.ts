import type { NextRequest } from 'next/server';
import { isUuid } from '@/lib/domain/list';
import { body, fail, json } from '@/lib/http/respond';
import { apiUser } from '@/lib/http/session';
import { enterBounty } from '@/lib/services/bounties';

type Context = { params: Promise<{ slug: string }> };

/**
 * `{ reeId }`: enters one of the caller's Rees in this bounty
 * (docs/design/bounties.md §2.2, §8.1). Free. Answers `{ entryId }`; `409`
 * with why it may not (`EntryRefusal`), `404` for no such bounty or Ree.
 */
export async function POST(request: NextRequest, context: Context) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const { slug } = await context.params;
  const reeId = (await body(request)).reeId;
  if (typeof reeId !== 'string' || !isUuid(reeId)) return fail('invalid_ree', 400);
  const result = await enterBounty(user.id, slug, reeId);
  if (!result.ok) return fail(result.reason, result.reason === 'not_found' ? 404 : 409);
  return json({ entryId: result.entryId }, 201);
}
