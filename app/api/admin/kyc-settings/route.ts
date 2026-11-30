import type { NextRequest } from 'next/server';
import { apiAdministrator } from '@/lib/http/admin';
import { body, fail, json } from '@/lib/http/respond';
import { AdminInputError } from '@/lib/services/admin';
import { kycAvailability, saveKycAvailability } from '@/lib/services/kyc-availability';

const STATUS: Record<string, number> = { unauthorized: 401, owner_only: 403, pricing_conflict: 409 };

/** Whether users may submit identity verification: `{ open, revision }`, audited. Opening is the owner's; either role closes. */
export async function GET(request: NextRequest) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  return json({ availability: await kycAvailability() });
}

export async function PUT(request: NextRequest) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  try {
    return json({ availability: await saveKycAvailability(administrator.id, await body(request)) });
  } catch (error) {
    if (error instanceof AdminInputError) return fail(error.code, STATUS[error.code] ?? 422);
    throw error;
  }
}
