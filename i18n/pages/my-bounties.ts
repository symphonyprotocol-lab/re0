import type { Shape } from '@/i18n/format';

/**
 * A person's own bounties (docs/design/bounties.md §7.2, phase 6), as the
 * mock-up (v47) words them: 「我的悬赏」 on 我的 Ree, the mark on a Ree card,
 * and what a Ree's knowledge, settings and try-asking pages say about the
 * bounty it is in or won.
 */
export const zh = {
  /** 我的悬赏 (v47 `myBounties()`). */
  stats: { label: '我的悬赏', inReview: '待审核的奖励', paidOut: '已到账', spent: '盲测花掉的 credits', entered: '参加中的悬赏' },
  snap: '{ree} · 快照 {date}',
  noSnap: '{ree} · 还没跑过盲测',
  runs: { label: '盲测记录', n: '#', when: '时间', score: '得分', passed: '过了几道', credits: 'credits', result: '结果' },
  result: { passed: '过关', failed: '没过', error: '退回 · 系统出错', cancelled: '退回', open: '盲测中' },
  /** 「没过关」 with runs left: `plural()` on how many. */
  failedLeft: { one: '没过关 · 还能跑 {n} 次', other: '没过关 · 还能跑 {n} 次' },
  badge: {
    joined: '已参加 · 还没开始盲测',
    running: '盲测中',
    no_runs: '没过关 · 次数用完',
    closed: '悬赏已结束',
    pass_private: '过关 · 公开后领奖',
    more: '过关 · 要补充内容',
    review: '过关 · 等审核',
    approved: '审核通过 · 奖励发放中',
    awarded: '拿到奖励 {reward}',
    rejected: '审核没通过',
    withdrawn: '已退出',
    disqualified: '参加作废',
  },
  foot: {
    /** `plural()` on {max}. */
    used: { one: '用了 {used} / {max} 次', other: '用了 {used} / {max} 次' },
    retryIn: '{gap}后可以再试',
    ends: '{date}截止',
    ended: '{date}结束',
    awarded: '{date}到账',
    view: '查看',
  },
  empty: { title: '还没参加过悬赏', body: '管理员出题，你建一个 Ree 来答。盲测全部答对，拿可提现的奖励。', browse: '看看进行中的悬赏' },
  browse: '看看进行中的悬赏',
  /** The mark a Ree wears on its owner's pages (v47 `reeMgmtHead`). */
  mark: { entered: '参加悬赏中', won: '拿过悬赏奖励' },
  /** What a Ree's own pages say about its bounty. */
  ree: {
    view: '看悬赏',
    knowledge: '这个 Ree 在参加悬赏「{bounty}」。每次盲测开始时给知识拍快照：现在加或改的知识，下一次盲测才算，正在跑的那次不受影响。',
    trash: '这个 Ree 在参加悬赏。移走的来源不参与之后的盲测；正在跑的那次照用开始时的快照。',
    entered: '它在参加悬赏；要拿奖励得先公开并发布。',
    won: '这个 Ree 拿了悬赏「{bounty}」的奖励，要保持公开到 {date}。提前转私有或删除不追回奖励，但你以后不能再参加悬赏。',
    wonShort: '这个 Ree 拿了悬赏「{bounty}」的奖励。提前转私有或删除不追回奖励，但你以后不能再参加悬赏。',
    delete: '它在参加悬赏「{bounty}」。删除后这次参加作废，已扣的盲测费不退。',
    unpublish: '暂停发布',
    unpublishNote: '从 Explore 下架，只有你能问。',
    card: {
      title: '悬赏',
      won: '拿到奖励 {reward} · {date}',
      /** `plural()` on {days}. */
      keep: { one: '要公开到 {date} · 还剩 {days} 天', other: '要公开到 {date} · 还剩 {days} 天' },
      kept: '公开要求已经满了',
      noMore: '拿过奖励的 Ree 不能再参加别的悬赏。',
      snapshot: '每次盲测开始时拍知识快照。',
      retryAt: '{when} 后可以再试。',
      /** `plural()` on {n}. */
      failed: { one: '没过关 {passed} / {total} · 还能跑 {n} 次', other: '没过关 {passed} / {total} · 还能跑 {n} 次' },
      noRuns: '没过关 {passed} / {total} · 次数用完',
    },
  },
  /** 试问's 「和这些不一样」 rows (v47 try page). */
  differ: {
    selfTest: '发布前自测',
    selfTestNote: '发布时自动出题、自动评分。试问由你自己提问，不评分。',
    bounty: '悬赏盲测',
    bountyNote: '试问不会用掉盲测次数，也看不到盲测题目。',
  },
};

