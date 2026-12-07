/**
 * Making a Ree (components/ree-create): the order of its requests, what
 * each answer means, and that nothing is sent again after one whose result
 * is not known, even after a reload. These are the functions the page uses.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addOutcomeOf, attemptCreate, createPress, createRee, draftSaved, hiddenFieldFor, inOneTab, outcomeOf, type Answer, type LockManagerLike } from '@/components/ree-create/create';
import { clearMarker, forgetMarker, hasMarker, writeMarker } from '@/components/ree-create/marker';
import { afterCreate, claimHandOver, handOver, holdsAny, NOTHING_HELD, peekHandOver, type Held } from '@/components/ree-create/first-add';
import { changedFields, MAIN_FIELDS, mainFormOf, mergeForSave, saveRee, stepIn, stepOf, type SaveAnswer } from '@/components/ree-create/save';
import { coerceDraft, newReeDraft } from '@/lib/domain/ree';
import type { Ree } from '@/lib/services/rees';

const ID = '6f1c3a52-6c55-4a8e-9d0e-2f6ad0c1a111';
const me = 'owner-1';
const answer = (status: number, data: Answer['data'] = {}): Answer => ({ ok: status >= 200 && status < 300, status, data });

/** This tab's storage. It is still there after a reload. */
class Tab {
  items = new Map<string, string>();
  getItem = (key: string) => this.items.get(key) ?? null;
  setItem = (key: string, value: string) => void this.items.set(key, value);
  removeItem = (key: string) => void this.items.delete(key);
}
let tab: Tab;
beforeEach(() => {
  tab = new Tab();
  vi.stubGlobal('window', { sessionStorage: tab });
});
afterEach(() => void vi.unstubAllGlobals());

/** A draft with something in every field, as an old one may have. */
const oldDraft = coerceDraft({
  ...newReeDraft(), name: 'Tides', description: 'High and low', avatarBlob: null, color: 'sage', category: 'learning', tags: ['sea', 'moon'],
  systemPrompt: 'Be brief.', sampleQuestions: 'Why tides?\nWhen?', isPublic: true, queryFee: 120, step: 3, reached: 3,
});

function attempt(post: () => Promise<Answer>, { save = async () => answer(200, { draft: coerceDraft(oldDraft) }), name = 'a1', mark = () => writeMarker(me, name) }: { save?: () => Promise<Answer>; name?: string; mark?: () => boolean } = {}) {
  const log: string[] = [];
  const result = createRee(oldDraft, {
    save: async (draft) => {
      log.push('save');
      expect(draft).toEqual(oldDraft);
      return save();
    },
    mark: () => {
      log.push('mark');
      return mark();
    },
    post: async () => {
      log.push(`post (noted: ${hasMarker(me)})`);
      return post();
    },
    unmark: () => {
      log.push('unmark');
      clearMarker(me, name);
    },
  });
  return { log, result };
}

describe('what an answer means', () => {
  it('is done only with a real id', () => {
    expect(outcomeOf(answer(201, { id: ID }))).toEqual({ kind: 'done', id: ID });
    for (const data of [{}, { id: '' }, { id: 7 }, { id: 'not-an-id' }]) expect(outcomeOf(answer(201, data))).toEqual({ kind: 'unknown' });
  });

  it('is a refusal only for a certain 4xx', () => {
    for (const status of [400, 401, 402, 403, 404, 409, 422, 429]) expect(outcomeOf(answer(status, { error: 'x' }))).toEqual({ kind: 'refused', code: 'x' });
    for (const status of [0, 302, 408, 500, 502, 503, 504]) expect(outcomeOf(answer(status, { error: 'network' })), `${status}`).toEqual({ kind: 'unknown' });
  });

  it('takes a source that cannot be reached as refused, and no other 502', () => {
    expect(addOutcomeOf(answer(502, { error: 'source_unreachable' }))).toEqual({ kind: 'refused', code: 'source_unreachable' });
    expect(addOutcomeOf(answer(502))).toEqual({ kind: 'unknown' });
    expect(addOutcomeOf(answer(402, { error: 'insufficient_credits' }))).toEqual({ kind: 'refused', code: 'insufficient_credits' });
    expect(addOutcomeOf(answer(0, { error: 'network' }))).toEqual({ kind: 'unknown' });
  });
});

