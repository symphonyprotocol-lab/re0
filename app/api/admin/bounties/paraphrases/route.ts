import type { NextRequest } from 'next/server';
import { apiAdministrator } from '@/lib/http/admin';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, json } from '@/lib/http/respond';
import { draftParaphrases } from '@/lib/services/admin-bounties';

/** `{ question, lang, bountyId? }` → `{ paraphrases }`: a model's drafts for the editor's 生成改写. */
export async function POST(request: NextRequest) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  try {
    return json(await draftParaphrases(administrator.id, await body(request)));
  } catch (error) {
    return adminFailure(error);
  }
}
