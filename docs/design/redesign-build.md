# 改版实施指南

给把线上页面换成新设计的人看。设计以 [agent-first-ui/re0-redesign.html](agent-first-ui/re0-redesign.html)（v45）为准，产品决定看 [agent-first.md](agent-first.md) §1.1、§1.2 和 §15，这里不重复。**直接替换原来的页面**，不做并行版本，也不加开关。

## 进度

| 部分 | 状态 |
| --- | --- |
| 样式变量、共用组件、站点框架（顶栏、头像菜单、手机菜单、页脚） | 新 |
| 首页 `/` | 新 |
| 发帖窗口 `?compose=…`（任何页面都能打开） | 新，用共用提问框 |
| 帖子流 `/?tab=…`、帖子搜索 `/?q=…`、频道列表 `/?tab=channels` | 旧样式，等 Explore 的「帖子」标签 |
| 其他用户页面，包括 `/login` 和 `/s/[slug]` | 旧样式；前者在新框架里，后两个有自己的框架 |
| 管理后台 | 这次不改 |

换完一页就更新这张表。

## 文件放哪

| 内容 | 位置 |
| --- | --- |
| 样式变量（唯一的来源） | `app/globals.css` 的第二个 `@theme static` |
| 共用组件 | `components/ui/kit/`：`parts.tsx`（没有状态，服务端组件也能用）、`dialog.tsx`、`menu.tsx`、`choices.tsx`；样式在 `kit.css` |
| 提问框 | `components/ask/`：`ask-box.tsx`、`ask-dialog.tsx`（发帖窗口）、`compose-link.tsx`、`rules.ts`（网址、发送内容和提示）、`flow.ts`（发送、引用和查找的每一步）、`drafts.ts`（草稿）；输入法判断在 `lib/client/ime.ts` |
| 站点框架 | `components/shell/site-frame.tsx` 和 `site-frame.css` |
| 首页和气泡墙 | `components/home/`；数据在 `lib/services/home.ts`，规则在 `lib/domain/home.ts` |
| 页面自己的组件和样式 | `components/<页面>/`，一个 CSS 文件，类名用同一个前缀 |
| 文案 | 每组页面新建一个 `i18n/pages/<页面>.ts`，再加进 `i18n/index.ts` 的 `redesign`。框架和共用组件的在 `ui.ts` |

## 换一个页面

```tsx
import { UI_ROOT } from '@/components/ui/kit/root';

<main className={`${UI_ROOT} ui-page`}>
  <div className="ui-page-in">…</div>
</main>
```

- `UI_ROOT` 是新样式的范围，也会载入 Nunito。共用组件只在它里面有样式。放在最外层的新元素上，**不要包住旧页面**。
- `.ui-page` 必须是页面最外层的元素（`.app-main` 的直接子元素）。框架看到它才会给整个宽度和新背景；没有它就当旧页面，放进 1008px 的白色列里。放在 `Suspense` 里没问题，外面不要再套 `div`。
- `.ui-page-in` 是普通页面的内容列（最宽 1152px，含两侧边距）。
- 新页面不用 `Topbar` 和 `FeedColumns`。最后一个用它们的页面换完后，删掉这两个组件、`shell.css` 和 `columns.css`。
- 新页面也不要引入旧的 CSS 文件，包括间接引入：旧组件通常会带上自己的 CSS。

### 样式变量

变量名都带 `re`，和旧的颜色分开。CSS 里写 `var(--color-re-ink)`，Tailwind 里写 `text-re-ink`、`bg-re-card`、`rounded-re-card`、`shadow-re-md`。

- 页面里不写颜色值，缺了就加到 `globals.css`，并和设计规范核对。
- `coral-500` 只做装饰和 24px 以上的数字；按钮、链接和文字用 `coral-600`，悬停用 `coral-700`。`c1`–`c6` 只用在头像、圆点和图表上。
- 尺寸用 px。根字号是 14px，所以 `p-4`、`text-sm` 这类 rem 单位会比平时小。
- 字号用现成的类：`ui-num`、`ui-h1`、`ui-h2`、`ui-lede`、`ui-h3`、`ui-small`、`ui-micro`。
- `kit.css` 不在任何 layer 里：Tailwind 的类可以给共用组件加外边距、宽度，但改不了它已经定下的样式。需要新样子时，给组件加一种，不要在页面里覆盖。

