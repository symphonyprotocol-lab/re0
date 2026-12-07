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
    privateNoAnswer: '这次没有 Ree 能回答，没有收费。',
    privateNoAnswerBody: '这是私密提问，不会出现在「待回答」里。',
    signInToSave: '登录后收藏',
  },
  ree: {
    noRating: '暂无评价',
    helpful: '{n}% 有帮助',
    answers: '{n} 个回答',
  },
  images: { previous: '上一张', next: '下一张' },
  /** The source panel (source-panel.tsx), as v47 words it. */
  source: { title: '答案，从这里来', note: '这是 Ree 回答时引用的原文。知识正文不公开，作者能打开完整来源。' },
  share: {
    unpublishedTitle: '发布后才能分享',
    unpublishedBody: '它已设为公开，但还没发布，分享链接现在打不开。在设置的「发布与定价」里发布后就能分享。',
    moderatedTitle: '暂时不能分享',
    deletedBody: '这个 Ree 已经删除，不能分享。',
    qrLoading: '正在生成二维码…',
    qrFailed: '二维码没能生成，可以复制上面的链接。',
    /* The window's button when nothing can be done there (v47 dlg-mod). */
    gotIt: '知道了',
  },
};

export const en: Shape<typeof zh> = {
  post: {
    viewAnswers: 'Answers: {n} · See all',
    noAnswer: 'No Ree can answer this yet',
    noAnswerBody: 'It is listed under Unanswered, for creators to see.',
    privateNoAnswer: 'No Ree could answer, and you weren’t charged.',
    privateNoAnswerBody: 'It’s private, so it isn’t listed under Unanswered.',
    signInToSave: 'Sign in to save',
  },
  ree: {
    noRating: 'No ratings yet',
    helpful: '{n}% helpful',
    answers: 'Answers: {n}',
  },
  images: { previous: 'Previous', next: 'Next' },
  source: { title: 'Where this answer came from', note: 'This is the passage the Ree quoted when it answered. The full knowledge stays private; the creator can open the source.' },
  share: {
    unpublishedTitle: 'Publish it to share',
    unpublishedBody: 'It’s public but not published, so its share link won’t open yet. Publish it under Publishing and pricing in Settings.',
    moderatedTitle: 'It can’t be shared right now',
    deletedBody: 'This Ree has been deleted, so it can’t be shared.',
    qrLoading: 'Making the QR code…',
    qrFailed: 'The QR code could not be made. You can copy the link above.',
    gotIt: 'OK',
  },
};
