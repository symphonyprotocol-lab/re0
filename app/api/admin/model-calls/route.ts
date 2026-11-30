import type { NextRequest } from 'next/server';
import { apiAdministrator } from '@/lib/http/admin';
import { listOrCsv, MODEL_CALLS_CSV } from '@/lib/http/admin-lists';
import { modelCallsView } from '@/lib/domain/model-calls';
import { modelCallReport } from '@/lib/services/admin-model-calls';

export async function GET(request: NextRequest) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const view = modelCallsView(request.nextUrl.searchParams);
  return listOrCsv(request, administrator, (all) => modelCallReport(view, { all }), MODEL_CALLS_CSV, view);
}
