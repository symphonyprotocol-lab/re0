import type { Shape } from '@/i18n/format';

/** The account's own pages in the new design (/settings, /settings/identity, /notifications, /activities): what the old pages had no words for. */
export const zh = {
  title: '账户',
  lede: '资料、余额、收入和 API key。',
  nav: { ledger: '收支明细', redeem: '兑换码', payouts: '收入和提现', api: 'API key 和 MCP' },
  failed: { title: '这一页没能打开', body: '出了点问题，请稍后再试。' },
  earned: '收入明细',
  ledger: { previous: '上一段', next: '下一段', apply: '应用', clear: '清除搜索', search: '搜索' },
  notices: {
    lede: '和你有关的事都会通知到这里，不另发邮件。',
    filter: '通知分类',
    groups: { all: '全部', posts: '帖子和回答', money: '收入和提现', account: '账号' },
    emptyGroup: '这里还没有通知',
    emptyGroupBody: '可以换个分类看看。',
    showAll: '看全部通知',
    explore: '去逛逛 Rees',
  },
  api: {
    clients: '客户端',
    codex: 'Codex',
    other: '其他客户端',
    codexNote: '写进 ~/.codex/config.toml，并把 Key 放进环境变量 RE0_API_KEY。',
  },
  invite: { title: '邀请朋友加入 re0' },
  activities: { tasksLede: '完成下面几步，熟悉 re0，同时领取赠送 credits。' },
};

export const en: Shape<typeof zh> = {
  title: 'Account',
  lede: 'Profile, balance, earnings and API keys.',
  nav: { ledger: 'Activity', redeem: 'Redeem', payouts: 'Payouts', api: 'API keys & MCP' },
  failed: { title: 'This page could not load', body: 'Something went wrong. Please try again.' },
  earned: 'Earned breakdown',
  ledger: { previous: 'Previous period', next: 'Next period', apply: 'Apply', clear: 'Clear search', search: 'Search' },
  notices: {
    lede: 'Everything that concerns you shows up here. No email is sent.',
    filter: 'Notification type',
    groups: { all: 'All', posts: 'Posts and answers', money: 'Money', account: 'Account' },
    emptyGroup: 'Nothing here yet',
    emptyGroupBody: 'Try another type.',
    showAll: 'Show all notifications',
    explore: 'Browse Rees',
  },
  api: {
    clients: 'Client',
    codex: 'Codex',
    other: 'Other clients',
    codexNote: 'Put this in ~/.codex/config.toml and the key in the RE0_API_KEY environment variable.',
  },
  invite: { title: 'Invite friends to re0' },
  activities: { tasksLede: 'Take these steps to get to know re0 and claim gift credits along the way.' },
};
