import type { NextRequest } from 'next/server';
import { body, fail, json } from '@/lib/http/respond';
import { apiUser } from '@/lib/http/session';
import { AppealError, fileAppeal } from '@/lib/services/bounty-appeals';

const STATUS: Record<string, number> = { not_found: 404, invalid_note: 422 };

/**
 * `{ runId | entryId, note }`: appeals the caller's failed run or rejected
 * entry (docs/design/bounties.md §4), once each, within 14 days, three
 * times a bounty at most. `201 { appealId }`; refusals `not_found`,
 * `invalid_note` (1–1,000 characters), and `409` `not_appealable`,
 * `too_late`, `already_appealed`, `too_many`.
 */
export async function POST(request: NextRequest) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const input = await body(request);
  try {
    return json(await fileAppeal(user.id, { runId: input.runId, entryId: input.entryId, note: input.note }), 201);
  } catch (error) {
    if (error instanceof AppealError) return fail(error.code, STATUS[error.code] ?? 409);
    throw error;
  }
}
