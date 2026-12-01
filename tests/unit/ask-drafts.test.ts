/**
 * Drafts (components/ask/drafts.ts): whose they are, and whether they are
 * private, as people sign in and out and move between 首页, the post window
 * and a Ree's box -- which all keep them here. Session storage is one tab's,
 * so signing out in another tab leaves this one's as it was.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askDraftKey, forgetAskDrafts, hasPrivateDraft, HOME_DRAFT, keepAskDraft, readAskDraft, typedOnHome, windowVisibility, type AskDraft, type AskOwner } from '@/components/ask/drafts';
import { homeSearchHref, homeSend, previewRequest } from '@/components/ask/flow';
import { POST_QUESTION_MAX } from '@/lib/domain/post';
import { isEnterKey } from '@/lib/client/ime';

const store = new Map<string, string>();
const REE = askDraftKey('tides');
const draft = (text = '没发出去的问题', visibility: 'public' | 'private' = 'public') => ({ text, visibility });

beforeEach(() => {
  store.clear();
  const sessionStorage = new Proxy(
    { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) },
    { ownKeys: () => [...store.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) },
  );
  vi.stubGlobal('window', { sessionStorage });
});
afterEach(() => vi.unstubAllGlobals());

describe('whether a draft is private', () => {
  it('is told for anyone’s draft, with words or without, and changes nothing stored', () => {
    for (const owner of [null, 'account-a', 'account-b']) {
      for (const [kept, expected] of [[draft('x', 'private'), true], [draft('', 'private'), true], [draft('x', 'public'), false]] as const) {
        store.clear();
        keepAskDraft(REE, owner, kept);
        const raw = store.get(REE);
        expect(raw).toBeDefined();
        expect(hasPrivateDraft(REE), `${owner} ${kept.visibility}`).toBe(expected);
        expect(hasPrivateDraft(REE)).toBe(expected);
        expect([...store]).toEqual([[REE, raw]]);
      }
    }
  });

  it('is no for no draft, one that cannot be read and an old one with no owner, which it leaves for reading to drop', () => {
    expect(hasPrivateDraft(REE)).toBe(false);
    expect(store.size).toBe(0);
    for (const raw of ['{broken', 'null', '[]', '""', JSON.stringify({ visibility: 'private', owner: null }), JSON.stringify({ text: 'x', visibility: 'private' }), JSON.stringify({ text: 'x', visibility: 'private', owner: '' })]) {
      store.set(REE, raw);
      expect(hasPrivateDraft(REE), raw).toBe(false);
      expect(store.get(REE), raw).toBe(raw);
      expect(readAskDraft(REE, null), raw).toBeNull();
      expect(store.has(REE), raw).toBe(false);
    }
  });

  it('is no when storage is blocked, and about its own key only', () => {
    keepAskDraft(HOME_DRAFT, null, draft('x', 'private'));
    expect(hasPrivateDraft(REE)).toBe(false);
    expect(hasPrivateDraft(HOME_DRAFT)).toBe(true);
    vi.stubGlobal('window', {
      get sessionStorage() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    expect(hasPrivateDraft(HOME_DRAFT)).toBe(false);
  });
});

describe('whose a draft is', () => {
  it('is put back for whoever typed it, as it was', () => {
    for (const viewer of ['account-a', null]) {
      keepAskDraft(REE, viewer, draft('x', 'private'));
      expect(readAskDraft(REE, viewer)).toEqual(draft('x', 'private'));
    }
  });

  it('typed before signing in, it is theirs after: nobody later gets it', () => {
    keepAskDraft(HOME_DRAFT, null, draft());
    expect(readAskDraft(HOME_DRAFT, 'account-a')).toEqual(draft());
    expect(JSON.parse(store.get(HOME_DRAFT)!)).toEqual({ ...draft(), owner: 'account-a' });
    /* Signed out in another tab: this one is a visitor's now. */
    expect(readAskDraft(HOME_DRAFT, null)).toBeNull();
    expect(readAskDraft(HOME_DRAFT, 'account-b')).toBeNull();
  });

  it('a session that ended: hidden from the visitor, back for the same account', () => {
    keepAskDraft(HOME_DRAFT, 'account-a', draft());
    expect(readAskDraft(HOME_DRAFT, null)).toBeNull();
    /* An empty box that is only shown, or emptied, does not take it away. */
    keepAskDraft(HOME_DRAFT, null, draft(''));
    expect(readAskDraft(HOME_DRAFT, 'account-a')).toEqual(draft());
  });

  it('another account never sees it, and it is gone', () => {
    for (const key of [HOME_DRAFT, REE]) {
      keepAskDraft(key, 'account-a', draft());
      expect(readAskDraft(key, 'account-b')).toBeNull();
      expect(store.has(key)).toBe(false);
      expect(readAskDraft(key, 'account-a')).toBeNull();
    }
  });

  it('a visitor who types over a hidden one replaces it', () => {
    keepAskDraft(HOME_DRAFT, 'account-a', draft('a'));
    keepAskDraft(HOME_DRAFT, null, draft('visitor'));
    expect(readAskDraft(HOME_DRAFT, 'account-a')).toEqual(draft('visitor'));
  });

  it('with no known owner, or not a draft at all, it is dropped for anyone', () => {
    for (const raw of [JSON.stringify(draft()), JSON.stringify({ ...draft(), owner: undefined }), JSON.stringify({ ...draft(), owner: 7 }), JSON.stringify({ ...draft(), owner: '' }), JSON.stringify({ owner: 'account-a' }), 'null', 'not json']) {
      for (const viewer of ['account-a', null]) {
        store.set(HOME_DRAFT, raw);
        expect(readAskDraft(HOME_DRAFT, viewer), raw).toBeNull();
        expect(store.has(HOME_DRAFT), raw).toBe(false);
      }
    }
  });

  it('keeps an id, never more about its owner', () => {
    keepAskDraft(HOME_DRAFT, 'account-a', { ...draft(), name: 'Sample', email: 'sample@example.test' } as never);
    expect(Object.keys(JSON.parse(store.get(HOME_DRAFT)!) as object).sort()).toEqual(['owner', 'text', 'visibility']);
  });

  it('signing out takes all of them, and nothing else in the tab', () => {
    keepAskDraft(HOME_DRAFT, 'account-a', draft());
    keepAskDraft(REE, null, draft('b', 'private'));
    store.set('re0-locale-reload', 'kept');
    forgetAskDrafts();
    expect([...store.keys()]).toEqual(['re0-locale-reload']);
  });

  it('is only read and written here, so every box checks the owner', () => {
    const root = join(__dirname, '../..');
    const files = ['components/ask', 'components/home', 'components/posts', 'components/share', 'components/shell'].flatMap((dir) => readdirSync(join(root, dir)).filter((name) => /\.tsx?$/.test(name)).map((name) => `${dir}/${name}`));
    const direct = files.filter((file) => file !== 'components/ask/drafts.ts' && /sessionStorage\s*\.?\s*(get|set)Item|['"`]re0\.ask/.test(readFileSync(join(root, file), 'utf8')) && !file.endsWith('locale-boundary.tsx'));
    expect(direct).toEqual([]);
  });

  it('cuts what is put back to what the box takes, and does without storage that is blocked', () => {
    store.set(HOME_DRAFT, JSON.stringify({ text: 'x'.repeat(9_999), visibility: 'nobody', owner: null }));
    expect(readAskDraft(HOME_DRAFT, null)).toEqual(draft('x'.repeat(POST_QUESTION_MAX + 50)));
    vi.stubGlobal('window', { get sessionStorage() { throw new Error('blocked'); } });
    keepAskDraft(HOME_DRAFT, null, draft());
    expect(readAskDraft(HOME_DRAFT, null)).toBeNull();
    expect(() => forgetAskDrafts()).not.toThrow();
  });

  it('a Ree’s can never be 首页’s', () => {
    expect(askDraftKey('home')).not.toBe(HOME_DRAFT);
  });
});

