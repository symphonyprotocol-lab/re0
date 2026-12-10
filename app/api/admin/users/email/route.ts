import type { NextRequest } from 'next/server';
import { apiAdministrator } from '@/lib/http/admin';
import { adminCreateClosed } from '@/lib/http/admin-create';
import { json } from '@/lib/http/respond';
import { accountsWithEmail } from '@/lib/services/admin-create';

/** `?email=`: how many accounts already use it, for the 新建用户 form's warning (it never blocks). Only while `ADMIN_CREATE_ACCOUNTS` is on. */
export async function GET(request: NextRequest) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const closed = adminCreateClosed();
  if (closed) return closed;
  return json(await accountsWithEmail(request.nextUrl.searchParams.get('email')));
}
