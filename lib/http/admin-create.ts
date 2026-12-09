import { adminCreateAccounts } from '@/lib/environment';
import { fail } from '@/lib/http/respond';

/**
 * The 404 the 新建用户 and 新建 Ree routes answer while
 * `ADMIN_CREATE_ACCOUNTS` is off, as if they did not exist; null while it is
 * on. Each route checks the console session (`apiAdministrator`) first, so a
 * caller without one gets 401 whether the switch is on or off.
 */
export function adminCreateClosed() {
  return adminCreateAccounts() ? null : fail('not_found', 404);
}
