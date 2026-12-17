# 改版实施指南

给把线上页面换成新设计的人看。设计以 [agent-first-ui/re0-redesign.html](agent-first-ui/re0-redesign.html)（v45）为准，产品决定看 [agent-first.md](agent-first.md) §1.1、§1.2 和 §15，这里不重复。**直接替换原来的页面**，不做并行版本，也不加开关。

## 进度

| 部分 | 状态 |
| --- | --- |
| 样式变量、共用组件、站点框架（顶栏、头像菜单、手机菜单、页脚） | 新 |
| 首页 `/` | 新（含第 46–47 版：两种赚钱方式、吸顶的顶栏） |
| 发帖窗口 `?compose=…`（任何页面都能打开） | 新，用共用提问框 |
| Explore `/explore`：Ree 和「帖子」两个标签；帖子流、帖子搜索、频道在「帖子」标签 `/explore?posts=…` | 新（标签和帖子流；频道页还是旧样式） |
| 帖子页 `/p/[id]` | 新，按第 47 版设计稿逐个状态对过（宽 1440 和 390、中英文）；频道页 `/c/[name]` 还是旧样式 |
| Ree 页 `/r/[slug]`（回答、评论、介绍三个标签，作者条，访客的「登录后提问」） | 新（第 47 版；`components/ree-page/`，文案在 `i18n/pages/ree-page.ts`） |
| `/login` | 新，有自己的顶栏（`components/site/bare-top.tsx`） |
| `/pricing`、`/about`、`/checkout`、`/legal/*`、全站找不到页面，以及 `(site)` 的加载状态 | 新，共用 `components/site/public-page.tsx` |
| 分享页 `/s/[slug]`，和它的找不到、加载、出错状态 | 新（第 47 版；自己的框架 `components/share/share-frame.tsx`） |
| `/settings`（全部标签）、`/settings/identity`、`/notifications`、`/activities` | 新 |
| 新建 Ree `/rees/new` | 新，先创建再加知识（agent-first.md §3.1）。打开时就是设计稿的第 1 步（拖放区和「也可以加」）；第一次添加或点「下一步」时弹出「先起个名字」，只有里面的「创建」会建出 Ree，选好的资料留在页面上，创建后接着加进去；关掉窗口什么都不建（`components/ree-create/first-add.ts`） |
| 我的 Ree：`/rees`（含我的收藏）、知识库和来源预览、设置、统计、`/workspace/answers`、`/workspace/sources`，以及它们共用的 Ree 管理头 | 新 |
| `/rees/[id]/chat`（试问） | 新（第 47 版） |
| 其他用户页面 | 旧样式，在新框架里 |
| 管理后台 `/admin/*`：登录、首次安装、激活邀请、恢复和全部后台页面 | 新（设计稿「管理后台」；「管理后台 · 悬赏」、MCP 连接、来源策略还没有页面，导航里是不能点的项） |

换完一页就更新这张表。

## 文件放哪

