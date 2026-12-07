import type { NextRequest } from 'next/server';
import { isUuid } from '@/lib/domain/list';
import { REE_BATCH_MAX } from '@/lib/domain/ree';
import { keepPublicMode, keepPublicRefusal } from '@/lib/http/keep-public';
import { body, fail, json } from '@/lib/http/respond';
import { apiUser } from '@/lib/http/session';
import { setReesVisibility } from '@/lib/services/rees';

/**
 * `{ ids, isPublic }`: "设为公开 / 设为私有" for the Rees selected on `/rees`
 * (prototype owned-rees.js). One transaction; answers what changed, what
 * was already there, what was skipped as taken down, and what is no longer
 * the owner's. Making a bounty winner private inside its keep-public period
 * needs `confirmKeepPublic` (lib/http/keep-public.ts); the 409 names the first.
 */
export async function POST(request: NextRequest) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const input = await body(request);
  const raw = input.ids;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > REE_BATCH_MAX || !raw.every(isUuid) || typeof input.isPublic !== 'boolean') {
    return fail('invalid_batch', 422);
  }
  try {
    return json(await setReesVisibility(user.id, [...new Set(raw)], input.isPublic, keepPublicMode(input)));
  } catch (error) {
    const refused = keepPublicRefusal(error);
    if (refused) return refused;
    throw error;
  }
}
