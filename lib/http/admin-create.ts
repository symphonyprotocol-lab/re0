import type { NextResponse } from 'next/server';
import { adminCreateAccounts } from '@/lib/environment';
import { apiAdministrator } from '@/lib/http/admin';
import { fail } from '@/lib/http/respond';
import type { Administrator } from '@/lib/services/admin';

/**
 * The console session for the 新建用户 and 新建 Ree routes. The session is
 * checked first, so a caller without one gets 401 whether the switch is on
 * or off; a console session gets 404 while `ADMIN_CREATE_ACCOUNTS` is off,
 * as if the routes did not exist.
 */
export async function apiCreatingAdministrator(request: Request): Promise<Administrator | NextResponse> {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  return adminCreateAccounts() ? administrator : fail('not_found', 404);
}