| 内容 | 位置 |
| --- | --- |
| 样式变量（唯一的来源） | `app/globals.css` 的第二个 `@theme static` |
| 共用组件 | `components/ui/kit/`：`parts.tsx`（没有状态，服务端组件也能用）、`dialog.tsx`、`menu.tsx`、`choices.tsx`；样式在 `kit.css`。记录页的部件在 `records.tsx` 和 `records.css` |
| 管理后台 | `app/admin/`；框架、图标、弹窗和列表部件在 `components/admin/`（`console-shell`、`console-topbar`、`console-modal`、`console-icon`、`list-kit`、`list-client`），样式 `console.css`（`cn-`），各组页面自己的样式 `cn-<组>.css` |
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
- 新页面也不要引入旧的 CSS 文件，包括间接引入：旧组件通常会带上自己的 CSS。`DefaultCover` 是例外，新旧页面都能用。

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
| 页面外壳 | `Page`（`width`：`wide`、`narrow`、`list`；`busy`）、`PageHead`（`title`、`lede`、`aside`），在 `kit/page.tsx`。账户类页面的标题、加载和出错都用它们 |
| 详情页返回 | `PageBack`（`href`、`label`、`history`），在 `kit/back-link.tsx`，样式 `.ui-page-back` 在 `kit.css`：栏目顶上的「← 返回」文字链接（设计稿悬赏详情的 `text-l`）。`history` 为真时，退回到前面最近的另一个本站页面（`lib/client/history-back.ts` 判断：跳过同一页面的记录，如另一种语言、锚点和发帖窗口 `?compose=`；遇到登录页、API 或别的网站就停），否则去 `href`。帖子页、Ree 页、悬赏详情在用 |
| 复制 | `CopyField`（`label`、`value`、`copyLabel`、`copied`、`failed`），在 `kit/copy-field.tsx`：一行代码样式的值，加一个复制按钮（邀请链接） |
| 小变体 | `Pagination look="text"`（「上一页 · 第 n / m 页 · 下一页」）、`SkeletonCard kind="post" \| "person"`、`Badge tone="mute" \| "private"`、`Button small`、`Input` 加 `is-mono`、`.ui-page-in.is-wide` |
| Ree 和问答 | `ReeMarkAvatar`、`QuestionBubble`、`AnswerBubble`、`Citation`。长回答或者有标题、列表的，用文章排版 |
| 记录页（`records.tsx`） | 页头 `PageHead`、`EntityHead`、返回 `BackLink`；数字 `StatGrid`；筛选 `FilterBar`、`SearchField`、`FilterSelect`、`ChipBar`；表格 `DataTable`、`RowTitle`；分页 `ListFooter`、`PillSelect`；详情 `Panel`、`KeyValues`、`Who`、`TextAction`；图表 `BarChart`、`ToggleChips`；表单 `ChoiceCards`、`MiniInput`、`InlineFields`；其他 `Row`、`CodeBlock`、`Fine`。放在 `.ui-dense` 里就是后台的小尺寸 |

#### 顶栏和展示用的共用组件（用户 2026-12-04：能复用的都提成组件）

**顶栏只有一个。** 每个页面都由 `app/(product)/layout.tsx` 套上 `SiteFrame`（`components/shell/site-frame.tsx`），里面的 `SiteHeader` 画导航（Rees · 悬赏 · 价格 · 关于，登录后是 Rees · 悬赏 · 我的 Ree）、语言、登录和注册、通知和账号菜单。页面不要自己画顶栏，也不要在自己的 CSS 里改 `.site-top`。页面之间的不同用参数表示：

| 组件 | 参数 | 说明 |
| --- | --- | --- |
| `SiteFrame` | `user: ShellUser \| null`、`children` | 顶栏、页面、页脚、发帖窗口和提示。访客是 `null` |
| `SiteHeader` | `user`、`sticky?: boolean` | `sticky` 时一直在最上面，滚动后加阴影（`is-sticky` / `is-stuck`）。现在只有首页用，由 `SiteFrame` 按网址决定 |
| `currentPlace(path)` | 网址 | 当前页属于顶栏的哪一项：`rees`、`bounty`、`mine`、`pricing`、`about` 或 `null` |

分享页 `/s/[slug]` 按设计没有站点顶栏，用自己的 `ShareFrame`。

**展示用的部件**在 `components/ui/kit/showcase.tsx`，样式在 `showcase.css`，都在 `.ui` 根里用：

| 组件 | 参数 | 用在 |
| --- | --- | --- |
| `StatPills` | `label`（列表的读屏名字）、`items: { key, value, label, short?, title?, tone?: 'c1' \| 'c2' \| 'coral' }[]` | 首页的统计。数字会从 0 跑上来；手机上用 `short` |
| `CountUp` | `value` | 单独一个跑上来的数字，读屏直接读真实数字 |
| `Tag` | `tone?: 'mute' \| 'ok' \| 'coral'` | 官方、你的、即将上线、你定价 |
| `SectionTitle` | `id?`、`icon?`、`children` | 居中的小标题加图标（h2） |
| `FeatureCard` | `icon`、`tone?: 'coral' \| 'ok'`、`title`、`tag?`、`note?`、`noteIcon?`、`link: { href, label }`、`children` | 只提供一件事的卡片。只有链接文字是链接，点整张卡也能用 |
| `.ui-chip.is-float` | 类名 | 浮在页面上的小胶囊，比如首页的示例问题 |

