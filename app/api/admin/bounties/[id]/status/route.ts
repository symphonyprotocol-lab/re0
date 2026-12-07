import type { NextRequest } from 'next/server';
import { adminParams } from '@/lib/http/admin-params';
import { apiAdministrator } from '@/lib/http/admin';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, json } from '@/lib/http/respond';
import { moveBounty } from '@/lib/services/admin-bounties';

/** `{ move: 'pause' | 'resume' | 'end' | 'cancel', revision, reason? }`; cancelling needs a reason. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const params = await adminParams(context.params);
  if (params instanceof Response) return params;
  try {
    return json(await moveBounty(administrator.id, params.id, await body(request)));
  } catch (error) {
    return adminFailure(error);
  }
}
