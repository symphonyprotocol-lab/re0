/**
 * The visitor box on a share page uses only public drafts. These run what a
 * visitor does through the functions the box uses (visitor-draft.ts and its
 * send, visitor-ask-flow.ts), the real drafts (components/ask/drafts.ts)
 * and a tab's storage. Only the server's replies are made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askDraftKey, HOME_DRAFT, keepAskDraft, readAskDraft } from '@/components/ask/drafts';
import { sendVisitorAsk } from '@/components/posts/visitor-ask-flow';
import { keepVisitorText, visitorText } from '@/components/share/visitor-draft';
import { messages, type Locale } from '@/i18n';

const key = askDraftKey('tax');
let kept: Map<string, string>;
const writes = vi.fn();

beforeEach(() => {
  kept = new Map();
  writes.mockClear();
  vi.stubGlobal('window', {
    sessionStorage: {
      getItem: (name: string) => kept.get(name) ?? null,
      setItem: (name: string, value: string) => void (writes(name), kept.set(name, value)),
      removeItem: (name: string) => void (writes(name), kept.delete(name)),
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

/** The box as its component wires it: text in memory, and every change kept through visitor-draft.ts. */
function openBox(locale: Locale = 'zh') {
  let text = visitorText(key);
  const change = (value: string) => {
    text = value;
    keepVisitorText(key, value);
  };
  return {
    text: () => text,
    type: change,
    example: (question: string) => change(question),
    send: async (request: ReturnType<typeof reply>) => {
      const sent = await sendVisitorAsk({ t: messages(locale), locale, slug: 'tax', question: text, fingerprint: async () => 'f'.repeat(64), request: request as unknown as typeof fetch });
      if (sent.outcome === 'sent') change('');
      return sent;
    },
  };
}