export const en: Shape<typeof zh> = {
  stats: { label: 'My bounties', inReview: 'reward in review', paidOut: 'paid out', spent: 'credits spent on runs', entered: 'bounties entered' },
  snap: '{ree} · snapshot {date}',
  noSnap: '{ree} · no run yet',
  runs: { label: 'Runs', n: '#', when: 'When', score: 'Score', passed: 'Passed', credits: 'credits', result: 'Result' },
  result: { passed: 'Passed', failed: 'Failed', error: 'Refunded · error', cancelled: 'Refunded', open: 'Running' },
  failedLeft: { one: 'Not passed · {n} run left', other: 'Not passed · {n} runs left' },
  badge: {
    joined: 'Entered · no run yet',
    running: 'Running',
    no_runs: 'Not passed · no runs left',
    closed: 'Bounty ended',
    pass_private: 'Passed · make public to collect',
    more: 'Passed · more needed',
    review: 'Passed · in review',
    approved: 'Approved · reward on its way',
    awarded: 'Won {reward}',
    rejected: 'Not approved',
    withdrawn: 'Withdrawn',
    disqualified: 'Entry void',
  },
  foot: {
    used: { one: '{used} of {max} run used', other: '{used} of {max} runs used' },
    retryIn: 'Try again in {gap}',
    ends: 'ends {date}',
    ended: 'ended {date}',
    awarded: 'paid {date}',
    view: 'View',
  },
  empty: { title: 'No bounties entered yet', body: 'Admins set the questions; you build a Ree to answer them. Pass every question in the blind test to win a withdrawable reward.', browse: 'Browse open bounties' },
  browse: 'Browse open bounties',
  mark: { entered: 'In a bounty', won: 'Bounty winner' },
  ree: {
    view: 'View bounty',
    knowledge: 'This Ree is in the bounty “{bounty}”. Each run snapshots the knowledge when it starts: what you add or change now counts from the next run, not one already going.',
    trash: 'This Ree is in a bounty. Removed sources won’t be in later runs; a run already going keeps its snapshot.',
    entered: 'It’s in a bounty; to collect the reward it must be public and published.',
    won: 'This Ree won the “{bounty}” bounty and must stay public until {date}. Making it private or deleting it sooner won’t claw back the reward, but you can’t enter bounties again.',
    wonShort: 'This Ree won the “{bounty}” bounty. Making it private or deleting it sooner won’t claw back the reward, but you can’t enter bounties again.',
    delete: 'It’s in the “{bounty}” bounty. Deleting it withdraws the entry; run fees already paid aren’t refunded.',
    unpublish: 'Unpublish',
    unpublishNote: 'Leaves Explore; only you can ask it.',
    card: {
      title: 'Bounty',
      won: 'Won {reward} · {date}',
      keep: { one: 'Public until {date} · {days} day to go', other: 'Public until {date} · {days} days to go' },
      kept: 'It has stayed public as long as required',
      noMore: 'A Ree that has won can’t enter another bounty.',
      snapshot: 'Each run snapshots the knowledge when it starts.',
      retryAt: 'Next run after {when}.',
      failed: { one: 'Failed {passed}/{total} · {n} run left', other: 'Failed {passed}/{total} · {n} runs left' },
      noRuns: 'Failed {passed}/{total} · no runs left',
    },
  },
  differ: {
    selfTest: 'Self-test before publishing',
    selfTestNote: 'Runs its own questions and grades them when you publish. A try uses your question and isn’t graded.',
    bounty: 'Bounty blind test',
    bountyNote: 'A try never uses a blind-test run and never shows its questions.',
  },
};
