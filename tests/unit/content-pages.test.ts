/**
 * 价格: the cost list has public posts' three rows with the numbers the
 * code charges, the questions include what posts cost, what creators earn
 * and payouts are the live rules, bounties are only coming soon, and the
 * frame keeps the legal pages.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { inRoute } from '../fixtures/route-scopes';
import { messages } from '@/i18n';
import { EARNED_MATURITY_DAYS, KNOWLEDGE_INITIAL_HOLD, QUERY_BASE_FEE, QUERY_FEE } from '@/lib/constants';
import { POST_DAILY_LIMIT, POST_MAX_ANSWERS, POST_SUMMARY_FEE } from '@/lib/domain/post';
import { defaultPrice } from '@/lib/domain/pricing';

vi.mock('next/navigation', () => ({ usePathname: () => '/pricing', useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/http/session', () => ({ currentUser: async () => null }));
vi.mock('@/i18n/server', async () => {
  const { messages: all } = await import('@/i18n');
  return { serverMessages: async () => ({ t: all('zh'), locale: 'zh' }) };
});
vi.mock('@/lib/services/pricing', async () => {
  const { defaultPrice: price } = await import('@/lib/domain/pricing');
  return { currentPricing: async () => ({ plan: price('plan'), pack: price('pack') }) };
});
vi.mock('@/lib/services/signup-reward', () => ({ welcomeCredits: async () => ({ credits: 100_000 }) }));
vi.mock('@/lib/services/public-copy', async () => {
  const { QUERY_BASE_FEE: fee } = await import('@/lib/constants');
  const p = await import('@/lib/domain/post');
  return {
    publicCopyValues: async () => ({
      postBaseFee: String(fee),
      postMaxAutoCost: String(p.POST_MAX_ANSWERS * fee),
      postDailyLimit: String(p.POST_DAILY_LIMIT),
      postSummaryFee: String(p.POST_SUMMARY_FEE),
      postMaxAnswers: String(p.POST_MAX_ANSWERS),
      payoutMinCredits: '500,000',
      payoutMinUsd: '$50.00',
      identityFaq: '',
      inviteFaq: '',
    }),
  };
});
vi.mock('@/lib/infra/db', () => ({ db: () => ({}) }));
vi.mock('@/lib/services/billing', () => ({ hasActivePlan: async () => false }));

const { VisitorShell } = await import('@/components/shell/visitor-shell');
const { default: PricingPage } = await import('@/app/(product)/(site)/pricing/page');

/* The frame (VisitorShell) is the product layout's: its messages are that layout's. */
const PRICING = 'app/(product)/(site)/pricing/page.tsx';

describe('价格', () => {
  const page = async () => renderToStaticMarkup(inRoute(PRICING, 'zh', await PricingPage()));

  it('lists public posts: publishing, each answer and the summary, at the prices the code charges', async () => {
    const html = await page();
    for (const n of [QUERY_BASE_FEE, POST_DAILY_LIMIT, POST_SUMMARY_FEE, POST_MAX_ANSWERS]) expect(Number.isInteger(n) && n > 0).toBe(true);
    expect(html).not.toMatch(/undefined|NaN|\{[A-Za-z]+\}/);
    expect(html).toContain(`公开发帖</dt><dd>免费，每天最多 ${POST_DAILY_LIMIT} 条`);
    expect(html).toContain(`公开帖子的每个回答</dt><dd>${QUERY_BASE_FEE} credits / 次，每帖最多 ${POST_MAX_ANSWERS} 个、${POST_MAX_ANSWERS * QUERY_BASE_FEE} credits`);
    expect(html).toContain(`圆桌总结</dt><dd>${POST_SUMMARY_FEE} credits / 次`);
    expect(html).toContain(`处理知识</dt><dd>按第三方实际成本（先预留 ${KNOWLEDGE_INITIAL_HOLD} credit）`);
    expect(html).toContain('公开帖子怎么收费？');
    expect(html).toMatch(/<main class="[^"]*\bui-page\b/);
    expect(html.match(/<h1\b/g)).toHaveLength(1);
  });

  it('gives every card the same parts in the same order, and the ribbon to one', async () => {
    const html = await page();
    const cards = html.split('<article class="price-tier').slice(1).map((card) => card.slice(0, card.indexOf('</article>')));
    expect(cards).toHaveLength(3);
    /* The name; the price; the credits and any promotion; what is in it; the button. */
    for (const card of cards) expect(card).toMatch(/<h2>[^<]*<\/h2><p class="price-amount">[\s\S]*<\/p><div class="price-grant"><p>[^<]*<\/p>[\s\S]*<ul>[\s\S]*<\/ul><div class="price-action">/);
    expect(cards.filter((card) => card.includes('price-ribbon'))).toHaveLength(1);
  });

  it('states what creators earn and how payouts work with the numbers the code uses', async () => {
    const html = await page();
    expect(html).toContain(`${QUERY_BASE_FEE} credits 基本费归 re0，作者不分。`);
    expect(html).toContain(`作者设的查询费（${QUERY_FEE.min.toLocaleString('en-US')}–${QUERY_FEE.max.toLocaleString('en-US')}）全部归作者`);
    expect(html).toContain(`${EARNED_MATURITY_DAYS} 天后可以提现`);
    /* Mocked above, so not a number written in the copy. */
    expect(html).toContain('最低 500,000 credits（$50.00）');
  });

  it('says what a bounty run costs and what a reward pays, no longer as coming soon', async () => {
    const html = await page();
    const t = messages('zh').publicPages.pricing;
    /* v47: the fee by example (the console's default for a new bounty), and rewards withdrawable on arrival in the FAQ. */
    for (const line of [t.bountyCost.cost.replace('{fee}', '200'), t.bountyEarn, '悬赏奖励到账就能提']) expect(html, line).toContain(line);
    expect(html).not.toMatch(/即将上线|视频|盲测费/);
  });

  it('keeps the terms and the privacy policy in the frame around it', async () => {
    const html = renderToStaticMarkup(inRoute(PRICING, 'zh', createElement(VisitorShell, null, await PricingPage())));
    expect(html).not.toContain('xp-footer');
    expect(html).toMatch(/href="(\/zh)?\/legal\/terms"/);
    expect(html).toMatch(/href="(\/zh)?\/legal\/privacy"/);
    expect(defaultPrice('plan').credits).toBeGreaterThan(0);
  });
});
