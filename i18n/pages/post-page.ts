import type { Shape } from '@/i18n/format';

/** A post's and a channel's page in the new design (components/post-page). What they already said is in `posts`. */
export const zh = {
  more: '更多操作',
  /** These open the post window on 公开, so they say so. */
  rephrase: '换个说法，公开再问',
  postAnew: '另发一条公开帖子',
  trashed: '已移到回收站',
  restored: '已恢复',
  channelIntro: '带 #{name} 的公开帖子，从新到旧。',
};

export const en: Shape<typeof zh> = {
  more: 'More actions',
  rephrase: 'Ask it another way, in public',
  postAnew: 'Start another public post',
  trashed: 'Moved to the trash',
  restored: 'Restored',
  channelIntro: 'Public posts tagged #{name}, newest first.',
};
