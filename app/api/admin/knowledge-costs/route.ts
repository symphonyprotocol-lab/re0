import type { NextRequest } from 'next/server';
import { apiAdministrator } from '@/lib/http/admin';
import { KNOWLEDGE_COSTS_CSV, listOrCsv } from '@/lib/http/admin-lists';
import { knowledgeCostsView } from '@/lib/domain/knowledge-costs';
import { knowledgeCostReport } from '@/lib/services/admin-knowledge-costs';

export async function GET(request: NextRequest) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const view = knowledgeCostsView(request.nextUrl.searchParams);
  return listOrCsv(request, administrator, (all) => knowledgeCostReport(view, { all }), KNOWLEDGE_COSTS_CSV, view);
}
