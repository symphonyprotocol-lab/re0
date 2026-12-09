import type { NextRequest } from 'next/server';
import { apiCreatingAdministrator } from '@/lib/http/admin-create';
import { json } from '@/lib/http/respond';
import { accountsWithEmail } from '@/lib/services/admin-create';

/** `?email=`: how many accounts already use it, for the 新建用户 form's warning (it never blocks). Only while `ADMIN_CREATE_ACCOUNTS` is on. */
export async function GET(request: NextRequest) {
  const administrator = await apiCreatingAdministrator(request);
  if (administrator instanceof Response) return administrator;
  return json(await accountsWithEmail(request.nextUrl.searchParams.get('email')));
}
