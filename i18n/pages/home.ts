import type { Shape } from '@/i18n/format';

/** 首页 (components/home): the box, the counts, the wall and the posts under them. The post window's words are posts.ts's. */
export const zh = {
  counts: {
    label: 're0 上的 Ree',
    official: ['官方 Ree', '官方 Ree'],
    shared: ['大家分享的', '大家分享的'],
    total: ['一共', '一共'],
    titles: { official: '官方账号发布、公开且未下架的 Ree', shared: '其他用户发布、公开且未下架的 Ree', total: '官方 + 大家分享的' },
  },
  lede: '随便问，每句回答都',
  ledeEm: '带出处',
  ledeEnd: '',
  label: '问点什么',
  placeholders: ['问点什么，先找能回答的 Ree', '新加坡试用期最长多久？', 'Figma 里 Hug 和 Fill 怎么选？', 'Pod 一直 Pending 怎么办？'],
  idle: '输入问题，先找能回答的 Ree，再挑一个问',
  finding: '正在找能回答的 Ree…',
  found: '找到 {n} 个能回答的 Ree',
  none: '还没有 Ree 讲这个',
  paused: '预览先歇一会儿，点「发送」照样能搜索',
  pausedPrivate: '预览先歇一会儿；你仍然可以直接提问',
  limited: '搜得太快了，过一会儿再找；你仍然可以直接提问',
  failed: '没能找到 Ree，请稍后再试；你仍然可以直接提问',
  send: '发送',
  /** With a private draft: what 发送 does, and the button's name. `login`: for a visitor. */
  private: {
    window: ['私密草稿：点「发送」会打开私密提问窗口，还不会发出', '发送：打开私密提问窗口，还不会发出'],
    login: ['私密草稿：点「发送」会先登录，还不会发出', '发送：先登录，还不会发出'],
  },
  canAnswer: '能回答的 Ree',
  seeAll: '在 Explore 看全部 {n} 个',
  by: '{name} · {n} 个回答',
  official: '官方',
  mine: '你的',
  helpful: '{n}% 有帮助',
  acts: {
    public: ['公开问', '最相关的 Ree 来回答，最多 {max} 个 · 每个回答 {fee} credits'],
    private: ['私下问', '只问你选的 Ree，只有你看得到'],
    login: ['登录后提问', '登录后选公开或私下问，回答都带出处'],
    browse: ['先看看这些 Ree', '打开 Ree 页，看它答过的问题'],
  },
  chips: '试试这些问题',
  all: '逛逛全部 Ree',
  pause: '暂停背景动画',
  resume: '继续背景动画',
  /**
   * 两种赚钱方式 (v46), under the examples. Bounties are not built yet: the rule and 即将上线, nothing to open.
   * The fee range, the days and the payout minimum are filled from the code and the console's setting;
   * `payoutAny` when the minimum could not be read.
   */
  earn: {
    title: '在 re0 上赚钱的两种方式',
    bounty: { title: '悬赏', tag: '即将上线', body: '管理员出题，你建一个 Ree 来答；盲测全部答对，拿可提现的奖励。' },
    fee: { title: '回答问题，赚查询费', tag: '你定价', body: '把你的知识建成 Ree，设一个查询费（{min}–{max} credits）。它每回答一次，查询费全部归你。' },
    payout: '别人用购买的 credits 付的查询费，{days} 天后可以提现到 PayPal（满 {usd} 可申请，先完成身份验证和税务声明）。',
    payoutAny: '别人用购买的 credits 付的查询费，{days} 天后可以提现到 PayPal（先完成身份验证和税务声明）。',
    pricing: '看作者能赚多少',
    build: '建一个 Ree 开始赚',
  },
};

export const en: Shape<typeof zh> = {
  counts: {
    label: 'Rees on re0',
    official: ['Official Rees', 'Official'],
    shared: ['Community Rees', 'Community'],
    total: ['All Rees', 'In all'],
    titles: { official: 'Public, published Rees from official accounts', shared: 'Public, published Rees from everyone else', total: 'Official + community' },
  },
  lede: 'Ask anything. Every answer ',
  ledeEm: 'shows its source',
  ledeEnd: '.',
  label: 'Ask something',
  placeholders: ['Ask anything; we find the Rees that can answer', 'How long can probation last in Singapore?', 'Hug or fill in Figma auto layout?', 'Why is my pod stuck in Pending?'],
  idle: 'Ask a question; we find the Rees that can answer',
  finding: 'Finding Rees that can answer…',
  found: 'Rees that can answer: {n}',
  none: 'No Ree covers this yet',
  paused: 'Previews are taking a short break. Send still searches',
  pausedPrivate: 'Previews are taking a short break. You can still ask',
  limited: 'Too many searches. Wait a moment, or ask right away',
  failed: 'Could not look for Rees. Try again later, or ask right away',
  send: 'Send',
  private: {
    window: ['Private draft: Send opens the private question window. Nothing is sent yet', 'Send: opens the private question window, nothing is sent yet'],
    login: ['Private draft: Send asks you to log in first. Nothing is sent yet', 'Send: log in first, nothing is sent yet'],
  },
  canAnswer: 'Rees that can answer',
  seeAll: 'See all {n} in Explore',
  by: '{name} · {n} answers',
  official: 'Official',
  mine: 'Yours',
  helpful: '{n}% helpful',
  acts: {
    public: ['Ask in public', 'Up to {max} best-matched Rees answer · {fee} credits each'],
    private: ['Ask privately', 'Only the Rees you pick, only you see it'],
    login: ['Log in to ask', 'Then ask in public or privately'],
    browse: ['Browse these Rees', 'See what they have answered'],
  },
  chips: 'Try one of these',
  all: 'Browse all Rees',
  pause: 'Pause background',
  resume: 'Resume background',
  earn: {
    title: 'Two ways to earn on re0',
    bounty: { title: 'Bounties', tag: 'Coming soon', body: 'An admin sets the topic and questions; you build a Ree to answer. Pass every blind-test question to win credits you can withdraw.' },
    fee: { title: 'Answer questions, earn fees', tag: 'Your price', body: 'Turn your knowledge into a Ree and set a creator fee ({min}–{max} credits). Each time it answers, the whole fee is yours.' },
    payout: 'Fees paid with purchased credits can go to PayPal after {days} days (from {usd}, after identity and tax verification).',
    payoutAny: 'Fees paid with purchased credits can go to PayPal after {days} days (after identity and tax verification).',
    pricing: 'See what creators earn',
    build: 'Build a Ree to start earning',
  },
};
