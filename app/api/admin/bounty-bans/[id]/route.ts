import type { NextRequest } from 'next/server';
import { adminParams } from '@/lib/http/admin-params';
import { apiAdministrator } from '@/lib/http/admin';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, json } from '@/lib/http/respond';
import { liftBan } from '@/lib/services/bounty-bans';

/** `{ reason }`: lets this user (the id) enter bounties again (docs/design/bounties.md §11.1). */
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const params = await adminParams(context.params);
  if (params instanceof Response) return params;
  try {
    await liftBan(administrator.id, params.id, (await body(request)).reason);
    return json({ ok: true });
  } catch (error) {
    return adminFailure(error);
  }
}
