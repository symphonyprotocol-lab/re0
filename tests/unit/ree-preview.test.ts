/**
 * A preview of unsaved settings (lib/client/ree-preview.ts): what is kept,
 * for whom, for how long, and that each cover's object URL is released once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropSettingsDraft, forgetReePreview, forgetReePreviews, keepSettingsDraft, keptSettingsDraft, openPreviewDraft, reePreviewHref } from '@/lib/client/ree-preview';

const ree = (id: string, ownerId = 'owner-1') => ({ id, ownerId });
const fields = (name: string) => ({ name, description: 'Unsaved words', avatarBlob: 'avatars/a/b.webp', color: 'sage', category: 'learning', tags: ['sea'], sampleQuestions: ['Why tides?'], queryFee: 12 });
const idOf = (href: string) => new URL(href, 'https://re0.test').searchParams.get('draft')!;
const file = () => new File(['cover'], 'cover.webp', { type: 'image/webp' });

let live: Set<string>;
beforeEach(() => {
  live = new Set();
  let made = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:test/${(made += 1)}`;
    live.add(url);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void live.delete(url));
});
afterEach(() => {
  forgetReePreviews();
  vi.restoreAllMocks();
});

describe('a preview draft', () => {
  it('shows every field, with only a random id in the address', () => {
    const href = reePreviewHref(ree('r1'), fields('Secret plan'), null);
    expect(href).toMatch(/^\/rees\/r1\/preview\?draft=[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(openPreviewDraft(idOf(href), ree('r1'))!.draft).toEqual({ fields: fields('Secret plan'), coverSrc: null });
  });

  it('shows a saved cover, a removed one and a new one, and reads no file until it is opened', () => {
    expect(openPreviewDraft(idOf(reePreviewHref(ree('r1'), fields('a'), 'ree-covers/r1/c.webp')), ree('r1'))!.draft.coverSrc).toBe('/media/ree-covers/r1/c.webp');
    expect(openPreviewDraft(idOf(reePreviewHref(ree('r1'), fields('a'), null)), ree('r1'))!.draft.coverSrc).toBeNull();
    const id = idOf(reePreviewHref(ree('r1'), fields('a'), file()));
    expect(live.size).toBe(0);
    const opened = openPreviewDraft(id, ree('r1'))!;
    expect([...live]).toEqual([opened.draft.coverSrc]);
    opened.close();
    expect(live.size).toBe(0);
  });

  it('keeps an open cover when Strict Mode reads it twice, and again on back and forward', () => {
    const id = idOf(reePreviewHref(ree('r1'), fields('a'), file()));
    const first = openPreviewDraft(id, ree('r1'))!;
    first.close();
    const second = openPreviewDraft(id, ree('r1'))!;
    expect([...live]).toEqual([second.draft.coverSrc]);
    first.close();
    expect([...live]).toEqual([second.draft.coverSrc]);
    second.close();
    const again = openPreviewDraft(id, ree('r1'))!;
    expect(live.has(again.draft.coverSrc!)).toBe(true);
    again.close();
    expect(live.size).toBe(0);
  });

  it('is replaced by the Ree’s next one, without breaking one that is open', () => {
    const before = idOf(reePreviewHref(ree('r1'), fields('first'), file()));
    const open = openPreviewDraft(before, ree('r1'))!;
    const after = idOf(reePreviewHref(ree('r1'), fields('second'), null));
    expect(openPreviewDraft(before, ree('r1'))).toBeNull();
    expect(openPreviewDraft(after, ree('r1'))!.draft.fields.name).toBe('second');
    expect(live.has(open.draft.coverSrc!)).toBe(true);
    open.close();
    expect(live.size).toBe(0);
  });

  it('is only its own Ree’s: two Rees do not mix', () => {
    const one = idOf(reePreviewHref(ree('r1'), fields('one'), null));
    const two = idOf(reePreviewHref(ree('r2'), fields('two'), null));
    expect(openPreviewDraft(one, ree('r2'))).toBeNull();
    expect(openPreviewDraft(one, ree('r1'))!.draft.fields.name).toBe('one');
    expect(openPreviewDraft(two, ree('r2'))!.draft.fields.name).toBe('two');
    expect(openPreviewDraft('not-an-id', ree('r1'))).toBeNull();
  });

  it('is never another account’s, and is gone once one has looked', () => {
    const id = idOf(reePreviewHref(ree('r1'), fields('mine'), file()));
    keepSettingsDraft(ree('r1'), { name: 'mine' });
    expect(keptSettingsDraft(ree('r1', 'owner-2'))).toBeUndefined();
    expect(openPreviewDraft(id, ree('r1', 'owner-2'))).toBeNull();
    expect(live.size).toBe(0);
    expect(openPreviewDraft(id, ree('r1'))).toBeNull();
    expect(keptSettingsDraft(ree('r1'))).toBeUndefined();
  });

  it('goes after 15 minutes', () => {
    const at = 1_000_000;
    const id = idOf(reePreviewHref(ree('r1'), fields('a'), null, at));
    expect(openPreviewDraft(id, ree('r1'), at + 15 * 60_000)).not.toBeNull();
    expect(openPreviewDraft(id, ree('r1'), at + 15 * 60_000 + 1)).toBeNull();
  });

  it('is kept for the last five Rees at most', () => {
    const ids = Array.from({ length: 7 }, (_, i) => {
      keepSettingsDraft(ree(`r${i}`), i);
      return idOf(reePreviewHref(ree(`r${i}`), fields(`${i}`), file()));
    });
    expect(ids.map((id, i) => Boolean(openPreviewDraft(id, ree(`r${i}`))))).toEqual([false, false, true, true, true, true, true]);
    expect(ids.map((_, i) => keptSettingsDraft(ree(`r${i}`)))).toEqual([undefined, undefined, 2, 3, 4, 5, 6]);
  });
});

describe('what the form keeps', () => {
  it('comes back once the form asks, and edits after a preview replace it', () => {
    keepSettingsDraft(ree('r1'), { name: 'first' });
    keepSettingsDraft(ree('r1'), { name: 'second' });
    expect(keptSettingsDraft(ree('r1'))).toEqual({ name: 'second' });
    dropSettingsDraft(ree('r1'));
    expect(keptSettingsDraft(ree('r1'))).toBeUndefined();
  });

  it('is gone once another account opens its own settings, without opening a preview', () => {
    const id = idOf(reePreviewHref(ree('r1'), fields('mine'), null));
    keepSettingsDraft(ree('r1'), 'mine');
    /* What the settings form does as it opens. */
    expect(keptSettingsDraft(ree('r2', 'owner-2'))).toBeUndefined();
    dropSettingsDraft(ree('r2', 'owner-2'));
    expect(keptSettingsDraft(ree('r1'))).toBeUndefined();
    expect(openPreviewDraft(id, ree('r1'))).toBeNull();
  });

  it('goes with the preview after a save or a discard, and leaves other Rees alone', () => {
    const one = idOf(reePreviewHref(ree('r1'), fields('one'), null));
    const two = idOf(reePreviewHref(ree('r2'), fields('two'), null));
    keepSettingsDraft(ree('r1'), 1);
    keepSettingsDraft(ree('r2'), 2);
    forgetReePreview(ree('r1'));
    expect(openPreviewDraft(one, ree('r1'))).toBeNull();
    expect(keptSettingsDraft(ree('r1'))).toBeUndefined();
    expect(openPreviewDraft(two, ree('r2'))).not.toBeNull();
    expect(keptSettingsDraft(ree('r2'))).toBe(2);
  });

  it('all goes on signing out', () => {
    const id = idOf(reePreviewHref(ree('r1'), fields('one'), null));
    keepSettingsDraft(ree('r1'), 1);
    forgetReePreviews();
    expect(openPreviewDraft(id, ree('r1'))).toBeNull();
    expect(keptSettingsDraft(ree('r1'))).toBeUndefined();
  });
});

