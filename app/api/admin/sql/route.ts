import type { NextRequest } from 'next/server';
import { apiAdministrator } from '@/lib/http/admin';
import { body, fail, json } from '@/lib/http/respond';
import { AdminInputError } from '@/lib/services/admin';
import { runConsoleSql, SqlConsoleError } from '@/lib/services/admin-sql';

/**
 * Runs one statement: `{ sql, mode: 'read' | 'write', code? }`, `code` being
 * the administrator's TOTP code, which a write needs. A statement Postgres
 * refused is still a 200 with `outcome.ok: false`; every run is audited.
 */
export async function POST(request: NextRequest) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const input = await body(request);
  try {
    return json({ outcome: await runConsoleSql(administrator, { sql: input.sql, mode: input.mode, code: input.code }) });
  } catch (error) {
    if (error instanceof SqlConsoleError) {
      if (error.code === 'too_many_attempts') return fail(error.code, 429, { retryAfter: error.retryAfter });
      return fail(error.code, error.code === 'busy' ? 429 : 422);
    }
    if (error instanceof AdminInputError) return fail('unauthorized', 401);
    throw error;
  }
}