describe('a private draft', () => {
  const me = 'account-a';
  /** 首页's box: what typing in it does, from what it put back. */
  const typeOnHome = (text: string) => keepAskDraft(HOME_DRAFT, me, typedOnHome(readAskDraft(HOME_DRAFT, me)?.visibility ?? 'public', text));
  /** The window opening from `?compose=…`. */
  const opens = (asked: 'public' | 'private') => windowVisibility(asked, readAskDraft(HOME_DRAFT, me));

  it('typed in 私下问 and closed, opens as private from the header, and after editing it on 首页', () => {
    keepAskDraft(HOME_DRAFT, me, draft('a thought', 'private'));
    expect(opens('public')).toBe('private');
    typeOnHome('a longer thought');
    expect(readAskDraft(HOME_DRAFT, me)).toEqual(draft('a longer thought', 'private'));
    expect(opens('public')).toBe('private');
  });

  it('is public only once its author says so: 公开问, or an emptied box', () => {
    keepAskDraft(HOME_DRAFT, me, draft('a thought', 'private'));
    /* 公开问 saves it as public, then opens the window. */
    keepAskDraft(HOME_DRAFT, me, draft('a thought', 'public'));
    expect(opens('public')).toBe('public');

    keepAskDraft(HOME_DRAFT, me, draft('a thought', 'private'));
    typeOnHome('');
    expect(store.has(HOME_DRAFT)).toBe(false);
    expect(opens('public')).toBe('public');
    expect(typedOnHome(typedOnHome('private', ' ').visibility, 'something new')).toEqual(draft('something new', 'public'));
  });

  it('emptied in the window, it is forgotten; a Ree’s box still remembers 私密', () => {
    keepAskDraft(HOME_DRAFT, me, draft('a thought', 'private'));
    keepAskDraft(HOME_DRAFT, me, draft('', 'private'));
    expect(store.has(HOME_DRAFT)).toBe(false);
    keepAskDraft(REE, me, draft('', 'private'));
    expect(readAskDraft(REE, me)).toEqual(draft('', 'private'));
  });

  it('a public draft never turns 私密提问 public', () => {
    keepAskDraft(HOME_DRAFT, me, draft('anything', 'public'));
    expect(opens('private')).toBe('private');
    expect(opens('public')).toBe('public');
    expect(windowVisibility('private', null)).toBe('private');
  });
});