describe('one attempt', () => {
  it('saves the whole draft, notes the request, sends it once, then drops the note', async () => {
    const { log, result } = attempt(async () => answer(201, { id: ID }));
    expect(await result).toEqual({ kind: 'created', id: ID });
    expect(log).toEqual(['save', 'mark', 'post (noted: true)', 'unmark']);
    expect(hasMarker(me)).toBe(false);
  });

  it('asks for nothing when the draft was not certainly saved', async () => {
    for (const saved of [answer(0, { error: 'network' }), answer(500), answer(401), answer(200, {}), answer(200, { draft: { ...oldDraft, queryFee: 0 } }), answer(200, { draft: { ...oldDraft, isPublic: false } })]) {
      const { log, result } = attempt(async () => answer(201, { id: ID }), { save: async () => saved });
      expect(await result).toEqual({ kind: 'unsaved' });
      expect(log).toEqual(['save']);
      expect(hasMarker(me)).toBe(false);
    }
  });

  it('asks for nothing when the request cannot be noted', async () => {
    tab.setItem = () => {
      throw new Error('quota');
    };
    const full = attempt(async () => answer(201, { id: ID }));
    expect(await full.result).toEqual({ kind: 'unmarked' });
    expect(full.log).toEqual(['save', 'mark']);
    /* Written, but not there when read back. */
    tab.setItem = () => undefined;
    expect(await attempt(async () => answer(201, { id: ID })).result).toEqual({ kind: 'unmarked' });
  });

  it('asks for nothing when the browser refuses the storage itself', async () => {
    vi.stubGlobal('window', {
      get sessionStorage(): Storage {
        throw new Error('blocked');
      },
    });
    expect(await attempt(async () => answer(201, { id: ID })).result).toEqual({ kind: 'unmarked' });
  });

  it('says a refusal, and drops the note: no Ree was made', async () => {
    const { log, result } = attempt(async () => answer(422, { error: 'limit', step: 2 }));
    expect(await result).toEqual({ kind: 'refused', code: 'limit' });
    expect(log.at(-1)).toBe('unmark');
    expect(hasMarker(me)).toBe(false);
  });

  it('keeps the note and sends nothing more after every result that is not known', async () => {
    for (const lost of [answer(0, { error: 'network' }), answer(0, { error: 'aborted' }), answer(408), answer(500), answer(504), answer(201, {}), answer(200, { id: 'x' })]) {
      const { log, result } = attempt(async () => lost);
      expect(await result).toEqual({ kind: 'unknown' });
      expect(log).toEqual(['save', 'mark', 'post (noted: true)']);
      expect(hasMarker(me)).toBe(true);
      forgetMarker();
    }
  });

  it('is still noted when the page goes away before the answer', async () => {
    const { log } = attempt(() => new Promise(() => undefined));
    await vi.waitFor(() => expect(log).toHaveLength(3));
    /* A reload: new code, the same tab. */
    vi.resetModules();
    const { hasMarker: afterReload } = await import('@/components/ree-create/marker');
    expect(afterReload(me)).toBe(true);
    expect(log.filter((step) => step.startsWith('post'))).toHaveLength(1);
  });
});

describe('the note', () => {
  it('holds the account and the attempt, and nothing that was typed', async () => {
    await attempt(async () => answer(500)).result;
    expect([...tab.items.values()].map((text) => JSON.parse(text))).toEqual([{ owner: me, attempt: 'a1' }]);
  });

  it('is never another account’s, and goes once one has looked', () => {
    writeMarker(me, 'a1');
    expect(hasMarker('owner-2')).toBe(false);
    expect(tab.items.size).toBe(0);
    expect(hasMarker(me)).toBe(false);
  });

  it('is cleared only by its own attempt', () => {
    writeMarker(me, 'a2');
    clearMarker(me, 'a1');
    clearMarker('owner-2', 'a2');
    expect(hasMarker(me)).toBe(true);
    clearMarker(me, 'a2');
    expect(hasMarker(me)).toBe(false);
  });

  it('counts when it cannot be read', () => {
    for (const broken of ['{', 'null', '{"owner":"owner-1"}', '[]']) {
      tab.items.set('re0:create-ree', broken);
      expect(hasMarker(me), broken).toBe(true);
    }
    tab.getItem = () => {
      throw new Error('blocked');
    };
    expect(hasMarker(me)).toBe(true);
  });

  it('goes on signing out', async () => {
    vi.resetModules();
    let submit: ((event: unknown) => void) | undefined;
    vi.stubGlobal('document', { addEventListener: (_type: string, listener: typeof submit) => (submit = listener) });
    const marker = await import('@/components/ree-create/marker');
    const form = (action: string) => ({ target: { getAttribute: () => action } });
    marker.writeMarker(me, 'a1');
    submit!(form('/api/elsewhere'));
    expect(marker.hasMarker(me)).toBe(true);
    submit!(form('/api/auth/logout'));
    expect(marker.hasMarker(me)).toBe(false);
  });
});

