import { fail } from '@/lib/http/respond';
import { adminCreateAccounts } from '@/lib/environment';

/**
 * The console's 新建用户 and 新建 Ree answer 404, as routes that do not
 * exist, while `ADMIN_CREATE_ACCOUNTS` is off. Checked before the session,
 * so the switch says nothing to anyone either way.
 */
export function adminCreateClosed() {
  return adminCreateAccounts() ? null : fail('not_found', 404);
}
