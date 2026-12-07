import type { NextRequest } from 'next/server';
import { apiAdministrator } from '@/lib/http/admin';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, json } from '@/lib/http/respond';
import { saveBountySettings } from '@/lib/services/admin-bounties';

/** The bounty settings (O1, O9): the cap, the new-bounty defaults and the terms, against the loaded revision. */
export async function PUT(request: NextRequest) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  try {
    return json(await saveBountySettings(administrator.id, await body(request)));
  } catch (error) {
    return adminFailure(error);
  }
}
