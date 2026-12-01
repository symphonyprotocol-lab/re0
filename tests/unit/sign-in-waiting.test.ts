/**
 * What the sign-in card says is waiting (components/login): found from the
 * address the visitor goes back to, read from this tab, shown only to whom
 * it belongs, and still there after signing in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askDraftKey, HOME_DRAFT, keepAskDraft, readAskDraft } from '@/components/ask/drafts';
import { HOME_LOGIN } from '@/components/ask/flow';
import { waitingAt } from '@/components/login/waiting';
import { safeReturnTo } from '@/lib/domain/auth';
import { GET as redeem } from '@/app/redeem/route';
import { NextRequest } from 'next/server';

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
});