**浏览用的部件**在 `components/ui/kit/discover.tsx`，样式在 `discover.css`，先给 Explore 画，Ree 页、我的 Ree、我的收藏、通知等页面也用：

| 组件 | 参数 | 用在 |
| --- | --- | --- |
| `TileGrid` | `id?`、`label?`（读屏名字）、`busy?`、`children` | Ree 卡片的网格：三列，1100px 以下两列，手机一列 |
| `ReeTile` | `label`、`href`、`cover`、`corner?`（封面右上角，比如收藏）、`coverBadges?`（封面左上角的状态，比如草稿、公开）、`avatar`、`name`、`owner?`、`intro?`、`question?`、`meta?: { key, icon?, hot?, label }[]`、`foot?`、`variant?: 'owner'`、`children?`（数字和页脚之间自己的几行） | 设计稿的 `.rcard`。只排版，不查数据；Explore 的 `foot` 是分类、价格和「问它」。`variant="owner"` 是我的 Ree 的 `.rcard.ocard`：间距更紧，页脚菜单向上打开；我的 Ree 在 `children` 里放来源状态和三个数字，`foot` 是知识库、统计、设置和更多 |
| `TileSkeleton` | `post?` | 卡片或帖子加载时的形状，只是外观；「正在加载」由列表说一次 |
| `ChipBar` | `label`、`group?`、`children` | 一行能横向滑动的筛选，里面放 `.ui-chip` 的链接或按钮；数字用 `<small>`。链接时是 `nav`，`group` 时是一组切换按钮（我的 Ree） |
| `SortPill` | `label`、`value`、`options: { key, label }[]`、`onChange`、`className?` | 列表的排序 |
| `TileNote` | `icon`、`title`、`body`、`coral?`、`children`（按钮） | 网格里的虚线卡片（设计稿 `.ocard.draft`）：我的 Ree 未完成的新 Ree，以及 `coral` 的「用 Claude / Codex 创建」 |
| `ArtEmpty` | `question`、`title`、`body?`、`actions?` | 没人能回答这个问题：问题的气泡、还没来的回答、说明和下一步 |

页签用 `choices.tsx` 的 `LinkTabs`（数字用 `count`），卡片大小的空状态和「太频繁」用 `StateCard`，药丸按钮用 `buttonClass('primary' | 'secondary', { small })`。

提问框用 `AskBox`（见下面「提问框」）。图标都在 `components/ui/icons.tsx`，路径照抄设计稿，线宽 1.9。新部件放进 kit 时，在这张表里加一行。

Ree 没有头像时的两个字和颜色由 `lib/domain/ree-mark.ts` 决定：主人选过颜色就用选的，没选过就按 id 固定取一个，所以要把 `ree.color` 传给头像。

### 共用的 Ree、帖子和回答

都在 `components/content/`，只用传进来的数据，不查询，也不含某个页面的样式。每个文件会带上自己的 CSS。都要放在 `UI_ROOT` 里（`SourcePanel` 和分享窗口自带）。

