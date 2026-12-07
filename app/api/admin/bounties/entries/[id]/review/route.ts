import type { NextRequest } from 'next/server';
import { adminParams } from '@/lib/http/admin-params';
import { apiAdministrator } from '@/lib/http/admin';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, fail, json } from '@/lib/http/respond';
import { approveEntry, rejectEntry, requestMore } from '@/lib/services/bounty-review';

/**
 * 盲测审核 on one pass (docs/design/bounties.md §9): `{ action: 'approve' }`
 * (确认过关), `{ action: 'reject', reason }` (驳回, the entrant sees the
 * reason) or `{ action: 'more', reason }` (要求补充). `409 stale` when the
 * pass was decided meanwhile.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const params = await adminParams(context.params);
  if (params instanceof Response) return params;
  const input = await body(request);
  try {
    if (input.action === 'approve') await approveEntry(administrator.id, params.id);
    else if (input.action === 'reject') await rejectEntry(administrator.id, params.id, input.reason);
    else if (input.action === 'more') await requestMore(administrator.id, params.id, input.reason);
    else return fail('invalid_action', 422);
    return json({ ok: true });
  } catch (error) {
    return adminFailure(error);
  }
}
