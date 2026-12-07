import { after, type NextRequest } from 'next/server';
import { adminParams } from '@/lib/http/admin-params';
import { apiAdministrator } from '@/lib/http/admin';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, json } from '@/lib/http/respond';
import { takeDownRee } from '@/lib/services/admin-rees';
import { closeUnavailableRequests } from '@/lib/services/posts';

/**
 * Takes a public Ree down: private, not republishable by its owner, out of discovery; the owner is told why. `{ reason }` 3–300.
 * A bounty winner also needs `{ category: 'violation' | 'other' }`, and a violation `{ confirm: true }` (docs/design/bounties.md §5.4 A).
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const params = await adminParams(context.params);
  if (params instanceof Response) return params;
  try {
    const input = await body(request);
    await takeDownRee(administrator.id, params.id, input.reason, new Date(), { category: input.category, confirm: input.confirm === true || input.confirm === 'on' });
    /* Requests waiting on it close now, as when its owner makes it private (the posts sweep is the backstop). */
    after(() => closeUnavailableRequests(params.id).then(() => undefined, () => undefined));
    return json({ ok: true });
  } catch (error) {
    return adminFailure(error);
  }
}
