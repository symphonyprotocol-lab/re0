/**
 * Drafts (components/ask/drafts.ts): whose they are, and whether they are
 * private, as people sign in and out and move between 首页, the post window
 * and a Ree's box -- which all keep them here. Session storage is one tab's,
 * so signing out in another tab leaves this one's as it was.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askDraftKey, forgetAskDrafts, HANDOFF, HANDOFF_DRAFT, handOffAsk, handoffLost, HOME_DRAFT, keepAskDraft, keepPublicAskDraft, readAskDraft, readPublicAskDraft, typedOnHome, windowDraft, windowVisibility, type AskDraft, type AskOwner } from '@/components/ask/drafts';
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

describe('a question passed to the post window', () => {
  const opens = (address: string, about = false) => windowDraft(new URLSearchParams(address), about);
  const blocked = () => {
    const fail = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('window', { sessionStorage: { getItem: fail, setItem: fail, removeItem: fail } });
  };

  it('opens only for one exact draft=handoff, and never names a key', () => {
    expect(opens(`compose=public&draft=${HANDOFF}`)).toEqual({ key: HANDOFF_DRAFT, ask: '', handoff: true });
    for (const other of ['draft=', 'draft=Handoff', 'draft=handoff+', 'draft=re0.ask:home', 'draft=re0.ask:handoff', 'draft=home', 'draft=handoff&draft=handoff', 'draft=handoff&draft=x', 'draft=x&draft=handoff']) {
      expect(opens(`compose=public&${other}`), other).toEqual({ key: HOME_DRAFT, ask: '', handoff: false });
      expect(opens(`compose=private&rees=a,b&${other}`, true), other).toEqual({ key: null, ask: '', handoff: false });
    }
  });

  it('goes before ask= and 首页’s draft, with its Rees, even with nothing kept', () => {
    keepAskDraft(HOME_DRAFT, 'account-a', draft('首页', 'private'));
    for (const address of ['draft=handoff&ask=old', 'ask=old&compose=private&rees=a,b,c&draft=handoff']) {
      const { key, ask } = opens(address, address.includes('rees'));
      expect([key, ask]).toEqual([HANDOFF_DRAFT, '']);
      expect(readAskDraft(key!, 'account-a')).toBeNull();
    }
    expect(handoffLost()).toBe(false);
    expect(readAskDraft(HOME_DRAFT, 'account-a')).toEqual(draft('首页', 'private'));
    /* Links made before keep working. */
    expect(opens('compose=public&ask=old')).toEqual({ key: null, ask: 'old', handoff: false });
    expect(opens('compose=private&rees=a,b&ask=old', true)).toEqual({ key: null, ask: 'old', handoff: false });
    expect(opens('compose=public')).toEqual({ key: HOME_DRAFT, ask: '', handoff: false });
  });

  it('is replaced whole by the next, and by an empty one', () => {
    handOffAsk('account-a', draft('第一个', 'public'));
    handOffAsk('account-a', draft('第二个', 'private'));
    expect(readAskDraft(HANDOFF_DRAFT, 'account-a')).toEqual(draft('第二个', 'private'));
    handOffAsk('account-a', draft('第三个', 'public'));
    expect(readAskDraft(HANDOFF_DRAFT, 'account-a')).toEqual(draft('第三个', 'public'));
    for (const visibility of ['public', 'private'] as const) {
      handOffAsk('account-a', draft('又一个', 'private'));
      handOffAsk('account-a', draft('  ', visibility));
      expect(store.has(HANDOFF_DRAFT)).toBe(false);
      expect(handoffLost()).toBe(false);
    }
  });

  it('stays private whatever the address says, until its author turns it', () => {
    handOffAsk('account-a', draft('私密', 'private'));
    /* Opened, reloaded, and gone back to: the same each time. */
    for (let time = 0; time < 3; time++) expect(windowVisibility('public', readAskDraft(HANDOFF_DRAFT, 'account-a'))).toBe('private');
    /* A public one is no reason to open 私密提问 as public, nor is one that is missing. */
    handOffAsk('account-a', draft('公开', 'public'));
    expect(windowVisibility('private', readAskDraft(HANDOFF_DRAFT, 'account-a'))).toBe('private');
    expect(windowVisibility('private', null)).toBe('private');
    /* The window's own switch saves it. */
    keepAskDraft(HANDOFF_DRAFT, 'account-a', draft('私密', 'public'));
    expect(windowVisibility('public', readAskDraft(HANDOFF_DRAFT, 'account-a'))).toBe('public');
  });

  it('is its owner’s: a visitor’s comes back after signing in, another account’s never does', () => {
    handOffAsk(null, draft('登录前', 'private'));
    expect(readAskDraft(HANDOFF_DRAFT, 'account-a')).toEqual(draft('登录前', 'private'));
    /* Another account, without a reload. */
    expect(readAskDraft(HANDOFF_DRAFT, 'account-b')).toBeNull();
    expect(store.has(HANDOFF_DRAFT)).toBe(false);
    expect(handoffLost()).toBe(false);
    handOffAsk('account-a', draft('x'));
    expect(readAskDraft(HANDOFF_DRAFT, null)).toBeNull();
    /* What is not a draft is dropped, and the box opens empty. */
    for (const raw of ['not json', 'null', JSON.stringify(draft())]) {
      store.set(HANDOFF_DRAFT, raw);
      expect(readAskDraft(HANDOFF_DRAFT, 'account-a'), raw).toBeNull();
    }
  });

  it('is never in 首页’s box or a Ree’s, and goes when it is sent or its owner signs out', () => {
    keepAskDraft(HOME_DRAFT, 'account-a', draft('首页', 'private'));
    handOffAsk('account-a', draft('带过来的'));
    expect(readAskDraft(HOME_DRAFT, 'account-a')).toEqual(draft('首页', 'private'));
    expect(readAskDraft(askDraftKey('handoff'), 'account-a')).toBeNull();
    /* Sending it is keeping nothing. */
    keepAskDraft(HANDOFF_DRAFT, 'account-a', null);
    expect(readAskDraft(HANDOFF_DRAFT, 'account-a')).toBeNull();
    expect(readAskDraft(HOME_DRAFT, 'account-a')).toEqual(draft('首页', 'private'));
    handOffAsk('account-a', draft('带过来的'));
    forgetAskDrafts();
    expect(store.size).toBe(0);
  });

  it('is said to be missing only when this tab could not keep it', () => {
    expect(handoffLost()).toBe(false);
    expect(store.size).toBe(0);
    handOffAsk('account-a', draft('长'.repeat(POST_QUESTION_MAX + 500)));
    expect(handoffLost()).toBe(false);
    /* Full: the one before it is gone, so it cannot open in its place. */
    handOffAsk('account-a', draft('前一个'));
    const full = { getItem: (key: string) => store.get(key) ?? null, removeItem: (key: string) => void store.delete(key), setItem: () => { throw new Error('full'); } };
    vi.stubGlobal('window', { sessionStorage: full });
    handOffAsk('account-a', draft('放不下'));
    expect(readAskDraft(HANDOFF_DRAFT, 'account-a')).toBeNull();
    expect(handoffLost()).toBe(true);
    /* A visitor's too, over one an account left: it does not come back after signing in. */
    vi.stubGlobal('window', { sessionStorage: { ...full, setItem: (key: string, value: string) => void store.set(key, value) } });
    handOffAsk('account-a', draft('账号的'));
    vi.stubGlobal('window', { sessionStorage: full });
    handOffAsk(null, draft('放不下'));
    expect(readAskDraft(HANDOFF_DRAFT, 'account-a')).toBeNull();
    expect(handoffLost()).toBe(true);
    blocked();
    expect(() => handOffAsk(null, draft())).not.toThrow();
    expect(readAskDraft(HANDOFF_DRAFT, null)).toBeNull();
    expect(handoffLost()).toBe(true);
  });

  it('is said once, then not for the next one that is kept', () => {
    const working = window;
    blocked();
    handOffAsk('account-a', draft());
    vi.stubGlobal('window', working);
    expect(handoffLost()).toBe(true);
    handOffAsk('account-a', draft());
    expect(handoffLost()).toBe(false);
    keepAskDraft(HANDOFF_DRAFT, 'account-a', null);
    expect(handoffLost()).toBe(false);
  });
});

