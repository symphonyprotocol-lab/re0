import type { NextRequest } from 'next/server';
import { apiAdministrator } from '@/lib/http/admin';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, json } from '@/lib/http/respond';
import { createBounty } from '@/lib/services/admin-bounties';

/** A new draft: `{ fields, questions }` as the editor sends them (docs/design/bounties.md §9). */
export async function POST(request: NextRequest) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  try {
    return json(await createBounty(administrator.id, await body(request)), 201);
  } catch (error) {
    return adminFailure(error);
  }
}