| 用途 | 组件 |
| --- | --- |
| Ree 卡片 | `ree-card.tsx`：`ReeCard`（外层用 `rcard-grid`，三列、两列、一列）、`ReeCover`（上传的封面或默认封面）。`lib/services/explore.ts` 的 `ReeCard` 可以直接传；数据少也行，没给的就不显示（必需的见 `ReeCardData`）。`state` 和 `actions` 必须传一个：传 `state` 时，卡片自带「提问」，只有能分享的 Ree 才有复制分享链接的按钮；传 `actions` 时，用它代替这两个按钮，不能是空的。`state` 的写法和 `ShareButton` 一样。`onFavorite` 在收藏或取消收藏被服务端接受后调用 |
| 帖子卡片 | `post-card.tsx`：`PostCard`，直接传 `PostView`。各种状态、投票、收藏和私密帖子的规则都在里面；别人看不到的帖子没有有帮助、收藏和复制链接。`footer` 可以多加一行，例如主人的置顶和隐藏；`mine` 是「我的帖子」的样子，`'trash'` 是回收站里的。内容和能不能看到都用最新传进来的 `post`，不用换 `key`。没发布的帖子，先显示状态，再显示回答。卡片只记投票和收藏（`post-marks.ts`）：投票的数字和读者有没有投总是一起换，收藏单独算；服务端的值变了就用新的，没变就保留读者刚做的。晚到的投票结果不会盖掉已经包含这次投票的新值（`acceptVote`）。**只比较值，服务端没有版本号，所以有这些限制：**在别处撤回后，服务端如果又变回原来的值，卡片看不出来，会继续显示旧的，下一次按可能没有效果；早先发出、晚到的数据如果和之前不同，会暂时盖掉刚投的票，下次加载才恢复（服务端一直有）；晚到的收藏结果可能盖掉更新的 |
| 帖子的各部分 | `post-parts.tsx`：`PostMeta`（`page` 是帖子页的样子：分类加公开或私密）、`Visibility`（公开、私密 · 仅你可见）、`QuoteStrip`（问题里「引用了」那一条）、`AuthorAvatar`（自己的 30px，别人的 26px）、`HashtagText`、`ChannelChips`、`QuoteCard`、`PostHelpful`、`PostSave`（`withLabel` 带文字）、`PostState`、`NoAnswer`、`useCopyPostLink`。别人能不能看到，用 `lib/domain/post.ts` 的 `isShared`，服务端也能用；`PostHelpful` 和 `PostSave` 自己会判断，看不到时不显示。`PostHelpful` 先自己显示新的投票，服务端接受后才调用 `onChange(vote, before)`（`before` 是按下时的投票，一起交给 `acceptVote`）；失败时退回最新的 `post`。按钮发的请求和每种回复的意思在 `requests.ts`；图片在 `post-images.tsx`（`PostImages`、`PostImageThumb`） |
| 回答 | `answer.tsx`：`AnswerArticle`（名字下面是「主人 · 价格」；`mentioned`、`added` 加「被 @」「新加」标签；`actions` 里没给的操作不显示）、`WaitingAnswer`（正在回答；给了 `text` 就是写到一半的气泡）、`Tag`（小标签，`paid` 是付费回答）、`useReeNote`（「主人 · n credits」）、`answerRee`；`answer-text.tsx`：`AnswerText`（`bare` 不要气泡；给了 `marker` 的摘要不显示 `[1]` 这样的编号）、`AnswerSources`（「[n] 标题」），只要正文和出处时用（例如试问） |
| AI 通用回答 | `ai-answer.tsx`：`AiRound`（各种状态）、`AiAnswerCard`（按设计稿只有「有帮助」和「复制」）、`AiGuide`（「想要有出处的回答？」：`lead` 放在最前面的选项，`label` 和 `children` 放一组 Ree） |
| 出处面板 | `source-panel.tsx`：`SourcePanel`。只有能管理这个知识库的人才传 `canOpen` |
| 短问答卡 | `thread-card.tsx`：`ThreadCard`（设计稿 `.fux`：谁、第几轮和工具一行，问题加粗，下面放提示或回答）、`ThreadReply`（`.fux-a`：回答者加粗，正文在左边竖线后）、`ThreadHeading`（「7 条追问」）。帖子页用它显示别人的追问 |
| 收藏和分享 | `favorite-button.tsx`：`FavoriteButton`，访客不传 `favorite`，主人自己的 Ree 不放；`share-button.tsx`：`ShareButton`。`state` 必填，用 `share-state.ts` 的 `shareStateOf(ree)` 算；只有列表里全是已公开、已发布的 Ree 时，才可以直接写 `"public"`。`settingsHref` 只传给主人 |
| 小组件 | `bits.tsx`：`Action`（小的文字操作，`icon` 可以不给）、`ConfirmAction`（原地确认，`icon` 可以不给）。正在保存时传 `disabled`：按了没反应，但焦点还在；还有 `Pending`（三个点）、`RoleTag`（官方、认证） |

```tsx
const [source, setSource] = useState<CitationSnapshot | null>(null);

<AnswerText text={entry.text} citations={entry.citations} onSource={setSource} />
<AnswerSources citations={entry.citations} onSource={setSource} />
<SourcePanel citation={source} ree={{ id, name, avatar, color }} canOpen onClose={() => setSource(null)} />

<div className="rcard-grid">
  {rees.map((ree) => <ReeCard key={ree.id} ree={ree} state="public" returnTo="/saved" favorite now={now} />)}
</div>
<PostCard post={post} signedIn={signedIn} now={now} />

{/* Ree 管理头 */}
<ShareButton ree={ree} state={shareStateOf(ree)} settingsHref={`/rees/${ree.id}/settings`} look="button" />
```

