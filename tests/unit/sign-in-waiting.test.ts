/**
 * What the sign-in card says is waiting (components/login): found from the
 * address the visitor goes back to, read from this tab, shown only to whom
 * it belongs, and still there after signing in.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askDraftKey, HANDOFF_DRAFT, HOME_DRAFT, keepAskDraft, readAskDraft } from '@/components/ask/drafts';
import { HOME_LOGIN } from '@/components/ask/flow';
import { waitingAt } from '@/components/login/waiting';
import { safeReturnTo } from '@/lib/domain/auth';
import { GET as redeem } from '@/app/redeem/route';
import { NextRequest } from 'next/server';
import { AskDialog } from '@/components/ask/ask-dialog';
import { roundtableHref } from '@/components/discover/roundtable-entry';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';

/* The post window as it is, up to its box: only which draft it would use is looked at. */
const win = vi.hoisted(() => ({ query: '', draftKey: undefined as string | null | undefined }));
vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(win.query) }));
vi.mock('next/dynamic', () => ({
  default: () => (props: { draftKey?: string | null }) => {
    win.draftKey = props.draftKey;
    return null;
  },
}));

/** The draft the post window puts back at this query: undefined when it does not open, null when it opens on something else. */
function windowDraft(query: string): string | null | undefined {
  win.query = query;
  win.draftKey = undefined;
  renderToStaticMarkup(createElement(I18nProvider, { locale: 'zh', t: messages('zh'), children: createElement(AskDialog, { owner: 'a' }) }));
  return win.draftKey;
}

function tab() {
  const kept = new Map<string, string>();
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
}

