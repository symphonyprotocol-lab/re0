import type { NextRequest } from 'next/server';
import { adminParams } from '@/lib/http/admin-params';
import { apiAdministrator } from '@/lib/http/admin';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, json } from '@/lib/http/respond';
import { trialBounty } from '@/lib/services/admin-bounty-runs';

/** `{ ree }` (an id or a handle): starts a trial run of the stored questions, paid by re0; answers `{ runId }`. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const params = await adminParams(context.params);
  if (params instanceof Response) return params;
  try {
    return json(await trialBounty(administrator, params.id, await body(request)), 201);
  } catch (error) {
    return adminFailure(error);
  }
}
