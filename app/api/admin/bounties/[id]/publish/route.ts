import type { NextRequest } from 'next/server';
import { adminParams } from '@/lib/http/admin-params';
import { apiAdministrator } from '@/lib/http/admin';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, fail, json } from '@/lib/http/respond';
import { publishBounty } from '@/lib/services/admin-bounties';

/** `{ revision }`: publishes the stored draft, or answers 422 `publish_blocked` with what stands in the way. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const params = await adminParams(context.params);
  if (params instanceof Response) return params;
  try {
    const result = await publishBounty(administrator.id, params.id, (await body(request)).revision);
    return result.ok ? json(result.view) : fail('publish_blocked', 422, { problems: result.problems });
  } catch (error) {
    return adminFailure(error);
  }
}
