import { after, type NextRequest } from 'next/server';
import { body, fail, json } from '@/lib/http/respond';
import { apiUser } from '@/lib/http/session';
import { publishWithCheck, type PublishRefusal } from '@/lib/services/publish-check';
import { seedPublishPosts } from '@/lib/services/publish-seed';
import { refreshProfile } from '@/lib/services/profile';
import { ReePublicationError, setReePublished } from '@/lib/services/rees';

export const maxDuration = 300;

const STATUS: Record<PublishRefusal['code'], number> = {
  not_found: 404,
  moderated: 422,
  not_public: 422,
  check_required: 422,
  self_test_required: 409,
  self_test_running: 409,
  self_test_stale: 409,
  self_test_failed: 409,
  rights_required: 409,
  denied_sources: 409,
  attribution_missing: 409,
  sources_processing: 409,
  no_ready_sources: 409,
};

/**
 * `{isPublished: true, selfTestId, rights: {uploads?, domains?}, force?, seedPosts?}`:
 * publishes through the publish check (docs/design/self-test.md §1.3, §10)
 * → `{ree}`; a refusal names what stands in the way (with the domains or
 * names it is about). `{isPublished: false}` unpublishes, as before.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = await apiUser(request);
  if (user instanceof Response) return user;
  const input = await body(request);
  if (typeof input.isPublished !== 'boolean') return fail('invalid_publication', 422);
  const id = (await context.params).id;
  if (!input.isPublished) {
    try {
      const ree = await setReePublished(user.id, id, false);
      if (!ree) return fail('not_found', 404);
      return json({ ree });
    } catch (error) {
      if (error instanceof ReePublicationError) return fail(error.code, 422);
      throw error;
    }
  }
  const rights = typeof input.rights === 'object' && input.rights !== null ? (input.rights as Record<string, unknown>) : {};
  const domains = Array.isArray(rights.domains) ? rights.domains.filter((domain): domain is string => typeof domain === 'string').slice(0, 200) : [];
  const result = await publishWithCheck(user.id, id, {
    via: 'web',
    selfTestId: typeof input.selfTestId === 'string' ? input.selfTestId : null,
    rights: { uploads: rights.uploads === true, domains },
    force: input.force === true,
    seedPosts: input.seedPosts === true,
  });
  if (!result.ok) {
    const { ok: _ok, code, ...details } = result;
    return json({ error: code, ...details }, STATUS[code]);
  }
  const ree = result.ree;
  if (result.recordId) {
    after(() => refreshProfile(ree.id).catch(() => undefined));
    if (input.seedPosts === true) after(() => seedPublishPosts(user.id, ree).then(() => undefined));
  }
  return json({ ree });
}
