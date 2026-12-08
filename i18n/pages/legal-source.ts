import type { Shape } from '@/i18n/format';

/**
 * `/legal/source` (来源策略, docs/design/agent-first.md §7.1, U19): the
 * rules for content fetched from websites, the policy table itself (read
 * live from `source_policy`, so it is public), how re0 fetches pages,
 * uploads, site owners and changes. The tab, eyebrow and footer link are
 * in public-pages.ts and ui.ts with the other legal pages'.
 */
export const zh = {
  title: '来源策略',
  lede: '哪些网站的内容能进公开的 Ree、要怎么署名，以及 re0 怎么抓网页。',
  updated: '最近更新：2026 年 12 月 8 日',
  rules: {
    title: '三种规则',
    deny: { name: '禁止', body: '条款不允许转载的网站。这类来源不能进公开的 Ree，发布前会拦下来。' },
    attribution: { name: '需要署名', body: '可以用，但简介里要写明出处。' },
    unverified: { name: '未核实', body: '不在表里的网站。每次发布前由你确认有权使用，这次确认只对这一次发布有效。' },
  },
  table: {
    title: '现在的表',
    intro: '每一行对一个域名和它的所有子域名生效。这张表是公开的，这里显示的就是现在的表。',
    rule: { deny: '禁止', attribution: '需要署名', allow: '可以用' },
    emptyTitle: '表里还没有网站',
    emptyNote: '所有网站都按「未核实」处理。',
  },
  fetch: {
    title: 're0 怎么抓网页',
    items: [
      '只抓公开的网页。',
      '遵守 robots.txt 和网站的使用条款。',
      '抓得慢，一次一页。表里给网站定了抓取时间的，只在那个时间里抓。',
      '遇到网站的机器人检查，就自动停抓这个网站，只有管理员能重新打开。',
      '不登录，也不绕过付费墙。',
    ],
  },
  uploads: {
    title: '你上传的文件',
    body: 're0 看不到文件从哪来，发布前要你确认这些资料是你的，或者你有权用来做付费问答。这件事由你负责。',
  },
  owners: {
    title: '网站所有者',
    body: '如果你是网站的所有者，可以发邮件到 legal@re0.io，请 re0 把你的网站加进表里，标为「禁止」或「需要署名」，或者请 re0 下架用了你网站内容的 Ree。\n\nre0 核实请求后会更新这张表，并下架受影响的公开 Ree，或者请作者修改。',
  },
  changes: {
    title: '变更',
    body: 're0 了解到网站的条款后会更新这张表。改动从下一次发布检查开始生效；已经发布、受影响的 Ree 可能会被下架或被要求修改。',
  },
  footnote: '若中文版本与其他语言版本存在歧义，以中文版本为准。',
};

export const en: Shape<typeof zh> = {
  title: 'Source policy',
  lede: 'Which sites’ content can go into a public Ree, how to credit them, and how re0 fetches pages.',
  updated: 'Last updated: December 8, 2026',
  rules: {
    title: 'Three rules',
    deny: { name: 'Not allowed', body: 'Sites whose terms forbid republishing. They can’t be in a public Ree, and publishing is blocked.' },
    attribution: { name: 'Attribution', body: 'Allowed, but the intro must credit the source.' },
    unverified: { name: 'Unverified', body: 'Sites not in the table. Before each publish you confirm you have the right to use them, and that confirmation counts for that publish only.' },
  },
  table: {
    title: 'Current table',
    intro: 'Each row covers a domain and all of its subdomains. The table is public, and this is the table as it is now.',
    rule: { deny: 'Not allowed', attribution: 'Attribution', allow: 'Allowed' },
    emptyTitle: 'No sites in the table yet',
    emptyNote: 'Every site counts as unverified.',
  },
  fetch: {
    title: 'How re0 fetches pages',
    items: [
      'Only public pages.',
      'It follows robots.txt and the site’s terms.',
      'It fetches slowly, one page at a time. Where the table sets a schedule for a site, it fetches only then.',
      'When a site shows a bot check, re0 stops fetching it automatically. Only an admin can turn it back on.',
      'It never logs in or gets around paywalls.',
    ],
  },
  uploads: {
    title: 'Files you upload',
    body: 're0 can’t tell where uploads come from. Before publishing you confirm they’re yours or that you may use them for paid Q&A. You are responsible for that.',
  },
  owners: {
    title: 'For site owners',
    body: 'If you own a site, email legal@re0.io to ask re0 to add it to the table as not allowed or attribution, or to take down Rees that use its content.\n\nre0 checks the request, updates the table, and takes down affected public Rees or asks their authors to fix them.',
  },
  changes: {
    title: 'Changes',
    body: 're0 updates the table as it learns of sites’ terms. A change applies from the next publish check. Published Rees it affects may be taken down or asked to change.',
  },
  footnote: 'Where the Chinese and another language version differ, the Chinese version prevails.',
};
