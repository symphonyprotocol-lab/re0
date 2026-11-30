/** Errors from the recovery endpoints. Anything unexpected is logged by name only: its text can hold the query's values. */
import type { NextResponse } from 'next/server';
import { fail } from '@/lib/http/respond';
import { AdminInputError, AdminRateLimitError } from '@/lib/services/admin';

export function recoveryFailure(error: unknown): NextResponse {
  if (error instanceof AdminRateLimitError) {
    const response = fail('too_many_attempts', 429, { retryAfter: error.retryAfter });
    response.headers.set('retry-after', String(error.retryAfter));
    return response;
  }
  if (error instanceof AdminInputError) return fail(error.code, 422);
  console.error(`admin recovery: unexpected ${error instanceof Error ? error.name : 'error'}`);
  return fail('unavailable', 500);
}
