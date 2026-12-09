/**
 * The ask box's steps (components/ask/flow.ts, which the box calls), in the
 * order people take them: sends whose answer is lost, switching between
 * public and private, a price that changes, a quote that will not load, and
 * an input method. The server's side of the same cases is
 * tests/integration/post-images.test.ts (the same words, publicly and
 * privately).
 */
import { describe, expect, it, vi } from 'vitest';
import { messages } from '@/i18n';
import { afterRefusal, canSend, previewRequest, quoteFrom, sendRequest, shouldLookUp, suggestRequest, tokenFor, tokenSpent, type AskForm, type AskRequest, type AskTokens, type QuoteState } from '@/components/ask/flow';
import { composerExit, type AskVisibility } from '@/components/ask/rules';
import { POST_QUESTION_MAX, type PostView, type PrivateReeOption } from '@/lib/domain/post';
import { isEnterKey, isImeKey, isSendKey } from '@/lib/client/ime';

const t = messages('zh');
const ree = (n: number, price = 20): PrivateReeOption => ({ reeId: `ree-${n}`, reeSlug: `s-${n}`, reeName: `解答者 ${n}`, reeAvatar: null, reeColor: 'default', price, paid: price > 20, similarity: null });
const form = (over: Partial<AskForm> = {}): AskForm => ({ visibility: 'public', question: '问题', detail: '', anonymous: false, mention: null, quote: null, rees: [ree(1)], images: [], ...over });

/** The box's own bookkeeping: each send takes a token, and a success spends it. */
function box() {
  let tokens: AskTokens = {};
  let minted = 0;
  return {
    /** Sends, and gives the token it went with. `answered`: the success came back. */
    send(what: AskForm, answered: boolean): string {
      const taken = tokenFor(tokens, what, () => `token-${(minted += 1)}`);
      tokens = answered ? tokenSpent(taken.tokens, what.visibility) : taken.tokens;
      return (JSON.parse(sendRequest(what, taken.token).init.body) as { clientToken: string }).clientToken;
    },
  };
}

describe('the send token', () => {
  it.each<[AskVisibility, AskVisibility]>([['public', 'private'], ['private', 'public']])('%s lost, then %s: the second send has its own, and the first keeps its', (first, second) => {
    const { send } = box();
    const lost = send(form({ visibility: first }), false);
    const other = send(form({ visibility: second }), false);
    expect(other).not.toBe(lost);
    /* Back to the first: the same send again, so the server opens the post it made. And the other is still its own. */
    expect(send(form({ visibility: first }), false)).toBe(lost);
    expect(send(form({ visibility: second }), true)).toBe(other);
    expect(send(form({ visibility: first }), true)).toBe(lost);
  });

  it('is spent by a success, for that visibility only', () => {
    const { send } = box();
    const open = send(form(), true);
    const closed = send(form({ visibility: 'private' }), false);
    expect(send(form(), false)).not.toBe(open);
    expect(send(form({ visibility: 'private' }), false)).toBe(closed);
  });

  it('is new when what that visibility sends is different, and only then', () => {
    const { send } = box();
    const open = send(form(), false);
    const closed = send(form({ visibility: 'private' }), false);
    /* 匿名 and the mention are only a public post's; the Rees only a private one's. */
    const anonymous = send(form({ anonymous: true }), false);
    expect(anonymous).not.toBe(open);
    expect(send(form({ visibility: 'private', anonymous: true, mention: { id: 'm', name: 'M' } }), false)).toBe(closed);
    expect(send(form({ visibility: 'private', rees: [ree(1), ree(2)] }), false)).not.toBe(closed);
    expect(send(form({ anonymous: true, rees: [ree(1), ree(2)] }), false)).toBe(anonymous);
    for (const over of [{ question: '别的' }, { detail: '说明' }, { images: ['a.jpg'] }]) expect(send(form(over), false), JSON.stringify(over)).not.toBe(anonymous);
  });

  it('stays when only a price changed, or the Rees’ order: it is the same question', () => {
    const { send } = box();
    const asked = send(form({ visibility: 'private', rees: [ree(1), ree(2)] }), false);
    expect(send(form({ visibility: 'private', rees: [ree(2, 45), ree(1)] }), false)).toBe(asked);
  });
});

