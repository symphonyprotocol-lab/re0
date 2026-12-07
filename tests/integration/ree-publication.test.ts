import { describe, expect, it, vi } from 'vitest';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '@/lib/infra/db';
import { blobSize } from '@/lib/infra/blob';
import { newReeDraft } from '@/lib/domain/ree';
import { createSession } from '@/lib/services/auth';
import { createReeFromDraft, getDraft, ownedRee, saveDraft, setReePublished, setReesVisibility, updateRee, listRees, usableBy } from '@/lib/services/rees';
import { coverVisibleTo, publicReeBySlug, reeForPreview } from '@/lib/services/public-rees';
import { publishPrivatePost } from '@/lib/services/private-posts';
import { reeCards } from '@/lib/services/explore';
import { publishForTest } from '../fixtures/publish';

vi.mock('@/lib/infra/blob', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/infra/blob')>(),
  blobSize: vi.fn(),
}));

const suite = TEST_DATABASE_URL ? describe : describe.skip;

/** Whether this user may ask the Ree (rees.ts `usableBy`). */
async function usable(userId: string, reeId: string): Promise<boolean> {
  return (await db().select({ id: schema.ree.id }).from(schema.ree).where(and(eq(schema.ree.id, reeId), usableBy(userId)))).length > 0;
}
async function person() {
  const name = uniqueName('publisher');
  return (await createSession({ provider: 'github', subject: name, handle: name, email: `${name}@example.test`, displayName: name, avatarUrl: null }, 'en', '/')).userId;
}
async function create(ownerId: string, isPublic = true) {
  // Publication cannot be injected through a draft, even by a stale or custom client.
  await saveDraft(ownerId, { ...newReeDraft(), name: uniqueName('Ree'), category: 'technology', isPublic, isPublished: true, step: 3, reached: 3 });
  return (await createReeFromDraft(ownerId)).ree;
}