describe('首页’s Enter and 发送', () => {
  const me = 'account-a';
  const enter = { key: 'Enter', keyCode: 13, metaKey: false, ctrlKey: false, shiftKey: false, nativeEvent: {} };

  /** 首页's box on `/zh?from=mail`, as home-ask.tsx runs it: one draft, put back from this tab. */
  function box(owner: AskOwner = me) {
    let now: AskDraft = readAskDraft(HOME_DRAFT, owner) ?? draft('');
    const save = (next: AskDraft) => {
      now = next;
      keepAskDraft(HOME_DRAFT, owner, next);
    };
    const send = () => homeSend({ draft: now, owner, pathname: '/zh', params: 'from=mail' });
    return {
      type: (text: string) => save(typedOnHome(now.visibility, text)),
      choose: (visibility: 'public' | 'private') => save({ text: now.text, visibility }),
      send,
      key: (event: typeof enter) => (isEnterKey(event) ? send() : 'not a press'),
      /** 在 Explore 看全部, for what the preview looked up. */
      seeAll: (text: string) => homeSearchHref({ ...now, text }),
    };
  }
  const privateWindow = { to: 'window', href: '/zh?from=mail&compose=private' };

  it('search for a public draft, and do nothing with an empty one', () => {
    const home = box();
    expect(home.send()).toBeNull();
    home.type('  \n');
    expect(home.key(enter)).toBeNull();
    home.type(' 番茄 & tomatoes ');
    expect(home.send()).toEqual({ to: 'search', href: '/explore?q=%E7%95%AA%E8%8C%84+%26+tomatoes' });
    expect(home.key(enter)).toEqual(home.send());
    expect(home.seeAll('tomatoes')).toBe('/explore?q=tomatoes');
  });

  it('open the private window for a private draft, with the text only in this tab', () => {
    box().type('a thought');
    box().choose('private');
    /* The window closed, or the page was opened again. */
    const home = box();
    expect(home.key(enter)).toEqual(privateWindow);
    expect(home.send()).toEqual(privateWindow);
    expect(home.seeAll('a thought')).toBeNull();
    expect(home.seeAll('a')).toBeNull();
    /* The window has the same question, as private. The preview's address has none of it. */
    const kept = readAskDraft(HOME_DRAFT, me);
    expect(kept).toEqual(draft('a thought', 'private'));
    expect(windowVisibility('private', kept)).toBe('private');
    expect(previewRequest('a thought').url).toBe('/api/home/matches');
  });

  it('still do after it is edited, and after the page is opened again', () => {
    keepAskDraft(HOME_DRAFT, me, draft('a thought', 'private'));
    const home = box();
    home.type('a longer thought');
    expect(home.send()).toEqual(privateWindow);
    expect(box().key(enter)).toEqual(privateWindow);
    expect(readAskDraft(HOME_DRAFT, me)).toEqual(draft('a longer thought', 'private'));
  });

  it('search again once it is public: 公开问, or public in the window', () => {
    keepAskDraft(HOME_DRAFT, me, draft('a thought', 'private'));
    const home = box();
    home.choose('public');
    expect(home.send()).toEqual({ to: 'search', href: '/explore?q=a+thought' });
    expect(home.seeAll('a thought')).toBe('/explore?q=a+thought');

    keepAskDraft(HOME_DRAFT, me, draft('a thought', 'private'));
    /* What the window keeps when it is switched; the box reads it as the window closes. */
    keepAskDraft(HOME_DRAFT, me, draft('a thought', 'public'));
    expect(box().key(enter)).toEqual({ to: 'search', href: '/explore?q=a+thought' });
  });

  it('search again after the box is emptied', () => {
    keepAskDraft(HOME_DRAFT, me, draft('a thought', 'private'));
    const home = box();
    home.type('');
    expect(home.send()).toBeNull();
    home.type('tides');
    expect(home.send()).toEqual({ to: 'search', href: '/explore?q=tides' });
  });

  it('know nothing of another account’s', () => {
    keepAskDraft(HOME_DRAFT, me, draft('a thought', 'private'));
    const other = box('account-b');
    expect(other.send()).toBeNull();
    other.type('tides');
    expect(other.send()).toEqual({ to: 'search', href: '/explore?q=tides' });
  });

  it('leave an input method’s Enter, and Shift+Enter, to the box', () => {
    keepAskDraft(HOME_DRAFT, me, draft('a thought', 'private'));
    const home = box();
    for (const event of [{ ...enter, nativeEvent: { isComposing: true } }, { ...enter, keyCode: 229 }, { ...enter, shiftKey: true }]) expect(home.key(event)).toBe('not a press');
    expect(home.key(enter)).toEqual(privateWindow);
  });

  it('take a visitor with a private draft to sign in, and it is there after', () => {
    keepAskDraft(HOME_DRAFT, null, draft('a thought', 'private'));
    const visitor = box(null);
    expect(visitor.key(enter)).toEqual({ to: 'login', href: '/login?returnTo=%2F' });
    expect(visitor.seeAll('a thought')).toBeNull();
    expect(readAskDraft(HOME_DRAFT, null)).toEqual(draft('a thought', 'private'));
    expect(box().send()).toEqual(privateWindow);
    expect(readAskDraft(HOME_DRAFT, me)).toEqual(draft('a thought', 'private'));
  });
});