- `now` 是服务端渲染页面的时间，从服务端组件传下来，不要在客户端组件里用 `Date.now()`，否则两边的文字可能不一样。
- 回答最多 3 段、没有标题、列表、代码和表格时用气泡，否则用文章排版，由 `lib/domain/answer-blocks.ts` 自动判断。AI 回答和总结也用 `AnswerText`：AI 回答加 `plain` 和 `dashed`；总结用 `marker` 画出 `[A2]`，并且不显示 `[1]` 这样的数字，不用再加 `plain`。
- 表格最多 20 列；同一条回答里，所有表格加起来最多 1,000 格（表头也算，所有行按最宽的一行补齐，多出来的内容不会丢）。超过时原样显示文字，内容不会少。
- 这些按钮发出的请求都在 `requests.ts`，不在组件里。新的按钮也这样写，再用 `useOneAtATime` 防止连按。
- 旧的同类组件（`components/posts/post-card` 等）还给没换的页面用，新页面不要引入。

### Ree 封面

有上传的封面就用图片，没有就用 `components/rees/default-cover.tsx` 的 `DefaultCover`，新旧页面都用它，不要另做一个：

```tsx
{cover ? <img src={cover} alt="" /> : <DefaultCover id={ree.id} name={ree.name} color={ree.color} />}
```

- 服务端和客户端组件都能用，样式会自己引入。它是新旧页面共用的样式，不用写进测试的 `NEW`；新的 CSS 里也不要用 `default-cover` 这个类名。
- 默认是 16:9，占满外层宽度，所以外层要有宽度；放在 flex 里时尤其要注意。别的形状用 `className` 设置，例如 Ree 页的 16:7。圆角放在外层，并加上 `overflow: hidden`。
- 封面只是装饰时不传 `alt`，读屏软件会跳过它。旁边没有 Ree 的名字时，把名字传给 `alt`。
- 颜色和两个字与头像一样，都由 `lib/domain/ree-mark.ts` 决定。`id` 必须是 Ree 真正的 id，不要用 slug 或名字代替。文字用深色，在六种颜色上都看得清。不要在页面里改它的颜色或文字。
- emoji、带声调的字母等不会被拆开，规则在 `lib/domain/graphemes.ts`；人的头像也用它。
- 视频介绍已经下线，新页面不要再放视频、海报或相关入口。旧视频和账目的收尾工作（`lib/services/video.ts`、`abandon-exports` 定时任务、四张视频表、已有文件和旧链接）不归换页面的会话管，不要改。

### 加载速度和布局跳动

- 首屏需要的内容放在第一次响应里，只把下面的部分放进 `Suspense`。首页的写法见 `app/(product)/page.tsx`。
- 加载状态要和加载完的页面一样宽：整页都要等数据的新页面，`fallback` 的最外层也要有 `ui-page`。
- 两个页面共用的 metadata 放在单独的文件里，不引入任何界面代码（例如 `lib/home-metadata.ts`）。从另一个页面文件引入，会把它的代码和样式也带进来。
- 不要在新页面里引入旧组件。服务端组件用 `next/dynamic` 拆不开，它的代码和样式仍然会一起加载。
- 提问框在要打开时才加载。新加的入口用 `openingAsk` 和 `preloadsAskBox`（`compose-link.tsx`），这样点击时通常已经加载好。
- `npm run build` 列出的 First Load JS 不含布局里的代码，不能用来比较前后大小。要看浏览器实际下载了多少。

### 吸顶

站点顶栏不吸顶，只有首页例外（第 47 版）：首页的顶栏一直在最上面，手机上也是，滚动后加一层浅阴影（`SiteHeader` 的 `sticky`，样式在 `site-frame.css`）。首页因此没有自己的吸顶条。

