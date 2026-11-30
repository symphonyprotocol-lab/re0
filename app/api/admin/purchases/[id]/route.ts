import type { NextRequest } from 'next/server';
import { adminParams } from '@/lib/http/admin-params';
import { apiAdministrator } from '@/lib/http/admin';
import { fail, json } from '@/lib/http/respond';
import { purchaseDetail } from '@/lib/services/admin-purchases';

/** One payment, read-only: its grant, ledger rows, and every Paddle notification about it; each answer with a notification is audited as a view. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const params = await adminParams(context.params);
  if (params instanceof Response) return params;
  const detail = await purchaseDetail(administrator, params.id);
  return detail ? json(detail) : fail('not_found', 404);
}
