import type { NextRequest } from 'next/server';
import { adminParams } from '@/lib/http/admin-params';
import { apiAdministrator } from '@/lib/http/admin';
import { adminCreateClosed } from '@/lib/http/admin-create';
import { adminFailure } from '@/lib/http/admin-lists';
import { body, fail, json } from '@/lib/http/respond';
import { createReeForUser } from '@/lib/services/admin-create';
import { ReeInputError } from '@/lib/services/rees';

/**
 * 新建 Ree under this user's account: `{ name, description, category, tags?,
 * systemPrompt?, sampleQuestions?, queryFee, isPublic?, color? }`, the
 * wizard's fields and its checks; free, as on the site. Audited. Only while
 * `ADMIN_CREATE_ACCOUNTS` is on.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const closed = adminCreateClosed();
  if (closed) return closed;
  const administrator = await apiAdministrator(request);
  if (administrator instanceof Response) return administrator;
  const params = await adminParams(context.params);
  if (params instanceof Response) return params;
  try {
    const { ree } = await createReeForUser(administrator.id, params.id, await body(request));
    return json({ id: ree.id, slug: ree.slug }, 201);
  } catch (error) {
    if (error instanceof ReeInputError) return fail(error.field, 422, { step: error.step });
    return adminFailure(error);
  }
}
