import type { Shape } from '@/i18n/format';

/** A Ree's page in the new design (components/ree-page). What it already said is in `discover.public` and `posts`. */
export const zh = {
  updated: '{time}更新',
  tryAsking: '可以这样问',
  knowledge: '知识概况',
  knowledgeNote: '知识正文由创作者管理，不公开。',
  own: '这是你的 Ree',
  published: '公开 · 已发布',
  settings: '设置',
  knowledgeBase: '知识库',
  statistics: '统计',
  preview: '用访客身份看',
  ask: '问它',
  price: '每次 {n} credits',
};

export const en: Shape<typeof zh> = {
  updated: 'updated {time}',
  tryAsking: 'Try asking',
  knowledge: 'What it knows',
  knowledgeNote: 'The creator manages the knowledge. Its text is not public.',
  own: 'This is your Ree',
  published: 'Public · published',
  settings: 'Settings',
  knowledgeBase: 'Knowledge',
  statistics: 'Statistics',
  preview: 'View as a visitor',
  ask: 'Ask',
  price: '{n} credits / answer',
};
