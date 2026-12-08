import type { Shape } from '@/i18n/format';

/**
 * An answer's pieces (components/posts/answer-parts.tsx) on the post page and
 * 试问 -- what is left of the conversation pages' strings -- and the top-up
 * link the knowledge dialogs share.
 */
export const zh = {
  citation: '查看引用 {n}',
  failed: '回答没有完成，预留的 credits 已退回。',
  /** A cited Ree that has since been deleted. */
  removedRee: '已移除的 Ree',
  drawer: {
    title: '答案，从这里来。',
    note: '这是与当前回答关联的引用片段，不是完整知识正文。音频引用显示时间戳，代码引用显示文件与行号。',
    source: '来源 {n}',
    copy: '复制引用',
    open: '打开来源',
  },
  insufficient: {
    topUp: '前往充值',
  },  /** 试问 (`/rees/[id]/chat`, components/rees/ree-try.tsx). */
  tryPage: {
    heading: '试问「{name}」',
    lede: '用自己的问题试试它的回答。',
    clear: '清空',
    label: '问「{name}」一个问题',
    placeholder: '问一个问题…',
    cost: '最多 {fee} credits · 没有回答不收费',
    send: '试问',
    sending: '提问中…',
    examples: '可以这样问',
    answering: '正在回答…',
    noAnswer: '它的知识里没有找到依据，没有收费。可以补充知识后再试。',
    failed: '这次没能回答，没有收费。请稍后再试。',
    open: '打开帖子',
    addKnowledge: '去补充知识',
    insufficient: '余额不足：需要 {needed} credits，当前 {balance}。',
    topUp: '去充值',
    tooLong: '问题最多 {max} 字。删短一点再问。',
    rate: '问得太快了，{n} 秒后再试。问题还在，没有收费。',
    sendFailed: '没有发出去，请稍后再试。',
    notReady: '知识还没有就绪，就绪后才能试问。',
    processing: { one: '{n} 个知识来源正在处理。有一个就绪就能试问，页面会自动更新。', other: '{n} 个知识来源正在处理。有一个就绪就能试问，页面会自动更新。' },
    toKnowledge: '去知识库',
    cleared: '已清空。',
    clearedSome: '已清空。正在回答的 {n} 条还在，答完后可以再清空。',
    empty: '还没有试问。问一个问题，看看它怎么回答。',
    footer: '最新的在最前，只显示最近 {n} 条。',
    rules: {
      title: '试问的规则',
      private: '只有你能看到，不计入公开回答数和排行。有回答的试问会算进你自己统计页的「成功回答」，清空后也不变。',
      fee: '每个回答 {fee} credits 基本费。问自己的 Ree 没有查询费；没有回答不收费。',
      post: '每个问题单独成帖，打开帖子可以追问。追问也按回答收费。',
    },
    differ: {
      title: '和这些不一样',
      visitor: '用访客身份看',
      visitorBody: '看访客打开 Ree 页会看到什么。',
    },
    clearDialog: {
      title: '清空全部试问？',
      body: '已完成的会被永久删除，不能恢复。',
      followups: '帖子里的追问一起删除，没显示的更早的试问也会删除。',
      keep: '正在回答的（包括追问）会保留。',
      ledger: '扣费记录保留，不会退款。',
      failed: '没有清空，请稍后再试。',
    },
  },
};

export const en: Shape<typeof zh> = {
  citation: 'View citation {n}',
  failed: 'The answer did not complete. The reserved credits were released.',
  removedRee: 'Removed Ree',
  drawer: {
    title: 'Here is where the answer comes from.',
    note: 'This is an answer-linked excerpt, not the entire source. Audio uses timestamps; code uses file paths and line numbers.',
    source: 'Source {n}',
    copy: 'Copy excerpt',
    open: 'Open source',
  },
  insufficient: {
    topUp: 'Add credits',
  },  tryPage: {
    heading: 'Try {name}',
    lede: 'Try its answers with your own questions.',
    clear: 'Clear',
    label: 'Ask {name} a question',
    placeholder: 'Ask a question…',
    cost: 'Up to {fee} credits · nothing charged without an answer',
    send: 'Ask',
    sending: 'Asking…',
    examples: 'Try asking',
    answering: 'Answering…',
    noAnswer: 'Nothing in its knowledge supports an answer, so nothing was charged. Add knowledge and try again.',
    failed: 'It could not answer this time, and nothing was charged. Try again later.',
    open: 'Open post',
    addKnowledge: 'Add knowledge',
    insufficient: 'Not enough credits: {needed} needed, {balance} available.',
    topUp: 'Top up',
    tooLong: 'Questions take up to {max} characters. Shorten it and ask again.',
    rate: 'Too many questions. Try again in {n} seconds. Your question is still here and nothing was charged.',
    sendFailed: 'It was not sent. Please try again.',
    notReady: 'Its knowledge is not ready yet. You can try it once it is.',
    processing: {
      one: '{n} knowledge source is processing. You can try it once it is ready; this page updates by itself.',
      other: '{n} knowledge sources are processing. You can try it once one is ready; this page updates by itself.',
    },
    toKnowledge: 'Go to Knowledge',
    cleared: 'Cleared.',
    clearedSome: 'Cleared. The {n} still being answered stays; you can clear it once it’s done.',
    empty: 'Nothing tried yet. Ask a question to see how it answers.',
    footer: 'Newest first. Only the latest {n} are shown.',
    rules: {
      title: 'How tries work',
      private: 'Only you see them. They don’t count toward the public answer count or rankings. Answered tries do count under “Answers” on your own Stats page, and clearing them doesn’t change that.',
      fee: '{fee}-credit base fee per answer. Your own Ree has no creator fee, and no answer means no charge.',
      post: 'Each question is its own post. Open it to follow up; follow-up answers cost the same.',
    },
    differ: {
      title: 'Not the same as',
      visitor: 'View as visitor',
      visitorBody: 'Shows what visitors see on the Ree page.',
    },
    clearDialog: {
      title: 'Clear every try?',
      body: 'Finished ones are deleted for good and can’t be restored.',
      followups: 'Follow-ups go with their posts, and so do older tries not shown here.',
      keep: 'Anything still being answered stays, follow-ups included.',
      ledger: 'Charge records are kept, and nothing is refunded.',
      failed: 'It wasn’t cleared. Please try again.',
    },
  },
};
