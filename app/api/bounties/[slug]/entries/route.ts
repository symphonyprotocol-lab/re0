import type { NextRequest } from 'next/server';
import { isUuid } from '@/lib/domain/list';
import { rateLimited } from '@/lib/http/rate-limit';
import { body, fail, json } from '@/lib/http/respond';
import { apiUser } from '@/lib/http/session';
import { enterBounty } from '@/lib/services/bounties';

type Context = { params: Promise<{ slug: string }> };

/**
 * `{ reeId, acceptTerms: true }`: enters one of the caller's Rees in this
 * bounty (docs/design/bounties.md §2.2, §8.1), recording that they accepted
 * the terms. Free. Answers `{ entryId }`; `422 terms_required` without the
 * acceptance, `409` with why it may not (`EntryRefusal`), `404` for no such
 * bounty or Ree, `429` past the `bountyEntry` limit.
 */
export async function POST(request: NextRequest, context: Context) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const limited = await rateLimited('bountyEntry', { userId: user.id, headers: request.headers });
  if (limited) return limited;
  const { slug } = await context.params;
  const input = await body(request);
  const reeId = input.reeId;
  if (typeof reeId !== 'string' || !isUuid(reeId)) return fail('invalid_ree', 400);
  const result = await enterBounty(user.id, slug, reeId, { acceptTerms: input.acceptTerms === true });
  if (!result.ok) return fail(result.reason, result.reason === 'not_found' ? 404 : result.reason === 'terms_required' ? 422 : 409);
  return json({ entryId: result.entryId }, 201);
}
