import type { NextRequest } from 'next/server';
import { adminParams } from '@/lib/http/admin-params';
import { apiAdministrator } from '@/lib/http/admin';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, json } from '@/lib/http/respond';
import { deleteBountyDraft, saveBounty } from '@/lib/services/admin-bounties';

type Context = { params: Promise<{ id: string }> };

/** `{ revision, fields, questions? }`: the editor's save; questions only while nobody has entered (Q24). */
export async function PATCH(request: NextRequest, context: Context) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const params = await adminParams(context.params);
  if (params instanceof Response) return params;
  try {
    return json(await saveBounty(administrator.id, params.id, await body(request)));
  } catch (error) {
    return adminFailure(error);
  }
}

/** `{ revision }`: deletes a draft that was never published, with its questions and trial runs. */
export async function DELETE(request: NextRequest, context: Context) {
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const params = await adminParams(context.params);
  if (params instanceof Response) return params;
  try {
    await deleteBountyDraft(administrator.id, params.id, (await body(request)).revision);
    return json({ ok: true });
  } catch (error) {
    return adminFailure(error);
  }
}
