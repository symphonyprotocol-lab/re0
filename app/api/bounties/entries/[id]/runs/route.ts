import type { NextRequest } from 'next/server';
import { InsufficientCredits } from '@/lib/domain/credits';
import { isUuid } from '@/lib/domain/list';
import { body, fail, json } from '@/lib/http/respond';
import { apiUser } from '@/lib/http/session';
import { startBountyRun } from '@/lib/services/bounty-runs';

type Context = { params: Promise<{ id: string }> };

/**
 * `{ fee }` -- the fee the page showed: starts a blind test for the caller's
 * entry (docs/design/bounties.md §3.1). Answers `{ runId }`; `409` with
 * why it may not start (`fee_changed` when the fee changed since);
 * `402 insufficient_credits` when the balance cannot cover it, with nothing
 * held, taken or counted.
 */
export async function POST(request: NextRequest, context: Context) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const { id } = await context.params;
  if (!isUuid(id)) return fail('not_found', 404);
  const fee = Number((await body(request)).fee);
  if (!Number.isInteger(fee) || fee < 0) return fail('invalid_fee', 400);
  try {
    const result = await startBountyRun(user.id, id, { feeShown: fee, via: 'web' });
    if (!result.ok) return fail(result.reason, result.reason === 'not_found' ? 404 : 409);
    return json({ runId: result.runId }, 201);
  } catch (error) {
    if (error instanceof InsufficientCredits) return fail('insufficient_credits', 402, { needed: error.needed, balance: error.available });
    throw error;
  }
}