### 共用组件

| 用途 | 组件 |
| --- | --- |
| 按钮 | `Button`、`IconButton`；像按钮的链接用 `buttonClass('primary')`。一屏只放一个主按钮 |
| 链接 | `WorkspaceLink` 加 `ui-link`。它会处理语言网址和预取，不要直接用 `next/link` |
| 表单 | `Field`（标签、提示、错误）、`Input`、`Textarea`、`Select`、`Checkbox`、`Switch`（立刻生效的开关） |
| 切换 | `LinkTabs`（每个标签是一个网址，能被抓取；打开另一个页面时加 `toTop`，从页面顶部开始）、`Tabs`（页面内切换）、`Segmented`（二选一）；筛选用 `ui-chip` 加 `aria-pressed` |
| 展示 | `Badge`、`Card`、`Note`（`.note`）。`Note` 只有在内容是刚出现的时候才加 `role` |
| 弹窗、菜单 | `Dialog`、`ConfirmDialog`、`Menu`。键盘操作和焦点已经处理好。`Dialog` 自带 `UI_ROOT`，旧页面也能打开它 |
| 提示 | `useToast()`。在框架里自动是新样式，在后台和登录页还是旧样式 |
| 翻页和状态 | `Pagination`、`Loading`、`SkeletonCard`、`StateCard`（空状态和加载失败，`actions` 里一定要给下一步） |
| Ree 和问答 | `ReeMarkAvatar`、`QuestionBubble`、`AnswerBubble`、`Citation`。长回答或者有标题、列表的，用文章排版 |

Ree 没有头像时的两个字和颜色由 `lib/domain/ree-mark.ts` 决定：主人选过颜色就用选的，没选过就按 id 固定取一个，所以要把 `ree.color` 传给头像。默认封面（`components/rees/default-cover.tsx`，由视频下线的 PR 加入）现在用的是另一套颜色和取字规则，已定：封面也改用 `ree-mark.ts`，等 #289 和 #291 都合并后单独改。

### 加载速度和布局跳动

- 首屏需要的内容放在第一次响应里，只把下面的部分放进 `Suspense`。首页的写法见 `app/(product)/page.tsx`。
- 加载状态要和加载完的页面一样宽：整页都要等数据的新页面，`fallback` 的最外层也要有 `ui-page`。
- 两个页面共用的 metadata 放在单独的文件里，不引入任何界面代码（例如 `lib/home-metadata.ts`）。从另一个页面文件引入，会把它的代码和样式也带进来。
- 不要在新页面里引入旧组件。服务端组件用 `next/dynamic` 拆不开，它的代码和样式仍然会一起加载。
- 提问框在要打开时才加载。新加的入口用 `openingAsk` 和 `preloadsAskBox`（`compose-link.tsx`），这样点击时通常已经加载好。
- `npm run build` 列出的 First Load JS 不含布局里的代码，不能用来比较前后大小。要看浏览器实际下载了多少。

### 吸顶

站点顶栏不吸顶。一个页面最多有一条自己的吸顶条，贴在最上面（`.ui-sticky`，吸住时加 `is-stuck`），手机上不超过约 100px。进入和退出用两个不同的滚动位置，免得来回抖。

## 提问框

`AskBox` 给三个地方用：首页的发帖窗口（已接上）、Ree 页、登录后的分享页。后两处换新样式时，用它替换 `components/posts/ree-ask.tsx`：

```tsx
<AskBox
  owner={user?.id ?? null}
  ree={{ id, name, option, takesPosts }}
  draftKey={askDraftKey(slug)}
  loginHref={signedIn ? null : loginHref}
  onPublished={reportConversion}
/>
```

