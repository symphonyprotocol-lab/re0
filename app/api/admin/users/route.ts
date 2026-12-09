import type { NextRequest } from 'next/server';
import { apiAdministrator } from '@/lib/http/admin';
import { adminCreateClosed } from '@/lib/http/admin-create';
import { adminFailure, listOrCsv, USERS_CSV } from '@/lib/http/admin-lists';
import { usersView } from '@/lib/domain/admin-lists';
import { body, json } from '@/lib/http/respond';
import { createAccount } from '@/lib/services/admin-create';
import { listUsers } from '@/lib/services/admin-users';

/** Users: `q`, `status`, `role`, `membership`, `kyc`, `period`, `sort`, `size`, `page`; `format=csv` exports every match. */
export async function GET(request: NextRequest) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const view = usersView(request.nextUrl.searchParams);
  return listOrCsv(request, administrator, (all) => listUsers(view, { all }), USERS_CSV, view);
}

/**
 * 新建用户: `{ kind: 'github', login, githubId, name?, email, lang }` or
 * `{ kind: 'console', name, email, lang }` (lib/domain/admin-create.ts), with
 * the welcome credits a sign-up gets. Audited. Only while
 * `ADMIN_CREATE_ACCOUNTS` is on.
 */
export async function POST(request: NextRequest) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const closed = adminCreateClosed();
  if (closed) return closed;
  try {
    return json(await createAccount(administrator.id, await body(request)), 201);
  } catch (error) {
    return adminFailure(error);
  }
}