describe('two tabs of one browser', () => {
  /** Web Locks: a name is held by one at a time. */
  function locks(): LockManagerLike {
    const held = new Set<string>();
    return {
      request: async (name, _options, run) => {
        if (held.has(name)) return run(null);
        held.add(name);
        try {
          return await run({ name });
        } finally {
          held.delete(name);
        }
      },
    };
  }

  it('create one at a time for an account; the other sends nothing', async () => {
    const shared = locks();
    let finish!: (value: string) => void;
    const first = inOneTab(me, () => new Promise<string>((resolve) => (finish = resolve)), shared);
    const second = vi.fn(async () => 'second');
    expect(await inOneTab(me, second, shared)).toBe('busy');
    expect(second).not.toHaveBeenCalled();
    expect(await inOneTab('owner-2', async () => 'other account', shared)).toBe('other account');
    finish('first');
    expect(await first).toBe('first');
    expect(await inOneTab(me, second, shared)).toBe('second');
  });

  it('just creates where there are no Web Locks', async () => {
    expect(await inOneTab(me, async () => 'made', undefined)).toBe('made');
  });
});

describe('pressing create', () => {
  const server = (post: () => Promise<Answer> = async () => answer(201, { id: ID })) => {
    const sent: string[] = [];
    return {
      sent,
      save: async () => {
        sent.push('PUT');
        return answer(200, { draft: coerceDraft(oldDraft) });
      },
      post: async () => {
        sent.push('POST');
        return post();
      },
    };
  };

  it('sends one request however often it is pressed, then none', async () => {
    const press = createPress();
    const to = server();
    const create = () => press(() => attemptCreate(me, oldDraft, to, undefined));
    expect(await Promise.all([create(), create(), create()])).toEqual([{ kind: 'created', id: ID }, 'pressed', 'pressed']);
    expect(await create()).toBe('pressed');
    expect(to.sent).toEqual(['PUT', 'POST']);
  });

  it('says when another tab is creating, and sends nothing', async () => {
    const to = server();
    expect(await attemptCreate(me, oldDraft, to, { request: async (_name, _options, work) => work(null) })).toEqual({ kind: 'busy' });
    expect(to.sent).toEqual([]);
    expect(hasMarker(me)).toBe(false);
  });

  it('may be pressed again after a refusal or a failed save', async () => {
    const press = createPress();
    expect(await press(async () => ({ kind: 'refused', code: 'name' }))).toEqual({ kind: 'refused', code: 'name' });
    await expect(press(async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(await press(async () => ({ kind: 'unsaved' }))).toEqual({ kind: 'unsaved' });
    expect(await press(async () => ({ kind: 'created', id: ID }))).toEqual({ kind: 'created', id: ID });
    expect(await press(async () => ({ kind: 'unsaved' }))).toBe('pressed');
  });

  it('neither saves nor sends after an unknown result until its owner clears it', async () => {
    const first = server(async () => answer(0, { error: 'network' }));
    expect(await attemptCreate(me, oldDraft, first, undefined)).toEqual({ kind: 'unknown' });
    const second = server();
    expect(await attemptCreate(me, oldDraft, second, undefined)).toEqual({ kind: 'unknown' });
    expect(second.sent).toEqual([]);
    forgetMarker();
    expect(await attemptCreate(me, oldDraft, second, undefined)).toEqual({ kind: 'created', id: ID });
    expect(second.sent).toEqual(['PUT', 'POST']);
  });

  it('counts as saved only what came back the same', () => {
    expect(draftSaved(answer(200, { draft: JSON.parse(JSON.stringify(oldDraft)) }), oldDraft)).toBe(true);
    /* JSON has no NaN: an emptied fee is kept as 0, and that is not what was sent. */
    const emptied = { ...oldDraft, queryFee: Number.NaN };
    expect(draftSaved(answer(200, { draft: coerceDraft(JSON.parse(JSON.stringify(emptied))) }), emptied)).toBe(false);
  });
});

describe('a field this screen does not show', () => {
  it('is named by the refusal about it; the shown ones are not hidden', () => {
    expect(['description', 'length', 'limit', 'prompt', 'fee'].map(hiddenFieldFor)).toEqual(['description', 'tags', 'tags', 'prompt', 'fee']);
    expect(['name', 'category', 'samples', 'generic'].map(hiddenFieldFor)).toEqual([null, null, null, null]);
  });
});

describe('saving a step', () => {
  const stored = {
    name: 'Tides', description: 'High and low', avatarBlob: 'avatars/a/b.webp', color: 'sage', category: 'learning', tags: ['sea'],
    systemPrompt: 'Be brief.', sampleQuestions: ['Why?', 'When?'], isPublic: true, queryFee: 120,
  };
  const base = mainFormOf(stored);

  it('sends every main field, even when one was edited', () => {
    const sent = mergeForSave(base, { ...base, description: 'New' }, base);
    expect(Object.keys(sent).sort()).toEqual([...MAIN_FIELDS].sort());
    expect(sent).toEqual({ ...base, description: 'New' });
  });

  it('keeps what another page saved meanwhile, except what was edited here', () => {
    const latest = { ...base, name: 'Renamed elsewhere', queryFee: 50, isPublic: false };
    expect(mergeForSave(latest, { ...base, queryFee: 10 }, base)).toEqual({ ...latest, queryFee: 10 });
  });

  it('sends a field that was emptied here as empty', () => {
    expect(mergeForSave(base, { ...base, tags: [], description: '', avatarBlob: null }, base)).toMatchObject({ tags: [], description: '', avatarBlob: null, isPublic: true });
  });

  it('knows what changed, an emptied fee included', () => {
    expect(changedFields(base, base)).toEqual([]);
    expect(changedFields({ ...base, queryFee: Number.NaN, tags: ['sea', 'moon'] }, base)).toEqual(['tags', 'queryFee']);
  });

  const row = (over: Partial<Ree> = {}) => ({ ...stored, isPublished: false, moderatedAt: null, ...over }) as unknown as Ree;
  const got = (status: number, data: SaveAnswer['data'] = {}): SaveAnswer => ({ ok: status === 200, status, data });

  it('reads the Ree first, then sends all of it', async () => {
    const sent: unknown[] = [];
    const result = await saveRee({ ...base, description: 'New' }, base, {
      load: async () => got(200, { ree: row({ name: 'Renamed elsewhere' }) }),
      patch: async (fields) => {
        sent.push(fields);
        return got(200, { ree: row(fields as unknown as Partial<Ree>) });
      },
    });
    expect(result.kind).toBe('saved');
    expect(sent).toEqual([{ ...base, name: 'Renamed elsewhere', description: 'New' }]);
  });

  it('sends nothing without the latest Ree, or with an emptied fee', async () => {
    const patch = vi.fn(async () => got(200, { ree: row() }));
    const with_ = (load: SaveAnswer, form = base) => saveRee(form, base, { load: async () => load, patch });
    expect(await with_(got(0, { error: 'network' }))).toEqual({ kind: 'failed' });
    expect(await with_(got(500))).toEqual({ kind: 'failed' });
    expect(await with_(got(404))).toEqual({ kind: 'gone' });
    expect(await with_(got(200, { ree: row({ isPublished: true }) }))).toEqual({ kind: 'elsewhere' });
    expect(await with_(got(200, { ree: row({ moderatedAt: new Date() }) }))).toEqual({ kind: 'elsewhere' });
    expect(await with_(got(200, { ree: row() }), { ...base, queryFee: Number.NaN })).toEqual({ kind: 'refused', code: 'fee' });
    expect(patch).not.toHaveBeenCalled();
  });

  it('says which answers are certain', async () => {
    const after = (patched: SaveAnswer) => saveRee(base, base, { load: async () => got(200, { ree: row() }), patch: async () => patched });
    expect(await after(got(422, { error: 'samples' }))).toEqual({ kind: 'refused', code: 'samples' });
    expect(await after(got(404))).toEqual({ kind: 'gone' });
    for (const status of [0, 408, 500]) expect(await after(got(status))).toEqual({ kind: 'failed' });
  });

  it('shows one of the three steps', () => {
    expect(['1', '2', '3', '4', '0', '2.0', undefined, ['2', '3']].map(stepOf)).toEqual([1, 2, 3, 1, 1, 1, 1, 1]);
  });

  it('reads the step in the browser as the server would', () => {
    const steps = { '': 1, 'step=1': 1, 'step=2': 2, 'step=3': 3, 'step=4': 1, 'step=': 1, 'step=2&step=3': 1, 'ree=x&step=3': 3 };
    for (const [query, step] of Object.entries(steps)) expect(stepIn(new URLSearchParams(query)), query).toBe(step);
  });
});

/*
 * The first add before there is a Ree (first-add.ts, new-ree.tsx): what was
 * picked waits in the page and the name window opens; only 创建 makes the
 * Ree, once; then what was picked goes to it, once.
 */
describe('adding before the Ree exists', () => {
  const pdf = () => new File(['%PDF'], 'handbook.pdf', { type: 'application/pdf' });
  const link: Held['pane'] = { kind: 'page', links: 'https://example.com/a', site: '', repo: '', title: '', content: '' };

  /** The page as new-ree.tsx runs it: the window, what is held, and every request it sends. */
  function page(post: () => Promise<Answer> = async () => answer(201, { id: ID })) {
    const sent: string[] = [];
    const press = createPress();
    const state = { asking: null as 1 | 2 | null, held: NOTHING_HELD, url: null as string | null };
    const request = {
      save: async () => {
        sent.push('PUT');
        return answer(200, { draft: coerceDraft(oldDraft) });
      },
      post: async () => {
        sent.push('POST');
        return post();
      },
    };
    return {
      sent,
      state,
      /** The panel holds what was picked and asks for a name. */
      add(held: Held) {
        state.held = held;
        state.asking = 1;
      },
      cancel() {
        state.asking = null;
      },
      async create() {
        const result = await press(() => attemptCreate(me, oldDraft, request, undefined));
        if (result !== 'pressed' && result.kind === 'created') {
          handOver(result.id, state.held);
          state.url = afterCreate(result.id, state.asking ?? 1, state.held);
          state.asking = null;
        }
        if (result !== 'pressed' && result.kind === 'unknown') state.asking = null;
        return result;
      },
    };
  }
  afterEach(() => {
    const left = peekHandOver(ID);
    if (left) claimHandOver(ID, left);
  });

  it('holds the first add and asks for a name, sending nothing', () => {
    const p = page();
    p.add({ files: [pdf()], consent: false, pane: null });
    expect(p.state.asking).toBe(1);
    expect(holdsAny(p.state.held)).toBe(true);
    expect(p.sent).toEqual([]);
  });

  it('keeps what was picked when the window is closed, and makes nothing', () => {
    const p = page();
    const file = pdf();
    p.add({ files: [file], consent: true, pane: link });
    p.cancel();
    expect(p.state.asking).toBe(null);
    expect(p.state.held.files).toEqual([file]);
    expect(p.state.held.pane).toEqual(link);
    expect(p.sent).toEqual([]);
    expect(peekHandOver(ID)).toBe(null);
  });

  it('makes one Ree from 创建, then hands what was picked to its step 1, once', async () => {
    const p = page();
    const held: Held = { files: [pdf()], consent: true, pane: link };
    p.add(held);
    p.cancel();
    p.add(held);
    expect(await Promise.all([p.create(), p.create()])).toEqual([{ kind: 'created', id: ID }, 'pressed']);
    expect(p.sent).toEqual(['PUT', 'POST']);
    expect(p.state.url).toBe(`/rees/new?ree=${ID}&step=1`);
    /* The next page's panel, drawn and run twice as React does in development: it sends once. */
    const seen = peekHandOver(ID);
    expect(seen).toBe(held);
    expect(peekHandOver(ID)).toBe(held);
    expect(claimHandOver(ID, seen!)).toBe(true);
    expect(claimHandOver(ID, seen!)).toBe(false);
    expect(peekHandOver(ID)).toBe(null);
  });

  it('goes to step 2 from 下一步 only when nothing waits to be added', () => {
    expect(afterCreate(ID, 2, NOTHING_HELD)).toBe(`/rees/new?ree=${ID}&step=2`);
    expect(afterCreate(ID, 2, { files: [pdf()], consent: false, pane: null })).toBe(`/rees/new?ree=${ID}&step=1`);
    expect(afterCreate(ID, 1, NOTHING_HELD)).toBe(`/rees/new?ree=${ID}&step=1`);
    handOver(ID, NOTHING_HELD);
    expect(peekHandOver(ID)).toBe(null);
  });

  it('hands nothing over and sends nothing more when the answer is lost', async () => {
    const p = page(async () => answer(0, { error: 'network' }));
    const held: Held = { files: [pdf()], consent: false, pane: null };
    p.add(held);
    expect(await p.create()).toEqual({ kind: 'unknown' });
    expect(await p.create()).toEqual({ kind: 'unknown' });
    expect(p.sent).toEqual(['PUT', 'POST']);
    expect(p.state.held).toBe(held);
    expect(peekHandOver(ID)).toBe(null);
    forgetMarker();
  });
});