describe('首页’s Enter and 发送', () => {
  const me = 'account-a';
  const enter = { key: 'Enter', keyCode: 13, metaKey: false, ctrlKey: false, shiftKey: false, nativeEvent: {} };

  /**
   * 首页's box on `/zh?from=mail`, as home-ask.tsx runs it: one draft, put
   * back from this tab. Its preview could not look (`failed`), so 发送
   * searches where it would otherwise ask: what it asks, and when, is
   * tests/unit/ask-send-now.test.ts.
   */
  function box(owner: AskOwner = me) {
    let now: AskDraft = readAskDraft(HOME_DRAFT, owner) ?? draft('');
    const save = (next: AskDraft) => {
      now = next;
      keepAskDraft(HOME_DRAFT, owner, next);
    };
    const send = () => homeSend({ draft: now, owner, pathname: '/zh', params: 'from=mail', matched: 'failed' });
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

describe('the share page’s box, which only asks in public', () => {
  it('puts back a public draft and leaves a private one (the Ree page’s, same key) as it was', () => {
    keepAskDraft(REE, null, draft('公开的'));
    expect(readPublicAskDraft(REE, null)).toEqual(draft('公开的'));
    keepAskDraft(REE, null, draft('私密的', 'private'));
    expect(readPublicAskDraft(REE, null)).toBeNull();
    keepPublicAskDraft(REE, null, '在分享页打的字');
    keepPublicAskDraft(REE, null, '');
    expect(readAskDraft(REE, null)).toEqual(draft('私密的', 'private'));
  });

  it('keeps its own text as public, and drops it once emptied', () => {
    keepPublicAskDraft(REE, null, '在分享页打的字');
    expect(readAskDraft(REE, null)).toEqual(draft('在分享页打的字'));
    keepPublicAskDraft(REE, null, '');
    expect(store.has(REE)).toBe(false);
  });
});
