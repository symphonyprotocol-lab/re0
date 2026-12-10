/**
 * Explore's search when the question cannot be embedded (the embedding
 * model down, refusing or too slow): the page still answers, with the Rees
 * the question names, or with nothing.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { publishForTest } from '../fixtures/publish';

const suite = TEST_DATABASE_URL ? describe : describe.skip;

const { createSession } = await import('@/lib/services/auth');
const { newReeDraft } = await import('@/lib/domain/ree');
const { createReeFromDraft, saveDraft } = await import('@/lib/services/rees');
const { explore } = await import('@/lib/services/explore');
const models = await import('@/lib/infra/ai/models');

async function publicRee(name: string) {
  const handle = uniqueName('embedless');
  const owner = (await createSession({ provider: 'github', subject: handle, handle, email: `${handle}@example.test`, displayName: handle, avatarUrl: null }, 'en', '/')).userId;
  await saveDraft(owner, { ...newReeDraft(), name, category: 'technology', isPublic: true, isPublished: true, step: 3, reached: 3 });
  const created = (await createReeFromDraft(owner)).ree;
  await publishForTest(owner, created.id);
  return created;
}

suite('explore search without embeddings', () => {
  afterEach(() => vi.restoreAllMocks());

  it('finds the Rees a question names, and logs the failure', async () => {
    const name = uniqueName('Embedless');
    const ree = await publicRee(name);
    const embed = vi.spyOn(models, 'embedTexts').mockRejectedValue(new Error('embedding offline'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await explore({ q: name, category: null, sort: 'active' }, { cursor: null, size: 24 });
    expect(embed).toHaveBeenCalled();
    expect(result.mode).toBe('search');
    expect(result.items.map((item) => item.id)).toEqual([ree.id]);
    expect(result.items[0]!.excerpt).toBeNull();
    expect(result.nextCursor).toBeNull();
    expect(log.mock.calls.some(([line]) => String(line).includes('embedding the question failed'))).toBe(true);
  });

  it('answers a question that names no Ree with an empty list', async () => {
    vi.spyOn(models, 'embedTexts').mockRejectedValue(new Error('embedding offline'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await explore({ q: `zzqx ${uniqueName('nothing')}`, category: null, sort: 'answers' }, { cursor: null, size: 24 });
    expect(result).toEqual({ mode: 'search', items: [], total: 0, nextCursor: null });
  });
});
