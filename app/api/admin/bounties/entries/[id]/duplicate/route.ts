import type { NextRequest } from 'next/server';
import { adminParams } from '@/lib/http/admin-params';
import { apiAdministrator } from '@/lib/http/admin';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, json } from '@/lib/http/respond';
import { clawBackDuplicate } from '@/lib/services/bounty-takedown';

/**
 * `{ reason }`: one person's second reward in one bounty (docs/design/
 * bounties.md §5.4 B), found at payout review. Rejects the payout requests
 * holding it, takes back what is left, bars the account from bounties.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const params = await adminParams(context.params);
  if (params instanceof Response) return params;
  try {
    return json(await clawBackDuplicate(administrator.id, params.id, (await body(request)).reason));
  } catch (error) {
    return adminFailure(error);
  }
}
