/**
 * The web's side of a bounty winner's keep-public period
 * (docs/design/bounties.md §11.3): a change that would break it answers 409
 * `bounty_keep_public` with what the warning shows, and goes ahead when the
 * request says the owner saw it (`confirmKeepPublic: true`).
 */
import { fail } from '@/lib/http/respond';
import { KeepPublicError, keepPublicDetails, type KeepPublicMode } from '@/lib/services/bounty-keep-public';

export const keepPublicMode = (input: Record<string, unknown>): KeepPublicMode => (input.confirmKeepPublic === true ? 'confirm' : 'refuse');

export function keepPublicRefusal(error: unknown) {
  return error instanceof KeepPublicError ? fail(error.code, 409, keepPublicDetails(error.hold)) : null;
}
