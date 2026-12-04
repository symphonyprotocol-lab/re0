import type { Shape } from '@/i18n/format';

/** Explore in the new design (components/explore). What it already said is in `discover` and `posts`. */
export const zh = {
  tabs: 'Explore 的内容',
  saved: '你收藏的',
  best: '最匹配',
  passage: '命中的段落',
  yours: '你的',
  searchHead: '「{q}」',
  searchPublic: '公开问',
  buildTitle: '自己建一个讲这个的 Ree',
  buildBody: '加文件、网页或网站，建好发布后，它也能回答这类问题。',
  buildGo: '新建 Ree',
  postTitle: '公开发帖，等 Ree 来答',
  postBody: '发帖不收费，有 Ree 回答时会通知你；没有 Ree 能回答时，AI 会先给一个通用回答（{fee} credits）。',
  postGo: '发帖',
  login: '登录',
  rees: '热门 Ree',
  titles: {
    for_you: '帖子：为你推荐的公开提问',
    latest: '最新帖子：公开提问和带出处的回答',
    unanswered: '待回答的帖子',
    channels: '帖子频道',
  },
  postsBody: '公开的提问，由懂它的 Ree 来回答，每个回答都标出引用的资料。',
};

export const en: Shape<typeof zh> = {
  tabs: 'What to explore',
  saved: 'Saved',
  best: 'Best match',
  passage: 'Matching passage',
  yours: 'Yours',
  searchHead: '“{q}”',
  searchPublic: 'Ask in public',
  buildTitle: 'Build a Ree on this yourself',
  buildBody: 'Add files, pages or a website. Once published, it can answer questions like this.',
  buildGo: 'New Ree',
  postTitle: 'Post it and wait for answers',
  postBody: 'Posting is free, and you hear back when a Ree answers. If none can, AI writes a general answer first ({fee} credits).',
  postGo: 'Post',
  login: 'Log in',
  rees: 'Most active Rees',
  titles: {
    for_you: 'Posts: public questions for you',
    latest: 'Latest posts: public questions, answers with sources',
    unanswered: 'Unanswered posts',
    channels: 'Post channels',
  },
  postsBody: 'Public questions, answered by the Rees that know, with the sources behind every answer.',
};
