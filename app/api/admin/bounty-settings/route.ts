import type { NextRequest } from 'next/server';
import { apiAdministrator } from '@/lib/http/admin';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, fail, json } from '@/lib/http/respond';
import { ExcludedAccountsError, saveBountySettings } from '@/lib/services/admin-bounties';

/**
 * The bounty settings (O1, O7, O9): the cap, the new-bounty defaults, the
 * accounts that may not enter and the terms, against the loaded revision.
 * `422 unknown_accounts` / `ambiguous_accounts` name the entries it could
 * not take, in `accounts`.
 */
export async function PUT(request: NextRequest) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  try {
    return json(await saveBountySettings(administrator.id, await body(request)));
  } catch (error) {
    if (error instanceof ExcludedAccountsError) return fail(error.code, 422, { accounts: error.accounts });
    return adminFailure(error);
  }
}
