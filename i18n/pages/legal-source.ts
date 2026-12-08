import type { Shape } from '@/i18n/format';

/**
 * `/legal/source` (来源策略, docs/design/agent-first.md §7.1, U19): the
 * rules for content fetched from websites, the policy table itself (read
 * live from `source_policy`, so it is public), how re0 fetches pages,
 * uploads, site owners and changes. The tab, eyebrow and footer link are
 * in public-pages.ts and ui.ts with the other legal pages'.
 *
 * `fetch` states only what the code does today; change it with the code:
 *   1. public addresses, no logins or cookies: lib/infra/connectors/http.ts
 *      (`assertFetchable`, `publicOnlyDispatcher`, credentials dropped on a
 *      change of origin); the GitHub exception: connectors/github.ts (the
 *      owner's `github_connection` token for what it can see).
 *   2. robots.txt: the `re0-knowledge` group, else `*` (robots.ts
 *      `parseRobots`); a disallowed page, redirect hop or sitemap is never
 *      requested (web.ts passes `robotsCheck` as http.ts `beforeRequest`);
 *      while robots.txt can't be reached nothing on that site is fetched
 *      and the source fails as `robots_unreachable`, to be reprocessed by
 *      its owner (robots.ts `fetchRobots`).
 *   3. a bot check stops the fetch and is never kept, no paywalls got
 *      around, refused or throttled pages not added: http.ts `botChallenge`
 *      (`bot_challenge`), 401/403 `source_forbidden`, 429 `rate_limited`;
 *      in a crawl a refused page is left out, and a bot check or a
 *      throttle, on a page or a sitemap, ends the crawl keeping what was
 *      fetched (web.ts `crawlSite`, `sitemapPages`).
 *   4. a crawl stays under the starting path, at most {pages} pages,
 *      noindex skipped: web.ts `inScope`, `SITE_MAX_PAGES`
 *      (lib/constants.ts), `isNoIndex` (connectors/html.ts).
 *   5. the User-Agent names re0-knowledge: http.ts `USER_AGENT`.
 *
 * `table.reasons`: a Chinese sentence for a seeded row's English `reason`,
 * by domain; a row without one shows its English reason, labelled.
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
    allow: '可以用：不用署名，也不用勾选。',
    columns: { domain: '域名', rule: '规则', reason: '原因' },
    rule: { deny: '禁止', attribution: '需要署名', allow: '可以用' },
    credit: '简介里写其中一个：{names}',
    nameJoin: '、',
    englishReason: '原因（英文）：',
    reasons: {
      'mas.gov.sg': 'mas.gov.sg 的使用条款禁止转载它的内容。',
      'sso.agc.gov.sg': 'Singapore Statutes Online 允许署名后使用。',
    } as Record<string, string>,
    emptyTitle: '表里还没有网站',
    emptyNote: '所有网站都按「未核实」处理。',
  },
  fetch: {
    title: 're0 怎么抓网页',
    items: [
      '只抓公开地址的网页，不登录，也不带 cookie。只有一个例外：你连接了 GitHub 的话，re0 用你自己的 GitHub 登录读取它能看到的仓库。',
      '遵守 robots.txt：按其中写给 re0-knowledge 的规则；没有写给 re0-knowledge 的部分时，按写给所有爬虫（*）的规则。被禁止的网页不抓，重定向到被禁止网页的也不跟。robots.txt 暂时打不开时，这个网站的网页一律不抓，你可以稍后重新处理这个来源。',
      '遇到机器人检查就停下，不去破解，那个网页不会被收录；也不绕过付费墙。被网站拒绝或限流的网页不会被收录。抓整个网站时，遇到机器人检查或限流就在那里停止，已经抓到的网页保留。',
      '抓整个网站时，只抓起始地址所在路径下的网页，最多 {pages} 页，标了 noindex 的网页不收。',
      're0 在 User-Agent 里写明自己是 re0-knowledge。',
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
    allow: 'Allowed: no credit and nothing to tick.',
    columns: { domain: 'Domain', rule: 'Rule', reason: 'Reason' },
    rule: { deny: 'Not allowed', attribution: 'Attribution', allow: 'Allowed' },
    credit: 'Credit one of these in the intro: {names}',
    nameJoin: ', ',
    englishReason: 'Reason (in English): ',
    /* The reasons are written in English: nothing to translate. */
    reasons: {},
    emptyTitle: 'No sites in the table yet',
    emptyNote: 'Every site counts as unverified.',
  },
  fetch: {
    title: 'How re0 fetches pages',
    items: [
      'Only public addresses. re0 never logs in or sends cookies, except that a GitHub source you connect is read with your own GitHub sign-in, for the repositories it can see.',
      're0 follows robots.txt: the rules for re0-knowledge, or the rules for all crawlers (*) when robots.txt has no group for re0-knowledge. A disallowed page is not fetched, and neither is a redirect to one. While a site’s robots.txt can’t be reached, re0 fetches nothing from that site, and you can reprocess the source later.',
      'A bot check stops re0: it doesn’t solve it, and that page is not added. re0 doesn’t get around paywalls either. A page that is refused or throttled is not added. In a site crawl, a bot check or a throttle ends the crawl there, and the pages fetched so far are kept.',
      'A site crawl stays under the starting path, fetches at most {pages} pages, and skips pages marked noindex.',
      're0 names itself re0-knowledge in the User-Agent.',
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
