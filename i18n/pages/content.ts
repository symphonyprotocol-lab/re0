import type { Shape } from '@/i18n/format';

/**
 * The new shared cards, answers and source panel (components/content).
 * Only what is new here: everything else they say is in `posts`,
 * `discover.card`, `chat`, `rees.favorite` and `share`.
 */
export const zh = {
  post: {
    /** The ways in to a post with answers, as one link. */
    viewAnswers: '{n} 个 Ree 回答了 · 查看全部',
    noAnswer: '还没有 Ree 能回答',
    noAnswerBody: '它会出现在"待回答"里，给创作者参考。',
    privateNoAnswer: '没有 Ree 回答这次提问',
    privateNoAnswerBody: '这是私密提问，只有你能看到，不会出现在"待回答"里。',
    signInToSave: '登录后收藏',
  },
  ree: {
    noRating: '暂无评价',
    helpful: '{n}% 有帮助',
    answers: '{n} 个回答',
  },
  images: { previous: '上一张', next: '下一张' },
  share: {
    unpublishedTitle: '发布后才能分享',
    unpublishedBody: '它已设为公开，但还没发布，分享链接现在打不开。在设置的「发布与定价」里发布后就能分享。',
    moderatedTitle: '暂时不能分享',
  },
};

export const en: Shape<typeof zh> = {
  post: {
    viewAnswers: 'Answers: {n} · See all',
    noAnswer: 'No Ree can answer this yet',
    noAnswerBody: 'It is listed under Unanswered, for creators to see.',
    privateNoAnswer: 'No Ree answered this question',
    privateNoAnswerBody: 'It is private: only you see it, and it is never listed under Unanswered.',
    signInToSave: 'Sign in to save',
  },
  ree: {
    noRating: 'No ratings yet',
    helpful: '{n}% helpful',
    answers: 'Answers: {n}',
  },
  images: { previous: 'Previous', next: 'Next' },
  share: {
    unpublishedTitle: 'Publish it to share',
    unpublishedBody: 'It’s public but not published, so its share link won’t open yet. Publish it under Publishing and pricing in Settings.',
    moderatedTitle: 'It can’t be shared right now',
  },
};