describe('signing out', () => {
  it('is noticed from its form, and no other form', async () => {
    vi.resetModules();
    let onSubmit: ((event: { target: unknown }) => void) | undefined;
    vi.stubGlobal('document', { addEventListener: (_type: string, listener: typeof onSubmit) => (onSubmit = listener) });
    try {
      const store = await import('@/lib/client/ree-preview');
      const form = (action: string) => ({ target: { getAttribute: (name: string) => (name === 'action' ? action : null) } });
      store.keepSettingsDraft(ree('r1'), 'unsaved');
      onSubmit!(form('/api/somewhere-else'));
      expect(store.keptSettingsDraft(ree('r1'))).toBe('unsaved');
      onSubmit!(form('/api/auth/logout'));
      expect(store.keptSettingsDraft(ree('r1'))).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('knowledgeReadiness', () => {
  it('is ready only when every live source is, a failure first', async () => {
    const { knowledgeReadiness } = await import('@/components/ree-page/rules');
    expect(knowledgeReadiness({ total: 0, ready: 0, processing: 0, failed: 0 })).toBe('none');
    expect(knowledgeReadiness({ total: 2, ready: 2, processing: 0, failed: 0 })).toBe('ready');
    expect(knowledgeReadiness({ total: 2, ready: 1, processing: 1, failed: 0 })).toBe('processing');
    expect(knowledgeReadiness({ total: 3, ready: 1, processing: 1, failed: 1 })).toBe('failed');
  });
});