- 公开和私密是同一个表单，切换时保留问题、补充说明和图片。匿名、提到的 Ree 和引用只用于公开提问，私密提问既不显示也不发送。
- 公开和私密各有自己的发送令牌（`tokenFor`）。响应丢失后再发同样的内容，会打开原来那一条；切到另一种再切回来也一样。内容变了或发送成功后，只换这一种的令牌。
- 草稿放在这个标签页的 `sessionStorage` 里，登录回来后放回框里，**不会自动发送**。读写都要用 `drafts.ts`，不要直接碰 `sessionStorage`：
  - 草稿会记下归属：账号 id；访客是 `null`。不存名字和邮箱。登录后能看到自己的草稿，或登录前写的草稿（随后归到自己的账号）。别的账号的草稿会删掉，不显示；访客看不到账号的草稿，原账号登录回来后还在。没有归属的旧草稿直接丢掉。
  - 换账号时，提问框会重新创建，原来的文字不会留在页面上。
  - 存成私密的首页草稿，从哪里打开都还是私密；只有点首页的「公开问」、在窗口里切到公开，或清空文字，才会变。从「私下问」打开时，一定是私密。
  - 旧的 Ree 提问框也用同一套，换页面时草稿不会丢。退出登录时全部清掉。
- 引用确实找不到或不可见时，不能发布。网络、限流或服务器出错时，保留文字，可以重试，也可以直接发布，由服务端检查。
- 按 Enter 或 Cmd/Ctrl+Enter 发送前，要先用 `isEnterKey` 或 `isSendKey` 判断，这样输入法确认用的 Enter 不会触发发送。推荐 Ree 和首页预览会等输入法输完字再查，同样的文字不会马上重复查。
- 同一页的示例问题用 `prefillAsk(draftKey, text)` 填进去。
- **问题不放进网址。** 找推荐的 Ree、预览和发送都放在请求正文里。唯一的例外是搜索：首页按回车或点「发送」，会打开 `/explore?q=…`（已定，见 agent-first.md §1.1）。公开问、私下问和登录都不走这个链接。`?ask=` 只给原来就在用的链接，不要再加新的。
- 分享页的免登录提问（`visitor-ask.tsx`）是另一套规则，不在 `AskBox` 里，要保留。
- 字数、余额、价格、次数和权限都由服务端决定，提问框只是提前提示。
- 旧页面都换完后，删掉 `composer.tsx` 里的旧表单、`ree-ask.tsx` 和 `ree-picker.tsx`，其中用到的共用规则已经在 `rules.ts` 里。

## 首页和帖子流

- `/` 是新首页。`/?tab=for_you|latest|unanswered|channels` 和 `/?q=…` 还是原来的帖子流，网址没变。它是单独的页面 `app/(product)/posts-feed`（组件在 `components/posts/posts-feed.tsx`），由 `middleware.ts` 在原来的网址上显示，这样首页不用下载它的代码和样式。`/posts-feed` 不是公开网址，直接打开会跳到 `/`。首页和各个标签的 canonical 与 hreflang 也没变；搜索结果页照旧不收录。
- `/?compose=…` 打开首页和发帖窗口。`/talk` 等旧链接照常能用。
- `/explore?tab=posts` 原来跳到 `/`，现在由 `middleware.ts` 转到 `/?tab=for_you`。
- 首页下方的「大家在问」不在 v45 里。它放了帖子流、频道和帖子搜索的入口，也让屏幕阅读器和搜索引擎能读到真实的问答和链接。

**Explore 做好「帖子」标签后：**

1. 把 `PostsFeed` 的功能搬过去：三种排序、帖子搜索、频道、分享卡、发帖。
2. 把 `/?tab=…` 和 `/?q=…` 重定向到新网址，保留语言前缀和参数。
3. 删掉 `posts-feed` 页面、`lib/domain/posts-view.ts` 和 `middleware.ts` 里的三处规则，以及 Explore 现在的反向跳转（`tab=posts`、`tab=unanswered` → `/`），否则会循环。
4. 首页的入口改指向新网址。

