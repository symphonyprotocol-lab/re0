import type { Shape } from '@/i18n/format';

/**
 * What the redesign adds to the public pages: sign-in, 价格, 关于, checkout,
 * the legal pages and the not-found page. Everything they said before is
 * still in login.ts, site.ts, invites.ts and legal.ts; the legal text is
 * only there.
 */
export const zh = {
  rights: '© 2026 re0.',
  loading: '页面加载中…',
  login: {
    hello: '你好，新的知识伙伴',
    subtitle: '用 Google 或 GitHub 继续。第一次登录就是注册。',
    going: '正在前往 {provider}…',
    canceled: '你取消了授权。可以换一种方式，或者再试一次。',
    invited: '{name} 邀请你加入 re0',
    next: '登录后继续',
    dismiss: '不用了',
    dropped: '已清掉刚才的内容',
    draft: {
      search: '你会回到首页，问题已经填好。登录不会发出它：要再点「发送」或「公开问」。',
      private: '你会回到首页，问题已经填好，仍然是私密的。登录不会发出它：要再点一次发送。',
      ree: '你会回到这个 Ree，问题已经填好。登录不会发出它：要再点一次发送。',
      reePrivate: '你会回到这个 Ree，问题已经填好，仍然是私密的。登录不会发出它：要再点一次发送。',
    },
    redeemCode: '兑换码',
    redeem: '你会打开余额页，兑换码已经填好。确认后才会兑换。',
  },
  pricing: {
    earnTitle: '作者能赚多少',
    earn: [
      '每个回答的 {baseFee} credits 基本费归 re0，作者不分。',
      '作者设的查询费（每个回答 {feeMin}–{feeMax} credits）全部归作者，记为收入。',
      '提问人用购买的 credits 支付的部分，满 {days} 天后可以提现；用免费 credits 支付的部分只能换成 Pack credits。',
    ],
    payoutTitle: '提现',
    payout: [
      '先完成身份验证并提交税务信息声明。',
      '用 PayPal 收款，PayPal 手续费由提现人承担。',
      '收入达到 {payoutMinCredits} credits（{payoutMinUsd}）可以申请；个别账号可能另有设定。',
      '每笔申请都由人工审核后打款。',
    ],
  },
  checkout: {
    planName: 're0 Plan',
    packName: 're0 Pack',
    paddleNote: '结账由 Paddle 托管，Paddle 作为经销商处理付款、税费与发票。re0 不接触你的银行卡信息。',
    balance: '去余额页',
  },
};

export const en: Shape<typeof zh> = {
  rights: '© 2026 re0.',
  loading: 'Loading the page…',
  login: {
    hello: 'Hello, knowledge companion',
    subtitle: 'Continue with Google or GitHub. Your first sign-in creates your account.',
    going: 'Taking you to {provider}…',
    canceled: 'You cancelled the authorization. Try again, or use the other option.',
    invited: '{name} invited you to re0',
    next: 'After you sign in',
    dismiss: 'Never mind',
    dropped: 'Your draft is gone',
    draft: {
      search: 'You go back to the front page with your question filled in. Signing in doesn’t send it: press Send or Ask publicly again.',
      private: 'You go back to the front page with your question filled in, still private. Signing in doesn’t send it: press send again.',
      ree: 'You go back to this Ree with your question filled in. Signing in doesn’t send it: press send again.',
      reePrivate: 'You go back to this Ree with your question filled in, still private. Signing in doesn’t send it: press send again.',
    },
    redeemCode: 'Redeem code',
    redeem: 'You land on the Balance page with the code filled in. It’s redeemed only when you confirm.',
  },
  pricing: {
    earnTitle: 'What creators earn',
    earn: [
      'The {baseFee}-credit base fee of each answer goes to re0; creators get none of it.',
      'The query fee a creator sets ({feeMin}–{feeMax} credits per answer) goes to them in full as earnings.',
      'The part an asker pays with purchased credits can be withdrawn after {days} days; the part paid with free credits can only become Pack credits.',
    ],
    payoutTitle: 'Payouts',
    payout: [
      'Verify your identity and submit a tax information declaration first.',
      'Paid to PayPal; its fee is paid by the person withdrawing.',
      'You can apply once earnings reach {payoutMinCredits} credits ({payoutMinUsd}); an individual account may have its own minimum.',
      'Every request is reviewed, then paid, by a person.',
    ],
  },
  checkout: {
    planName: 're0 Plan',
    packName: 're0 Pack',
    paddleNote: 'Checkout is hosted by Paddle, our merchant of record, which handles payment, tax, and invoices. re0 never sees your card details.',
    balance: 'Go to balance',
  },
};