describe('the requests', () => {
  /* Characters that would show in an address encoded or not. */
  const question = '私密 question?&q=1';
  const check = ({ url, init }: AskRequest, path: string) => {
    expect(url).toBe(path);
    expect(init.method).toBe('POST');
    return JSON.parse(init.body) as Record<string, unknown>;
  };

  it('carry the question in the body, at an address with nothing of it', () => {
    expect(check(sendRequest(form({ question }), 't'), '/api/posts')).toMatchObject({ question, clientToken: 't' });
    expect(check(sendRequest(form({ question, visibility: 'private' }), 't'), '/api/posts/private')).toMatchObject({ question, reeIds: ['ree-1'], fees: { 'ree-1': 20 } });
    expect(check(suggestRequest(question), '/api/posts/private/suggest')).toEqual({ q: question });
    expect(check(previewRequest(question), '/api/home/matches')).toEqual({ q: question });
    expect(check(previewRequest('x'.repeat(999)), '/api/home/matches')).toEqual({ q: 'x'.repeat(POST_QUESTION_MAX) });
  });

  it('a private one carries nothing that is only a public post’s, whatever was set before switching', () => {
    const body = check(sendRequest(form({ visibility: 'private', anonymous: true, mention: { id: 'm', name: 'M' }, quote: { postId: 'p', answerId: 'a' } }), 't'), '/api/posts/private');
    expect(Object.keys(body).sort()).toEqual(['aiOnly', 'clientToken', 'detail', 'fees', 'images', 'question', 'reeIds']);
  });
});

describe('a price that changed', () => {
  it('is shown, and sending again agrees to it', () => {
    const before = form({ visibility: 'private', rees: [ree(1), ree(2)] });
    const after = afterRefusal(t, 'zh', before.rees, { error: 'price_changed', prices: [{ reeId: 'ree-2', price: 45 }] });
    expect(after.problem).toEqual({ text: t.posts.composer.priceChanged, tone: 'warn', topUp: false });
    expect(JSON.parse(sendRequest({ ...before, rees: after.rees }, 't').init.body)).toMatchObject({ fees: { 'ree-1': 20, 'ree-2': 45 } });
  });

  it('any other refusal leaves the Rees as they are', () => {
    const rees = [ree(1, 30)];
    const after = afterRefusal(t, 'zh', rees, { error: 'insufficient_credits', needed: 30, balance: 1, prices: [{ reeId: 'ree-1', price: 99 }] });
    expect(after.rees).toEqual(rees);
    expect(after.problem).toMatchObject({ tone: 'err', topUp: true });
  });
});

describe('a quote', () => {
  const answer = { id: 'a', reeId: 'r', reeName: '解答者', reeSlug: 's', reeAvatar: null, reeColor: 'sage', state: 'answered', text: '七天 [1]。' };
  const view = (over = {}) => ({ id: 'p', visibility: 'public', status: 'published', deleted: false, question: '年假？', author: { kind: 'visitor' }, createdAt: '2026-12-01T00:00:00Z', answers: [answer], followups: [], ...over }) as unknown as PostView;
  const ready = (quote: QuoteState | null, visibility: AskVisibility = 'public') => canSend({ form: { visibility, question: '问题' }, imagesReady: true, quote, finding: false, low: false, busy: false });

  it('stops a public post while it loads, and when it is known to be gone', () => {
    expect(ready(null)).toBe(true);
    expect(ready({ state: 'loading' })).toBe(false);
    for (const gone of [quoteFrom(404, null, null), quoteFrom(200, view({ deleted: true }), null), quoteFrom(200, view({ status: 'hidden' }), null), quoteFrom(200, view({ visibility: 'private' }), null), quoteFrom(200, view(), 'another answer'), quoteFrom(200, view({ answers: [{ ...answer, state: 'answering' }] }), 'a')]) {
      expect(gone).toEqual({ state: 'gone' });
      expect(ready(gone)).toBe(false);
      /* A private question does not carry it. */
      expect(ready(gone, 'private')).toBe(true);
    }
  });

  it('does not when it only could not be loaded; another try may show it', () => {
    for (const status of [null, 429, 500, 503, 401]) {
      const failed = quoteFrom(status, null, null);
      expect(failed, String(status)).toEqual({ state: 'failed' });
      expect(ready(failed)).toBe(true);
    }
    const shown = quoteFrom(200, view(), 'a');
    expect(shown).toMatchObject({ state: 'shown', quote: { kind: 'answer', answer: { reeId: 'r', text: '七天。' } }, mention: { id: 'r', name: '解答者' } });
    expect(quoteFrom(200, view(), null)).toMatchObject({ state: 'shown', quote: { kind: 'post', answer: null }, mention: null });
    expect(ready(shown)).toBe(true);
    /* An answer of a follow-up round may be quoted too, while its round is published; the card stays the post's. */
    const round = (status: string) => view({ followups: [{ status, answers: [{ ...answer, id: 'f' }] }] });
    expect(quoteFrom(200, round('published'), 'f')).toMatchObject({ state: 'shown', quote: { kind: 'answer', question: '年假？', answer: { id: 'f' } } });
    expect(quoteFrom(200, round('hidden'), 'f')).toEqual({ state: 'gone' });
  });

  it('the rest stops either kind', () => {
    const base = { form: { visibility: 'private' as const, question: '问题' }, imagesReady: true, quote: null, finding: false, low: false, busy: false };
    expect(canSend(base)).toBe(true);
    for (const over of [{ form: { ...base.form, question: ' ' } }, { imagesReady: false }, { finding: true }, { low: true }, { busy: true }]) expect(canSend({ ...base, ...over })).toBe(false);
  });
});

