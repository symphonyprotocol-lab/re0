import type { Shape } from '@/i18n/format';

/**
 * /bounties while bounties are not built (docs/design/bounties.md): what they
 * will be and how they will work, from the design and the mock-up's 悬赏
 * pages. Nothing here is live, so nothing says it is: no bounty, no count,
 * no reward amount, no fee.
 */
export const zh = {
  title: '悬赏',
  seoTitle: '悬赏 · 即将上线',
  soon: '即将上线',
  lede: '管理员出题，你建一个 Ree 来答。盲测全部答对，拿可提现的奖励。',
  notice: {
    title: '悬赏还没有开放',
    body: '现在还没有进行中的悬赏，也还不能报名或跑盲测。上线后，这里会列出每个悬赏的公告、奖励、名额和截止时间。',
    build: '先建一个 Ree',
    explore: '逛逛 Rees',
  },
  how: {
    title: '怎么参加',
    steps: [
      ['看公告', '每个悬赏写明要哪个方面、哪些知识点；盲测题目不公开。'],
      ['建一个 Ree', '在网站上手动建，或者让 Claude / Codex 通过 MCP 建。'],
      ['参加并跑盲测', '每次盲测开始时给 Ree 的知识拍快照；盲测先付费，没过不退。'],
      ['全部答对拿奖励', 'Ree 公开后由管理员审核，通过后奖励进可提现余额。'],
    ],
  },
  rules: {
    title: '上线时的规则',
    note: '下面是现在的设计，上线前可能调整，以上线时公告里写的为准。',
    items: [
      '悬赏只由管理员发布，每个有 5–10 道不公开的盲测题。',
      '盲测时 Ree 只凭自己的知识、带引用回答；每一题都答对才算过关，没过关只告诉你通过了几题。',
      '每个悬赏的名额有限，有截止时间，每人能跑的次数和两次之间的间隔也有限制。',
      '奖励是可提现的 credits，照现有规则提现，提现前要完成身份验证。',
      '领奖的 Ree 要公开并发布，领奖后还要保持公开一段时间。',
    ],
  },
};

export const en: Shape<typeof zh> = {
  title: 'Bounties',
  seoTitle: 'Bounties · Coming soon',
  soon: 'Coming soon',
  lede: 'An admin sets the topic and the questions; you build a Ree to answer them. Pass every question in the blind test to win credits you can withdraw.',
  notice: {
    title: 'Bounties aren’t open yet',
    body: 'There are no live bounties yet, and you can’t enter one or run a blind test. Once they open, this page lists each bounty’s brief, reward, places and closing date.',
    build: 'Build a Ree now',
    explore: 'Browse Rees',
  },
  how: {
    title: 'How it works',
    steps: [
      ['Read the brief', 'Each bounty names its topic and knowledge points; the questions stay hidden.'],
      ['Build a Ree', 'By hand on the site, or with Claude / Codex over MCP.'],
      ['Enter and run', 'Each run snapshots your Ree’s knowledge when it starts. Runs are paid up front and not refunded on a fail.'],
      ['Pass every question', 'Make the Ree public; after an admin review the reward goes to your withdrawable credits.'],
    ],
  },
  rules: {
    title: 'The rules at launch',
    note: 'This is the current design and may change before launch; each bounty’s brief is what counts.',
    items: [
      'Only admins post bounties, each with 5–10 hidden blind-test questions.',
      'In a run your Ree answers from its own knowledge, with citations. It passes only if every answer is right; a fail tells you how many passed.',
      'Each bounty has a limited number of places and a closing date, and limits on how many runs each person gets and how far apart.',
      'Rewards are withdrawable credits, paid out under the usual rules, with identity verification first.',
      'A winning Ree must be public and published, and stay public for a while after the reward.',
    ],
  },
};
