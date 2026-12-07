import type { NextRequest } from 'next/server';
import { adminParams } from '@/lib/http/admin-params';
import { apiAdministrator } from '@/lib/http/admin';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, fail, json } from '@/lib/http/respond';
import { awardEntry, holdAward } from '@/lib/services/bounty-awards';

/**
 * 奖励发放 on one confirmed pass (docs/design/bounties.md §5.2, §9):
 * `{ action: 'award' }` pays the reward as withdrawable earned credits;
 * `{ action: 'hold', reason }` (暂缓) keeps it waiting with a reason.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const params = await adminParams(context.params);
  if (params instanceof Response) return params;
  const input = await body(request);
  try {
    if (input.action === 'award') return json(await awardEntry(administrator.id, params.id));
    if (input.action === 'hold') {
      await holdAward(administrator.id, params.id, input.reason);
      return json({ ok: true });
    }
    return fail('invalid_action', 422);
  } catch (error) {
    return adminFailure(error);
  }
}