beforeEach(() => {
  vi.stubGlobal('window', { sessionStorage: tab() });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const at = (href: string) => waitingAt(safeReturnTo(new URL(href, 'https://re0.io').searchParams.get('returnTo')));

describe('what waits for a visitor after signing in', () => {
  it('finds the question typed on 首页, keeps it through signing in, and lets only that account have it', () => {
    keepAskDraft(HOME_DRAFT, null, { text: '试用期最长多久？', visibility: 'private' });
    const waiting = at(HOME_LOGIN);
    expect(waiting).toEqual({ kind: 'draft', key: HOME_DRAFT });
    /* Looking at it on the card changes nothing: it is still the visitor's. */
    expect(readAskDraft(HOME_DRAFT, null)).toEqual({ text: '试用期最长多久？', visibility: 'private' });
    expect(readAskDraft(HOME_DRAFT, 'a')).toEqual({ text: '试用期最长多久？', visibility: 'private' });
    expect(readAskDraft(HOME_DRAFT, null)).toBeNull();
    expect(readAskDraft(HOME_DRAFT, 'b')).toBeNull();
  });

  it('finds a Ree’s question from its page and its share page, in either language', () => {
    keepAskDraft(askDraftKey('hdb-guide'), null, { text: '怎么申请？', visibility: 'public' });
    for (const back of ['/s/hdb-guide#ask', '/r/hdb-guide', '/r/hdb-guide?tab=intro#ask', '/en/r/hdb-guide']) {
      const waiting = at(`/login?returnTo=${encodeURIComponent(back)}`);
      expect(waiting, back).toEqual({ kind: 'draft', key: askDraftKey('hdb-guide') });
    }
    expect(at(`/login?returnTo=${encodeURIComponent('/r/other')}`)).toEqual({ kind: 'draft', key: askDraftKey('other') });
    expect(readAskDraft(askDraftKey('other'), null)).toBeNull();
  });

  it('finds the post window’s question over any page', () => {
    expect(at(`/login?returnTo=${encodeURIComponent('/explore?compose=public')}`)).toEqual({ kind: 'draft', key: HOME_DRAFT });
    expect(at(`/login?returnTo=${encodeURIComponent('/en?compose=private')}`)).toEqual({ kind: 'draft', key: HOME_DRAFT });
  });

  it('never shows a visitor an account’s question, and 不用了 drops only the visitor’s', () => {
    keepAskDraft(HOME_DRAFT, 'a', { text: '账号的问题', visibility: 'private' });
    expect(readAskDraft(HOME_DRAFT, null)).toBeNull();
    keepAskDraft(HOME_DRAFT, null, null);
    expect(readAskDraft(HOME_DRAFT, 'a')?.text).toBe('账号的问题');

    keepAskDraft(askDraftKey('x'), null, { text: '访客的问题', visibility: 'public' });
    keepAskDraft(askDraftKey('x'), null, null);
    expect(readAskDraft(askDraftKey('x'), null)).toBeNull();
    expect(readAskDraft(askDraftKey('x'), 'a')).toBeNull();
  });

  it('shows the code of a redeem link, as the balance page will get it', () => {
    const target = new URL(redeem(new NextRequest('https://re0.io/redeem?code=SPRING-2026')).headers.get('location')!);
    /* The middleware and the workspace layout send the path and query on; the hash stays in the browser. */
    expect(at(`/login?returnTo=${encodeURIComponent(target.pathname + target.search)}`)).toEqual({ kind: 'redeem', code: 'SPRING-2026' });
  });

  it('shows nothing for anywhere else, or for an address it would not go back to', () => {
    for (const back of ['/rees', '/rees/new', '/checkout?kind=pack&quantity=2', '/settings?tab=balance', '/settings?tab=api&code=ABC', '/settings?tab=balance&code=%3Cb%3E', '/r/a/b', '/r/%E0%A4%A', '/p/1', '//evil.example/', 'https://evil.example/?compose=public', '']) {
      expect(at(`/login?returnTo=${encodeURIComponent(back)}`), back).toBeNull();
    }
    expect(at('/login')).toBeNull();
  });

  it('follows the post window exactly: the draft it would put back, or nothing', () => {
    const values = ['', 'x', ' '];
    const queries = ['compose=public', 'compose=private', 'compose=', 'compose=x', 'compose=PUBLIC', 'compose=public&compose=x', 'compose=x&compose=public', 'compose=public&name=x&qa=y', 'compose=public&rees=,', 'compose=public&ree=&ree=x', 'compose=public&ree=x&ree=', 'q=x&compose=public', 'tab=latest&compose=private'];
    for (const name of ['ree', 'quote', 'rees', 'ask']) for (const value of values) queries.push(`compose=private&${name}=${encodeURIComponent(value)}`);
    const opens = { draft: 0, other: 0, not: 0 };
    for (const query of queries) {
      const shown = windowDraft(query);
      opens[shown === undefined ? 'not' : shown === null ? 'other' : 'draft'] += 1;
      for (const path of ['/', '/zh', '/en/explore', '/r/tax', '/en/r/tax', '/p/1', '/rees']) {
        expect(at(`/login?returnTo=${encodeURIComponent(`${path}?${query}`)}`), `${path}?${query}`).toEqual(shown ? { kind: 'draft', key: shown } : null);
      }
    }
    /* All three really happen above. */
    for (const count of Object.values(opens)) expect(count).toBeGreaterThan(2);
  });

  it('shows nothing for the links that open the window on something else, whatever is kept', () => {
    keepAskDraft(HOME_DRAFT, null, { text: '首页的问题', visibility: 'private' });
    keepAskDraft(askDraftKey('tax'), null, { text: 'Ree 的问题', visibility: 'public' });
    /* 引用提问, 发帖问它 and 一起问, as post-detail.tsx, ree-detail-view.tsx and roundtable-entry.tsx make them. */
    for (const back of ['/p/1?compose=public&quote=1', '/p/1?compose=public&quote=1&qa=2', `/r/tax?compose=public&ree=1&name=${encodeURIComponent('个税')}`, roundtableHref('怎么申报？', ['1', '2'])]) {
      for (const prefix of ['', '/en', '/zh']) expect(at(`/login?returnTo=${encodeURIComponent(prefix + back)}`), prefix + back).toBeNull();
    }
    expect(readAskDraft(HOME_DRAFT, null)?.text).toBe('首页的问题');
    expect(readAskDraft(askDraftKey('tax'), null)?.text).toBe('Ree 的问题');
  });

  it('shows 首页’s question at 首页 itself, not at the posts feed’s old addresses there', () => {
    for (const back of ['/', '/en', '/zh', '/?utm_source=x', '/?tab=nothing', '/?q=', '/?q=a&q=b']) expect(at(`/login?returnTo=${encodeURIComponent(back)}`), back).toEqual({ kind: 'draft', key: HOME_DRAFT });
    for (const back of ['/?tab=latest', '/en?tab=for_you', '/zh?tab=channels', '/?q=%E7%A8%8E', '/en?q=tax&tab=x']) expect(at(`/login?returnTo=${encodeURIComponent(back)}`), back).toBeNull();
  });

  it('shows nothing where the address does not keep the window open, or comes with a draft of its own', () => {
    /* No post window on a share page; the others go somewhere else without `compose`. */
    for (const back of ['/s/tax', '/en/s/tax', '/dashboard', '/workspace', '/videos', '/chats', '/chats/1', '/talk', '/rees/1', '/rees/1/video']) {
      const query = back.includes('?') ? '&' : '?';
      expect(at(`/login?returnTo=${encodeURIComponent(`${back}${query}compose=public`)}`), back).toBeNull();
    }
    /* The posts feed's old addresses go to Explore with `compose` kept, so the window opens there. */
    for (const back of ['/rees/new', '/rees/1/settings', '/workspace/answers', '/explore?tab=posts', '/en/explore?tab=unanswered', '/?tab=latest']) expect(at(`/login?returnTo=${encodeURIComponent(`${back}${back.includes('?') ? '&' : '?'}compose=public`)}`), back).toEqual({ kind: 'draft', key: HOME_DRAFT });
    /* As the post window reads `draft`: a handoff is its own draft; anything else is no handoff, so 首页's question. */
    expect(at(`/login?returnTo=${encodeURIComponent('/?compose=private&draft=handoff')}`)).toEqual({ kind: 'draft', key: HANDOFF_DRAFT });
    for (const value of ['', 'x']) expect(at(`/login?returnTo=${encodeURIComponent(`/?compose=private&draft=${value}`)}`), value).toEqual({ kind: 'draft', key: HOME_DRAFT });
    expect(at(`/login?returnTo=${encodeURIComponent('/?compose=private&draft=handoff&draft=handoff')}`)).toEqual({ kind: 'draft', key: HOME_DRAFT });
    expect(at(`/login?returnTo=${encodeURIComponent('/?compose=public&draft=handoff&ree=r1')}`)).toEqual({ kind: 'draft', key: HANDOFF_DRAFT });
    for (const opens of ['ree=r1', 'quote=p1', 'rees=a,b', 'ask=hi']) expect(at(`/login?returnTo=${encodeURIComponent(`/?compose=public&${opens}`)}`), opens).toBeNull();
  });
});