其他页面最多有一条自己的吸顶条，贴在最上面（`.ui-sticky`，吸住时加 `is-stuck`），手机上不超过约 100px。进入和退出用两个不同的滚动位置，免得来回抖。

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
- **问题不放进网址。** 找推荐的 Ree、预览和发送都放在请求正文里。唯一的例外是搜索：首页的公开草稿按回车或点「发送」，会打开 `/explore?q=…`（已定，见 agent-first.md §1.1）。公开问、私下问和登录都不走这个链接。`?ask=` 只给原来就在用的链接，不要再加新的。别的页面要把问题带进发帖窗口时，用 `components/content/handoff-link.tsx` 的 `HandoffLink`：问题存在这个标签页里（`handOffAsk`），网址里只有固定的 `draft=handoff`。只有文字写明会公开的按钮才能传 `public`；来自私密帖子的问题一直是 `private`。
- **首页的私密草稿不搜索（用户 2026-12-01 确定）。** 按回车或点「发送」，会打开私密提问窗口，文字已填好，不会自动发送；访客则先去登录，草稿保留。按之前，输入框会用提示和按钮名说明这一点。去哪里由 `flow.ts` 的 `homeSend` 决定，所有提交都走它；带文字的网址只由 `homeSearchHref` 生成，私密草稿没有这种网址，所以不显示「在 Explore 看全部」。点「公开问」或在窗口里切到公开后、清空后重新输入时，恢复正常搜索。
- **「发送」直接提问（用户 2026-12-17 确定，取代上面两条里"发送只搜索/只打开窗口"的部分）。** 已登录时，首页和 Explore「Ree」标签页的「发送」不再先跳到可选 Ree 的列表，而是马上提问，打开新帖子的页面看回答：公开草稿（默认）就像「公开问」那样发公开帖；首页的私密草稿就像「一起问」那样，私下问下拉里的前 3 个 Ree，按页面上已经显示的价格（价格显示出来之前，仍然打开私密窗口，不发送）。还不知道有没有 Ree 能回答时先查一次；一个都没有、或查不了时，照旧打开 `/explore?q=…` 的搜索（空状态），不扣费。一次按键只发一次（`quickAsker`）：发送中再按、发送成功后再按都不会再发；答复丢了再按，用同一个 token，服务器返回已经建好的帖子。网址里没有任何会再次发送的参数，刷新、后退、分享都不会重发。访客照旧：公开草稿搜索，私密草稿先登录，登录后文字还在框里。规则在 `flow.ts` 的 `homeSend`、`exploreSend`。
- 分享页的免登录提问（`visitor-ask.tsx`）是另一套规则，不在 `AskBox` 里，要保留。
- 字数、余额、价格、次数和权限都由服务端决定，提问框只是提前提示。
- 旧页面都换完后，删掉 `composer.tsx` 里的旧表单、`ree-ask.tsx` 和 `ree-picker.tsx`，其中用到的共用规则已经在 `rules.ts` 里。

## 首页和帖子流

- `/` 是新首页：提问框、示例问题、两种赚钱方式，背后是气泡墙，下面直接是页脚。
- 帖子流、帖子搜索和频道在 Explore 的「帖子」标签：`/explore?posts=for_you|latest|unanswered|channels`，搜索加 `&q=`（`lib/domain/posts-view.ts`）。参数用 `posts` 不用 `tab`：以前 `/explore?tab=posts` 永久跳到 `/`，浏览器可能还记着，用 `tab` 会来回跳。
- 旧网址 `/?tab=…`、`/?q=…`、`/explore?tab=posts|unanswered` 由 `middleware.ts`（`movedPostsPath`）用 307 转到对应的标签，保留语言和其他参数。`/?tab=` 是未知值、空搜索或重复参数时仍是首页。
- `/?compose=…` 打开首页和发帖窗口。`/talk` 等旧链接照常能用。
- 首页下方原来的「大家在问」不在设计稿里，已删掉（用户 2026-12-04 确定）。它的入口搬到 Explore 的「帖子」标签。它给屏幕阅读器和搜索引擎的真实问答和链接没有另外保留：不画出来又只给机器看的链接不做；这些问答在「帖子」标签和帖子页里都能读到。
- **两种赚钱方式（第 46 版，`components/home/earn.tsx`）。** 只在输入框没有文字时显示，放在示例问题下面。悬赏功能还没做（用户 2026-12-04 确定「照搬样式，先指向即将上线页」）：悬赏卡用设计稿的样式，写规则和「即将上线」，链接「看悬赏怎么玩」去 `/bounties`；没有进行中的个数和推荐悬赏，不放假数字。做好悬赏后，换成进行中的个数、推荐悬赏和悬赏列表的链接。查询费卡的数字来自代码和后台：查询费范围 `QUERY_FEE`、到期天数 `EARNED_MATURITY_DAYS`、提现门槛读后台的当前设置（读不到就不写金额）；访客去价格页的创作者提现问答 `/pricing#faq-q5`，登录后去 `/rees/new`。