suite('explicit Ree publication', () => {
  it('keeps the preview and saved cover private until publication', async () => {
    const owner = await person();
    const other = await person();
    const ree = await create(owner);
    const cover = `ree-covers/${ree.id}/${crypto.randomUUID()}.webp`;
    const otherCover = `ree-covers/${crypto.randomUUID()}/${crypto.randomUUID()}.webp`;

    expect(ree.coverBlob).toBeNull();
    expect(await reeForPreview(ree.id, other)).toBeNull();
    expect(await reeForPreview(ree.id, owner)).toMatchObject({ id: ree.id, coverBlob: null });
    await expect(updateRee(owner, ree.id, { ...ree, coverBlob: otherCover })).rejects.toMatchObject({ field: 'invalid_cover' });
    vi.mocked(blobSize).mockResolvedValueOnce(null);
    await expect(updateRee(owner, ree.id, { ...ree, coverBlob: cover })).rejects.toMatchObject({ field: 'invalid_cover' });
    vi.mocked(blobSize).mockResolvedValueOnce(1024);
    expect(await updateRee(owner, ree.id, { ...ree, coverBlob: cover })).toMatchObject({ coverBlob: cover });
    expect(await updateRee(owner, ree.id, { ...ree, coverBlob: undefined })).toMatchObject({ coverBlob: cover });
    /* Avatars: only the owner's upload in the uploader's shape is kept. */
    const avatar = `avatars/${owner}/${crypto.randomUUID()}.png`;
    expect(await updateRee(owner, ree.id, { ...ree, avatarBlob: avatar, coverBlob: undefined })).toMatchObject({ avatarBlob: avatar });
    for (const bad of [`avatars/${owner}/../../api/account`, `avatars/${owner}/photo.png`, `avatars/${other}/${crypto.randomUUID()}.png`]) {
      expect(await updateRee(owner, ree.id, { ...ree, avatarBlob: bad, coverBlob: undefined })).toMatchObject({ avatarBlob: null });
    }
    expect(await reeForPreview(ree.id, owner)).toMatchObject({ coverBlob: cover });
    expect(await coverVisibleTo(ree.id, cover, owner)).toBe(true);
    expect(await coverVisibleTo(ree.id, cover, other)).toBe(false);
    expect(await coverVisibleTo(ree.id, cover, null)).toBe(false);
    expect(await publicReeBySlug(ree.slug)).toBeNull();

    await publishForTest(owner, ree.id);
    expect(await reeForPreview(ree.id, other)).toBeNull();
    expect(await publicReeBySlug(ree.slug)).toMatchObject({ coverBlob: cover });
    expect(await reeCards([ree.id])).toMatchObject([{ coverBlob: cover }]);
    expect(await coverVisibleTo(ree.id, cover, null)).toBe(true);
    await setReePublished(owner, ree.id, false);
    expect(await coverVisibleTo(ree.id, cover, null)).toBe(false);
    await updateRee(owner, ree.id, { ...ree, coverBlob: null });
    expect(await coverVisibleTo(ree.id, cover, owner)).toBe(false);
    await db().update(schema.ree).set({ deletedAt: new Date() }).where(eq(schema.ree.id, ree.id));
    expect(await reeForPreview(ree.id, owner)).toBeNull();
  });

  it('creates public Rees unpublished and permits only the owner to see and use them', async () => {
    const owner = await person();
    const other = await person();
    const ree = await create(owner);
    expect(ree).toMatchObject({ isPublic: true, isPublished: false });
    expect(await getDraft(owner)).toBeNull();
    expect(await publicReeBySlug(ree.slug)).toBeNull();
    expect(await reeCards([ree.id])).toEqual([]);
    expect(await usable(owner, ree.id)).toBe(true);
    expect(await usable(other, ree.id)).toBe(false);
    expect(await publishPrivatePost(other, { question: 'Anything?', reeIds: [ree.id], fees: { [ree.id]: 20 }, lang: 'en' })).toEqual({ ok: false, error: 'ree_unavailable' });
    expect(await ownedRee(db(), owner, ree.id)).not.toBeNull();
  });

  it('publishes explicitly, and unpublishes without losing public settings', async () => {
    const owner = await person();
    const other = await person();
    const ree = await create(owner);
    expect(await publishForTest(owner, ree.id)).toMatchObject({ isPublic: true, isPublished: true });
    expect(await publicReeBySlug(ree.slug)).toMatchObject({ id: ree.id });
    expect(await reeCards([ree.id])).toHaveLength(1);
    expect(await setReePublished(owner, ree.id, false)).toMatchObject({ isPublic: true, isPublished: false });
    expect(await publicReeBySlug(ree.slug)).toBeNull();
    expect(await reeCards([ree.id])).toEqual([]);
    expect(await usable(other, ree.id)).toBe(false);
    expect(await usable(owner, ree.id)).toBe(true);
    expect(await setReePublished(owner, ree.id, false)).toMatchObject({ isPublished: false });
    expect(await publishForTest(owner, ree.id)).toMatchObject({ isPublished: true });
    /* Publishing itself goes through the publish check (publish-gate.test.ts). */
    await setReePublished(owner, ree.id, false);
    await expect(setReePublished(owner, ree.id, true)).rejects.toMatchObject({ code: 'check_required' });
  });

  it('blocks other owners, private and moderated Rees, and deleted Rees', async () => {
    const owner = await person();
    const other = await person();
    const ree = await create(owner, false);
    expect(await setReePublished(other, ree.id, true)).toBeNull();
    await expect(setReePublished(owner, ree.id, true)).rejects.toMatchObject({ code: 'not_public' });
    await db().update(schema.ree).set({ moderatedAt: new Date() }).where(eq(schema.ree.id, ree.id));
    await expect(setReePublished(owner, ree.id, true)).rejects.toMatchObject({ code: 'moderated' });
    await db().update(schema.ree).set({ deletedAt: new Date() }).where(eq(schema.ree.id, ree.id));
    expect(await setReePublished(owner, ree.id, true)).toBeNull();
  });

  it('requires publishing again after changing visibility through settings or batch actions', async () => {
    const owner = await person();
    const ree = await create(owner);
    await publishForTest(owner, ree.id);
    const fields = { ...ree, isPublic: false };
    expect(await updateRee(owner, ree.id, fields)).toMatchObject({ isPublic: false, isPublished: false });
    expect(await updateRee(owner, ree.id, { ...fields, isPublic: true })).toMatchObject({ isPublic: true, isPublished: false });
    await publishForTest(owner, ree.id);
    await setReesVisibility(owner, [ree.id], false);
    await setReesVisibility(owner, [ree.id], true);
    expect(await ownedRee(db(), owner, ree.id)).toMatchObject({ isPublic: true, isPublished: false });
    const query = { q: '', sort: 'default' as const, size: 12, page: 1 };
    expect((await listRees(owner, { ...query, visibility: 'unpublished' })).items.map(r => r.id)).toContain(ree.id);
    expect((await listRees(owner, { ...query, visibility: 'published' })).items).toHaveLength(0);
  });
});
