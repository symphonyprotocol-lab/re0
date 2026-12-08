/**
 * The ask box (components/ask): what a public and a private question send,
 * what a refusal says, and what the box shows for each. What happens in
 * what order is ask-flow.test.ts and ask-drafts.test.ts. The limits, prices and permissions are the server's
 * (tests/integration/posts.test.ts, private-posts.test.ts).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import { POST_DETAIL_MAX, POST_QUESTION_MAX, type PrivateReeOption } from '@/lib/domain/post';
import type { AskBoxProps } from '@/components/ask/ask-box';

vi.mock('next/navigation', () => ({ usePathname: () => '/zh', useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));

const rules = await import('@/components/ask/rules');
const { AskBox } = await import('@/components/ask/ask-box');

const t = messages('zh');
const c = t.posts.composer;
const option = (n: number, price: number): PrivateReeOption => ({ reeId: `ree-${n}`, reeSlug: `s-${n}`, reeName: `解答者 ${n}`, reeAvatar: null, reeColor: 'default', price, paid: price > 20, similarity: null });
const render = (props: Omit<AskBoxProps, 'owner'>) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'zh', t, children: createElement(AskBox, { owner: props.loginHref ? null : 'me', ...props }) }));
const ree = (takesPosts = true) => ({ id: 'ree-1', name: '解答者 1', option: option(1, 30), takesPosts });

describe('what is sent', () => {
  const base = { question: '问题', detail: '说明', clientToken: 'token', images: ['posts/a.jpg'] };

  it('a private question carries every price as shown, and nothing that is only a public post’s', () => {
    const body = rules.privatePostBody({ ...base, rees: [option(1, 20), option(2, 50)] });
    expect(body).toEqual({ ...base, reeIds: ['ree-1', 'ree-2'], fees: { 'ree-1': 20, 'ree-2': 50 }, aiOnly: false });
    for (const key of ['anonymous', 'mentionReeId', 'quotePostId', 'quoteAnswerId']) expect(body).not.toHaveProperty(key);
  });

  it('with no Ree it asks the AI alone', () => {
    expect(rules.privatePostBody({ ...base, rees: [] })).toMatchObject({ reeIds: [], fees: {}, aiOnly: true });
  });

  it('a public one carries 匿名, the mention and the quote', () => {
    expect(rules.publicPostBody({ ...base, anonymous: true, mention: { id: 'ree-1', name: 'x' }, quote: { postId: 'post', answerId: 'answer' } })).toEqual({ ...base, anonymous: true, mentionReeId: 'ree-1', quotePostId: 'post', quoteAnswerId: 'answer' });
  });

  it('a changed price is shown and has to be agreed to: only the Rees it names change', () => {
    const before = [option(1, 20), option(2, 50)];
    const after = rules.withPrices(before, [{ reeId: 'ree-1', price: 45 }]);
    expect(after.map((entry) => [entry.price, entry.paid])).toEqual([[45, true], [50, true]]);
    expect(rules.privateMaxCost(after)).toBe(95);
    expect(before[0]!.price).toBe(20);
  });
});

describe('what it says', () => {
  it('checks the words against the server’s limits', () => {
    const check = (question: string, detail = '') => rules.askTextProblem(t, 'zh', { question, detail });
    expect(check('  ')).toBe(c.empty);
    expect(check('问'.repeat(POST_QUESTION_MAX), '详'.repeat(POST_DETAIL_MAX))).toBeNull();
    expect(check('问'.repeat(POST_QUESTION_MAX + 1))).toContain(String(POST_QUESTION_MAX));
    expect(check('问', '详'.repeat(POST_DETAIL_MAX + 1))).toContain(POST_DETAIL_MAX.toLocaleString('en-US'));
  });

  it('has its own words for every refusal, and one for anything else', () => {
    const say = (error: string, more = {}) => rules.askRefusalText(t, 'zh', { error, ...more });
    expect(say('insufficient_credits', { needed: 1_500, balance: 12 })).toBe('余额不足：需要 1,500 credits，你还有 12。');
    const said = ['quote_unavailable', 'daily_limit', 'too_long', 'empty', 'no_rees', 'too_many_rees', 'ree_unavailable', 'price_changed', 'invalid_images', 'images_unsupported'].map((error) => say(error));
    expect(new Set(said).size).toBe(said.length);
    expect(said).not.toContain(c.failed);
    expect(said.join()).not.toMatch(/\{\w+\}/);
    expect(say('something_new')).toBe(c.failed);
  });
});

describe('the post window’s address', () => {
  it('adds only that to the page’s own', () => {
    expect(rules.composeHref('/zh', '', { compose: 'private' })).toBe('/zh?compose=private');
    expect(rules.composeHref('/zh/explore', 'category=life', { compose: 'public' })).toBe('/zh/explore?category=life&compose=public');
  });
});

describe('the box', () => {
  it('public: 匿名, images, detail, and nothing to choose Rees with', () => {
    const html = render({ mention: { id: 'm', name: '解答者 9' } });
    expect(html).toMatch(/role="radio"[^>]*aria-checked="true"[^>]*tabindex="0"[^>]*>.*?公开帖子/);
    for (const words of [c.anonymous, c.addImage, c.addDetail, c.publish]) expect(html).toContain(words);
    expect(html).toContain('aria-label="移除 @解答者 9"');
    expect(html).not.toContain(c.pickRee);
    /* Nothing written yet. */
    expect(html).toMatch(/<button type="button" class="ui-btn is-primary ask-send" disabled="">/);
  });

  it('private: the Rees with their prices and the most it can cost, no 匿名 and no mention', () => {
    const html = render({ ree: ree(), visibility: 'private', question: '问题' });
    expect(html).toContain('30 credits</small>');
    expect(html).toContain('最多 30 credits · 没有回答不收费');
    expect(html).toContain('aria-label="去掉 解答者 1"');
    expect(html).toContain(c.pickRee);
    expect(html).not.toContain(c.anonymous);
    expect(html).not.toContain('移除 @');
    expect(html).toMatch(/<button type="button" class="ui-btn is-primary ask-send">.*?私密提问/);
  });

  it('cannot be sent while the Rees for this question are still being found', () => {
    const html = render({ visibility: 'private', question: '问题' });
    expect(html).toContain(c.suggesting);
    expect(html).toMatch(/class="ui-btn is-primary ask-send" disabled=""/);
    expect(html).toContain('只问 AI · 20 credits');
  });

  it('only asks privately when the Ree takes no posts, and waits for a quote to load', () => {
    const closed = render({ ree: ree(false), visibility: 'public', question: '问题' });
    expect(closed).toMatch(/role="radio"[^>]*aria-checked="false"[^>]*disabled=""/);
    expect(closed).toContain('解答者 1 不回答公开帖子');
    expect(render({ quote: { postId: 'p', answerId: null }, question: '问题' })).toMatch(/ask-send" disabled=""/);
  });

  it('for a visitor, signs in instead of sending: no images, nothing to take off', () => {
    const html = render({ ree: ree(), loginHref: '/login?returnTo=%2Fr%2Fx%23ask', question: '问题', draftKey: 're0.ask.x' });
    expect(html).toContain('href="/login?returnTo=%2Fr%2Fx%23ask"');
    expect(html).toContain(t.posts.ask.signIn);
    for (const words of [c.addImage, c.anonymous, '移除 @']) expect(html).not.toContain(words);
    expect(html).not.toContain('>发布<');
  });
});
