import type { NextRequest } from 'next/server';
import { adminParams } from '@/lib/http/admin-params';
import { apiAdministrator } from '@/lib/http/admin';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, json } from '@/lib/http/respond';
import { decideAppeal } from '@/lib/services/bounty-appeals';

/**
 * `{ decision: 'uphold' | 'overturn', note, questions?, addPlace? }`: decides
 * one appeal (docs/design/bounties.md §4). `409 places_full` when the
 * overturn needs a place and none is free: the page asks, then sends
 * `addPlace: true`.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const params = await adminParams(context.params);
  if (params instanceof Response) return params;
  try {
    return json(await decideAppeal(administrator.id, params.id, await body(request)));
  } catch (error) {
    return adminFailure(error);
  }
}