describe('an input method', () => {
  const press = (over = {}, isComposing = false) => ({ key: 'Enter', keyCode: 13, metaKey: false, ctrlKey: false, shiftKey: false, ...over, nativeEvent: { isComposing } });

  it('keeps its own Enter, before the word ends and just after', () => {
    for (const own of [press({ keyCode: 229 }, true), press({}, true), /* after compositionend */ press({ keyCode: 229 })]) {
      expect(isImeKey(own)).toBe(true);
      expect(isEnterKey(own)).toBe(false);
      for (const held of [{ metaKey: true }, { ctrlKey: true }]) expect(isSendKey({ ...own, ...held })).toBe(false);
    }
  });

  it('leaves every other one alone', () => {
    expect([isEnterKey(press()), isEnterKey(press({ shiftKey: true })), isEnterKey(press({ key: 'a' }))]).toEqual([true, false, false]);
    expect([isSendKey(press({ metaKey: true })), isSendKey(press({ ctrlKey: true })), isSendKey(press()), isSendKey(press({ ctrlKey: true, key: 'a' }))]).toEqual([true, true, false, false]);
  });

  it('is waited for, and its text is looked up once', () => {
    const asked: string[] = [];
    const step = (text: string, composing: boolean) => {
      if (shouldLookUp({ text, composing, min: 2, done: (done) => asked.includes(done) })) asked.push(text);
    };
    for (const typed of ['n', 'ni', 'nian', 'nianjia']) step(typed, true);
    expect(asked).toEqual([]);
    /* The word is in: once, however often the box renders. */
    step('年假', false);
    step('年假', false);
    /* Another word starts, is given up, and the text is what it was. */
    step('年假j', true);
    step('年假', false);
    expect(asked).toEqual(['年假']);
    step('年', false);
    step('年假几天', false);
    expect(asked).toEqual(['年假', '年假几天']);
  });
});

describe('closing the post window', () => {
  it('after a send that finished once it was closed, the next window still closes cleanly', () => {
    const exit = composerExit();
    const drop = vi.fn();
    exit.opened();
    /* Closed by hand while sending; the send then succeeds, and no `close` follows. */
    exit.closed(drop);
    expect(drop).toHaveBeenCalledTimes(1);
    exit.leave(() => undefined);
    exit.opened();
    exit.closed(drop);
    expect(drop).toHaveBeenCalledTimes(2);
  });

  it('a send that finishes in an open window still leaves the address to the new page', () => {
    const exit = composerExit();
    const drop = vi.fn();
    const go = vi.fn();
    exit.opened();
    exit.leave(go);
    exit.closed(drop);
    expect(go).toHaveBeenCalledTimes(1);
    expect(drop).not.toHaveBeenCalled();
  });
});
