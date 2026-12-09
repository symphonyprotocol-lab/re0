import type { NextRequest } from 'next/server';
import { apiAdministrator } from '@/lib/http/admin';
import { adminCreateClosed } from '@/lib/http/admin-create';
import { adminFailure } from '@/lib/http/admin-lists';
import { json } from '@/lib/http/respond';
import { findGithubAccount } from '@/lib/services/admin-create';

/** `?login=`: the GitHub profile 新建用户 would bind, to confirm first, and the account already bound to it. Only while `ADMIN_CREATE_ACCOUNTS` is on. */
export async function GET(request: NextRequest) {
  const closed = adminCreateClosed();
  if (closed) return closed;
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  try {
    return json(await findGithubAccount(request.nextUrl.searchParams.get('login')));
  } catch (error) {
    return adminFailure(error);
  }
}
