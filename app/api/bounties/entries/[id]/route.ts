import type { NextRequest } from 'next/server';
import { isUuid } from '@/lib/domain/list';
import { rateLimited } from '@/lib/http/rate-limit';
import { fail, json } from '@/lib/http/respond';
import { apiUser } from '@/lib/http/session';
import { withdrawEntry } from '@/lib/services/bounties';

type Context = { params: Promise<{ id: string }> };

/**
 * Withdraws the caller's entry (docs/design/bounties.md §2.2, §8.1): only
 * while it is `entered` and no run is open (`409 not_entered` / `busy`).
 * That Ree may not enter this bounty again. `429` past the `bountyEntry`
 * limit, which entering shares.
 */
export async function DELETE(request: NextRequest, context: Context) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const limited = await rateLimited('bountyEntry', { userId: user.id, headers: request.headers });
  if (limited) return limited;
  const { id } = await context.params;
  if (!isUuid(id)) return fail('not_found', 404);
  const result = await withdrawEntry(user.id, id);
  if (!result.ok) return fail(result.reason, result.reason === 'not_found' ? 404 : 409);
  return json({ ok: true });
}