/** Everything a visitor can do in the box, with what is stored checked after each step. */
async function useEverything(unchanged: () => void) {
  let box = openBox();
  expect(box.text()).toBe('');
  unchanged();
  box.type('公开的问题');
  unchanged();
  expect((await box.send(reply(429, { error: 'visitor_limit' }))).outcome).toBe('refused');
  unchanged();
  expect((await box.send(vi.fn(async () => Promise.reject(new TypeError('offline')))as never)).outcome).toBe('failed');
  unchanged();
  expect(box.text()).toBe('公开的问题');
  box.type('');
  unchanged();
  box.example('怎么申报？');
  unchanged();
  const sending = reply(201, { id: 'p1' });
  expect((await box.send(sending)).outcome).toBe('sent');
  /* Only what is in the box is sent. */
  expect(JSON.parse(String((sending.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ question: '怎么申报？', fingerprint: 'f'.repeat(64), lang: 'zh' });
  expect(box.text()).toBe('');
  unchanged();
  /* Another language, and coming back to the page. */
  box = openBox('en');
  expect(box.text()).toBe('');
  box.type('A public question');
  unchanged();
  expect(openBox().text()).toBe('');
  unchanged();
}

describe('the visitor box', () => {
  for (const [name, owner] of [['the visitor’s own', null], ['an account’s', 'account-a']] as const) {
    for (const words of ['只给我看的问题', '']) {
      it(`leaves ${name} private draft${words ? '' : ' with nothing typed'} byte for byte as it is, whatever is done in the box`, async () => {
        keepAskDraft(key, owner, { text: words, visibility: 'private' });
        const before = kept.get(key);
        expect(before).toBeDefined();
        writes.mockClear();
        await useEverything(() => {
          expect(kept.get(key)).toBe(before);
          expect(kept.size).toBe(1);
          expect(writes).not.toHaveBeenCalled();
        });
      });
    }

    it(`leaves ${name} private draft alone when it is saved while the box is open`, async () => {
      const box = openBox();
      box.type('公开的问题');
      keepAskDraft(key, owner, { text: '后来写的', visibility: 'private' });
      const before = kept.get(key);
      box.type('公开的问题，改过');
      box.example('怎么申报？');
      expect((await box.send(reply(201, { id: 'p1' }))).outcome).toBe('sent');
      box.type('');
      expect(kept.get(key)).toBe(before);
    });
  }

  it('gives the private draft back as private after the same visitor signs in, and sends nothing', async () => {
    keepAskDraft(key, null, { text: '只给我看的问题', visibility: 'private' });
    const request = reply(201, { id: 'p1' });
    const box = openBox();
    box.type('公开的问题');
    expect(readAskDraft(key, 'account-a')).toEqual({ text: '只给我看的问题', visibility: 'private' });
    /* And only to them. */
    expect(readAskDraft(key, null)).toBeNull();
    expect(readAskDraft(key, 'account-b')).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('gives an account its private draft back unchanged after a visitor, once its session ended, typed and sent', async () => {
    keepAskDraft(key, 'account-a', { text: '账号的问题', visibility: 'private' });
    const before = kept.get(key);
    const box = openBox();
    box.type('访客的问题');
    expect((await box.send(reply(201, { id: 'p1' }))).outcome).toBe('sent');
    expect(kept.get(key)).toBe(before);
    expect(readAskDraft(key, 'account-a')).toEqual({ text: '账号的问题', visibility: 'private' });
    expect(kept.get(key)).toBe(before);
  });

  it('keeps a public draft as before: filled in, saved while typing, kept after a refusal, cleared once sent', async () => {
    keepAskDraft(key, null, { text: '上次写的', visibility: 'public' });
    const box = openBox();
    expect(box.text()).toBe('上次写的');
    box.type('改过的');
    expect(openBox().text()).toBe('改过的');
    await box.send(reply(429, { error: 'capacity' }));
    expect(readAskDraft(key, null)).toEqual({ text: '改过的', visibility: 'public' });
    expect((await box.send(reply(201, { id: 'p1' }))).outcome).toBe('sent');
    expect(kept.has(key)).toBe(false);
    /* Signing in keeps it too. */
    box.type('登录前写的');
    expect(readAskDraft(key, 'account-a')).toEqual({ text: '登录前写的', visibility: 'public' });
  });

  it('starts with nothing kept: saves what is typed, and nothing once it is emptied', () => {
    const box = openBox();
    expect(box.text()).toBe('');
    box.type('新的问题');
    expect(readAskDraft(key, null)).toEqual({ text: '新的问题', visibility: 'public' });
    box.type('');
    expect(kept.size).toBe(0);
  });

  it('never shows an account’s public draft, and emptying the box leaves it there', () => {
    keepAskDraft(key, 'account-a', { text: '账号的公开问题', visibility: 'public' });
    const before = kept.get(key);
    const box = openBox();
    expect(box.text()).toBe('');
    box.type('');
    expect(kept.get(key)).toBe(before);
  });

  it('drops an old draft with no owner, and one that cannot be read, and then works as with none', () => {
    for (const raw of [JSON.stringify({ text: '旧的', visibility: 'public' }), JSON.stringify({ text: '旧的', visibility: 'private' }), '{broken', 'null', '[]']) {
      kept.set(key, raw);
      const box = openBox();
      expect(box.text(), raw).toBe('');
      expect(kept.has(key), raw).toBe(false);
      box.type('新的问题');
      expect(readAskDraft(key, null), raw).toEqual({ text: '新的问题', visibility: 'public' });
      kept.clear();
    }
  });

  it('works without storage, keeping the text in the box', async () => {
    const blocked = () => {
      throw new DOMException('blocked', 'SecurityError');
    };
    vi.stubGlobal('window', { get sessionStorage() { return blocked(); } });
    const box = openBox();
    box.type('公开的问题');
    expect(box.text()).toBe('公开的问题');
    expect((await box.send(reply(201, { id: 'p1' }))).outcome).toBe('sent');
    expect(box.text()).toBe('');
  });

  it('uses only its own Ree’s draft', () => {
    keepAskDraft(HOME_DRAFT, null, { text: '首页的', visibility: 'public' });
    keepAskDraft(askDraftKey('other'), null, { text: '另一个 Ree 的', visibility: 'public' });
    const others = [...kept];
    const box = openBox();
    expect(box.text()).toBe('');
    box.type('公开的问题');
    box.type('');
    expect([...kept]).toEqual(others);
  });
});