**预览限额（数字暂定）。** 首页预览先检查自己的限额，再计入搜索的总限额，所以需要付费的调用总数不会变多。按 IP 和账号分别计算，每分钟最多 10 次；如果搜索限额的三分之一（向下取整）更少，就用这个数，是 0 就不预览。后台改了搜索限额，这里也会跟着变。预览超限时，不占用搜索限额，也不会去搜索；页面会提示点「发送」照样能搜索。规则在 `previewLimit` 和 `allowPreview`。

**统计和气泡墙。** 统计只算公开 Ree（`publicRee()`），缓存一小时；读不到时不显示。气泡墙的条件都写在 `lib/services/home.ts` 的 `onWall()`，**只能收紧，不能放宽**。缓存的只是回答的 id，每次请求都会按这些条件重新查一遍，所以内容下架、隐藏、删除或转成私密后，下一次请求就不再出现。语言看文字本身：`post.lang` 是作者的账号语言，不是帖子的语言。内容不够时不重复，用没有文字的图形补上。

## 新旧样式同时存在

Next 换页后不会卸载上一页的 CSS，所以两边都不能影响对方：

- 新的 CSS 不能和旧的用同一个类名，哪怕只是碰巧。`tests/unit/redesign-styles.test.ts` 会检查；**新加的 CSS 文件要写进它的 `NEW`**。
- `workspace-motion.css` 的全局规则（按钮悬停、焦点、弹窗动画）跳过 `.ui` 里的内容。以后再加这类规则，也要加上 `:not(:where(.ui, .ui *))`。
- `.ui` 里的新规则不直接写标签名。`kit.css` 里那几条基础规则除外。
- 旧页面如果按视口算高度，要减去 62px 的顶栏（`--site-top`），还要检查会不会和页脚重叠。知识库列表和来源预览已经在 `shell.css` 里处理了。
- 删旧 CSS 之前，先在整个仓库里搜类名，后台也可能在用。
- Vitest 里没有 `next/font`，测试用的替身在 `tests/fixtures/next-font.ts`。用新字体时加进去。

## 每页要检查的

- [ ] 对照线上代码：设计稿没画的功能都还在，原来的网址、参数、跳转和返回位置都能用
- [ ] 权限和额度仍由服务端检查；私有页面照旧 `noindex`、跳转登录
- [ ] 中英文，固定 390、768、1440 宽度，没有横向滚动。用 `scrollWidth` 和设定的宽度比，不要和 `innerWidth` 比：内容溢出时，它会跟着变大
- [ ] 只用键盘能操作，焦点看得见；弹窗和菜单关掉后，焦点回到原来的按钮
- [ ] 每个输入框和图标按钮都有名字；触屏上按钮至少 44px；输入框字号 16px，免得 iOS 放大页面
- [ ] 开启减少动态效果后没有动画，内容完整
- [ ] 加载中、空、出错和限流都有提示和下一步
- [ ] 控制台没有报错，CSP 没有拦截
- [ ] 只有一个 `h1`；公开页面的 canonical、hreflang、结构化数据和能抓取的链接都在
- [ ] 从旧页面点进来、再点回去，两边样式都正常；抽查一个后台页面
- [ ] 浏览器实际下载的 JS、CSS 和字体，以及 FCP、LCP、CLS，都和改之前比较（两次用同样的方式构建）
- [ ] `npm run typecheck`、`./scripts/test-integration.sh`、`npm run build` 都通过

## 需要先商量的文件

- 会影响所有页面：`app/layout.tsx`、`app/(product)/layout.tsx`、`app/globals.css`、`components/shell/**`、`components/ui/**`（包括 `kit/`）、`components/ask/**`、`middleware.ts`
- 只加自己的一行，其他不动：`i18n/index.ts`、`tests/unit/redesign-styles.test.ts` 的 `NEW`、`tests/fixtures/next-font.ts`
- 视频下线由另一个 PR 处理：视频相关的代码、默认封面、Ree 卡片、CSP、依赖和定时任务

数据只加不删：任何迁移都要先问用户，不删除、改写或清理已有的数据和文件。不部署 Preview。PR 合进 `rebuild`，由用户合并和发布；每次发布都会带上 `rebuild` 里的全部内容。