- **严格按设计稿（用户 2026-12-04）。** 首页的顶栏、统计、标题、提问框、示例问题、赚钱方式、气泡墙和手机布局都按第 47 版设计稿的尺寸、颜色和间距做，图标用设计稿的线条（`components/ui/icons.tsx`，全站共用，线宽 1.9）。手机上弹窗是贴底的面板（`kit.css`，680px 以下）。和设计稿不同、要等功能做好的地方：顶栏的「待你确认」不做；顶栏没有「+」，发帖从首页提问框或 Explore 的「帖子」开始；统计只是数字，不链接。
- **`/bounties`（悬赏即将上线）。** 顶栏的「悬赏」和首页的悬赏卡都到这里。页面用设计稿悬赏页的头部和「怎么参加」，规则来自 `docs/design/bounties.md`，写明是当前设计、上线前可能调整；不列悬赏，没有报名和数字，只有「先建一个 Ree」和「逛逛 Rees」。悬赏做好后，这个页面换成真正的悬赏列表。

**预览限额（数字暂定）。** 首页预览先检查自己的限额，再计入搜索的总限额，所以需要付费的调用总数不会变多。按 IP 和账号分别计算，每分钟最多 10 次；如果搜索限额的三分之一（向下取整）更少，就用这个数，是 0 就不预览。后台改了搜索限额，这里也会跟着变。预览超限时，不占用搜索限额，也不会去搜索；页面会提示点「发送」照样能搜索；如果是私密草稿，就提示仍然可以直接提问。规则在 `previewLimit` 和 `allowPreview`。

**统计和气泡墙。** 统计只算公开 Ree（`publicRee()`），缓存一小时；读不到时不显示。气泡墙的条件都写在 `lib/services/home.ts` 的 `onWall()`，**只能收紧，不能放宽**。缓存的只是回答的 id，每次请求都会按这些条件重新查一遍，所以内容下架、隐藏、删除或转成私密后，下一次请求就不再出现。语言看文字本身：`post.lang` 是作者的账号语言，不是帖子的语言。只要有一条问答，就重复到填满每一列，并且滚动；每列的顺序和步长不同，相邻两列同一行尽量不出现同一条，一列里不会连着出现同一条（`wallColumns`）。一条都没有时才用没有文字的图形。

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

## 几个会话同时换页面时，谁能改什么

### 1. 各组自己的文件：直接改

| 组 | 页面 | 可以改的旧文件 |
| --- | --- | --- |
| 发现 | `app/(product)/(discover)/**`（Explore、Ree 页、帖子、频道） | `components/discover`、`components/posts` 里只有这组在用的文件 |
| 我的 Ree | `app/(product)/(workspace)/rees/**`、`workspace/**` | `components/knowledge`、`components/rees`、`components/statistics/owner` 里只有这组在用的文件 |
| 账户 | `(workspace)` 里的 `settings`、`notifications`、`me`、`saved`、`activities` | `components/settings`、`billing`、`payouts`、`activities`、`statistics` 里只有这组在用的文件 |
| 公开页面 | `app/(product)/(site)/**`、`app/login`、`app/s/**`、`app/not-found.tsx` | `components/site`、`components/share` 里只有这组在用的文件 |

- 新组件、新样式和新文案都放进自己的新文件：`components/<页面>/`、一个 CSS 文件、一个 `i18n/pages/<页面>.ts`。CSS 类名用自己的前缀。
- 不要只看目录名判断归谁，改之前先搜一遍谁在引用。第 3 部分列出的文件虽然在这些目录里，但有几组在用。
- 服务、接口和 `lib/**`：只能加自己页面要读的内容。已有的函数、规则、权限、价格和限额，改之前要先问。

### 2. 只加自己的内容：不用问，其他内容不要动

| 文件 | 加什么 |
| --- | --- |
| `i18n/index.ts` | 一行 `import`；在 `redesign` 里按字母顺序加一行 |
| `tests/unit/redesign-styles.test.ts` | 在 `NEW` 里加一行自己的 CSS 文件 |
| `tests/fixtures/next-font.ts` | 用到新字体时，加一行 |
| 本指南的「进度」表 | 加自己页面的行；如果页面现在和别的写在一行，就从那一行拆出来 |

合并时如果这些地方有冲突，两边加的都保留。不要调整已有内容的顺序或格式。

### 3. 先问再改：一次只能有一个会话改

先告诉分配任务的会话要改什么、为什么改，等它同意再动手。改动单独提交；如果其他会话需要，就尽快合并。

- **影响所有页面：** `app/layout.tsx`、`app/(product)/layout.tsx`、`app/(product)/(workspace)/layout.tsx`、`app/globals.css`、`components/shell/**`、`components/ui/**`（包括 `kit/`）、`components/ask/**`、`lib/client/ime.ts`、`middleware.ts`、`i18n/paths.ts`、`lib/seo.ts`
- **首页和气泡墙：** `app/(product)/page.tsx`、`components/home/**`、`lib/services/home.ts`、`lib/domain/home.ts`、`lib/home-metadata.ts`
- **配置：** `package.json`、锁文件、`next.config.mjs`、`vercel.json`、`vitest.config.mts`、`db/**`、`lib/http/csp.ts`、定时任务和后台
- **几组都在用的旧组件和样式：** 不要直接在里面换样式，也不要删，否则会影响还没换的页面。主要有：
  - **帖子和回答：** `components/posts/` 的 `post-card`、`post-feed`、`posts.css`、`ai-answer`（只剩 `AiPreview`）、`hashtags`、`pending`、`post-images`、`composer`、`ree-ask`、`ree-picker`、`ree-posts`、`visitor-ask`
  - **Ree：** `components/discover/` 的 `ree-card`、`ree-card-metrics`、`ree-cover-card.css`、`feed-ree`、`feed.css`、`explore.css`、`explore-pages`、`ree-detail`、`ree-detail-view`、`ree-comments`、`author-profile`、`public-list`、`public-visit`、`role-badge`；`components/rees/` 的 `default-cover`（组件和 CSS）、`ree-card-cover`、`ree-identity-cover`（组件和 CSS）、`ree-favorite-button`、`avatar-editor`、`proto-icon`、`owned-rees.css`、`ree-pages.css`
  - **其他：** `share/share-button`、`site/site-nav`、`site/json-ld`、`site/product-price`、`site/site.css`、`knowledge/kind-icons`、`statistics/shared`（后台也在用）

### 几组都要用的新组件

| 新组件 | 谁来做 | 谁会用 |
| --- | --- | --- |
| Ree 卡片、帖子卡片、回答文章和出处面板（已做好，见上面的「共用的 Ree、帖子和回答」） | 发现 | 我的 Ree（试问、访客预览）、账户（我的帖子、收藏）、公开页面（分享页） |
| Ree 管理头（知识库、设置、统计、试问） | 我的 Ree | 我的 Ree 的各个页面 |

- **先合并共用组件，再做要用它的页面。** 共用组件单独一个 PR，先合进 `rebuild`。需要它的页面等它合并，或者先做别的部分，不要自己另写一份。
- 组件只接收数据，不自己查询，也不带某个页面特有的样式。
- **访客预览**（`/rees/[id]/preview`）现在直接用 Ree 页的 `ree-detail-view`，归「我的 Ree」，等发现组换完 Ree 页后再换。
- **收藏**的 Ree 和帖子卡片都用发现组做的，等这两个组件合并后再做。
- 一个旧组件没人用了，由最后换掉它的会话删除。删之前先搜全仓库，后台也要看。

数据只加不删：任何迁移都要先问用户，不删除、改写或清理已有的数据和文件。不部署 Preview。PR 合进 `rebuild`，由用户合并和发布；每次发布都会带上 `rebuild` 里的全部内容。
