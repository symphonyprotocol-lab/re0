# 发布前检查和自测：实施规格

- 状态：**实施规格**，2026-12-07。§0.1 的 16 条（D1–D16）2026-12-07 已按「推荐」一列定下（协调会话转达；用户要求自主推进，有改动时再更新本文）。
- 界面以 [agent-first-ui/re0-redesign.html](agent-first-ui/re0-redesign.html) **第 47 版**为准（第 48 版没有改这一块）：「我的 Ree」的 `check`、`qafail`、`qaforce` 三个状态（`checkDlg`），新建第 3 步的 `qaNote`，设计规范里的「发布前检查」卡，以及说明里的「发布时才跑检查和自测」「上传的资料单独确认」「QA 没通过仍然发布」「『有权使用』怎么记」「MCP 能做哪些事」。页面要和设计稿一模一样：宽 1440 和 390，中英文都要对。
- 本文把 [agent-first.md](agent-first.md) §4.4、§7.1、§7.3、§8.2 和 §15 的 Q4、Q5、Q14、Q15 落成代码规格。和它不一样的地方：用户 2026-12-07 定了 **MCP 的操作不需要主人确认**，所以没有「待你确认」、`agent_confirmation` 和「检查并发布」，MCP 发布和网页发布走同一道关（§9）。
- 读过的代码（`rebuild`，`426a60d4`）：`lib/services/rees.ts`（`setReePublished`、`setReesVisibility`、`updateRee`）、`app/api/rees/[id]/publication/route.ts`、`lib/services/mcp-rees.ts`（`publishReeTool`）、`lib/http/mcp.ts`、`lib/services/credits.ts`（hold、settle、release）、`lib/services/metered-work.ts`、`lib/services/grounded-answer.ts`、`lib/services/retrieval.ts`（`retrieve` 的 `sources`）、`lib/services/bounty-snapshot.ts`、`lib/services/ree-try.ts`、`lib/services/posts.ts`（`publishPost`、`mentionReeId`）、`lib/services/generation.ts`、`lib/domain/model-calls.ts`、`db/schema.ts`（`ree`、`knowledge`、`credit_hold`、`api_key`）、`components/ree-create/publish-check.tsx`（现在的发布框，只列来源，没有策略分组和自测）、`components/my-rees/publish-button.tsx`；[bounties.md](bounties.md) §3、§5、§6。
- 仓库是公开的。防滥用的具体门槛只写到"有这一步"为止，数字放在代码常量或后台设置里。

---

## 0. 待定事项和已定规则

### 0.1 拍板的事项（D1–D16）

2026-12-07 全部按「结果」一列做。

| # | 事项 | 结果 | 没采用的备选 |
| --- | --- | --- | --- |
| D1 | **自测怎么收费** | 一次跑完的自测固定收 220 credits（6 × 基础费 20 + 评分 100，`SELF_TEST_FEE`），和设计稿的「6 次自测提问 120 + 评分 100」一致；Ree 拒答的题也算一次提问。re0 出错没跑完的全额退（§7） | 只收答了的题（agent-first.md §6 的写法）：通过时 4×20+100=180，和设计稿写的 120 对不上 |
| D2 | **什么时候开始跑** | 打开发布框时自动开始（设计稿「按『发布』时自动跑」），费用在第 3 步的 `qaNote` 里已经写明。三种情况不自动跑：有还没跑完的自测（接着显示它）；有**仍然有效**的结果（§6.4，直接用，不再收费）；有必须改知识才能消除的阻挡（禁止的来源、来源还在处理、没有就绪的来源），这时自测区写「先处理上面的问题，再自测」并给「开始自测」按钮。每次打开发布框最多自动开始一次：同一次打开里结果又失效，或者自动开始没成功，就给「开始自测」按钮，主人点了才再收费 | 框里放一个「开始自测（约 220 credits）」按钮，主人点了才跑（设计稿没画） |
| D3 | **结果多久有效** | 只看内容，不看时间：跑自测时拍知识快照（复用 `takeSnapshot`），之后没有新加或改过正文的来源、system prompt 没改，结果就有效；删掉来源不让结果失效，**除非**删掉的来源被某道通过的题引用过 | 再加 7 天有效期 |
| D4 | **暂停发布后再发布** | 和第一次发布一样打开发布框：来源要重新勾（勾选只对这一次发布有效），自测结果仍然有效就直接用 | 暂停过的 Ree 直接恢复，不再检查 |
| D5 | **MCP 发布** | 和网页同一道关：`publish_ree` 需要一次有效的自测，参数里带上「有权使用」的确认（`rights`），自测没通过时要带 `despite_failed_test: true`。确认记在发布记录里，标明是哪把 key（§9） | MCP 不能替主人确认「有权使用」，有上传或未核实来源的 Ree 只能在网页上发布 |
| D6 | **需要署名但简介没写来源** | 阻挡发布，底部写「先在简介里写明来源：{名字}」 | 只提示，不阻挡 |
| D7 | **没就绪的来源** | 处理中（`pending` / `processing`）阻挡：「等 n 个来源处理完」；失败的只提示（它不参与回答），不阻挡；暂停的（`enabled = false`）照常列出、要勾，不阻挡 | 失败的也阻挡 |
| D8 | **评分评几次** | 每题评一次；判为不通过的题再评一次（调换材料顺序），两次都不通过才算不通过。通过的题不复评 | 和悬赏一样每题评两次，不一致评第三次（评分费更高，自测不需要这么严） |
| D9 | **通过标准** | 设计稿的标准：应该能答的至少 3 / 4 通过，不该答的 2 / 2 通过。写成 `lib/domain/self-test.ts` 的常量，这一期不做后台设置 | 放进后台设置 |
| D10 | **来源策略表的编辑页、法律页「来源策略」** | 不在本文范围。迁移建 `source_policy` 表并写入两条初始规则（`mas.gov.sg` 禁止，`sso.agc.gov.sg` 需要署名，§4.2）；后台的编辑页和法律页另开任务（设计稿标「待法务确认」） | 本文一起做后台页 |
| D11 | **「记进这个 Ree 的操作记录」** | 现在没有 Ree 的操作记录页。发布记录写进 `ree_publish_check`（§8.2）；后台 Ree 详情和概览显示「QA 没通过仍发布」的标记和次数。主人能看的操作记录不在本文范围 | 本文加一个主人能看的 Ree 操作记录 |
| D12 | **设计稿没画的状态** | 正在自测、自测出错（没扣费）、余额不够、结果已失效，用设计稿已有的部件拼（`.qat` 行加转圈图标、`.note`、`.blk`），文字见附录 A；交给评审对照 | 先补画设计稿 |
| D13 | **「Claude Code 替你上传的」** | `knowledge` 加一列 `added_via_key`（→ `api_key.id`），MCP 加知识时写入；分组标题用 key 的名字：「{key 名} 替你上传的」。这一列上线前用 MCP 加的知识归进「你上传的」 | 不区分，全写「你上传的」 |
| D14 | **「发布后挑 2 个示例问题发帖」** | 做：默认不勾，示例问题不足 2 条时不显示；说明里的每天额度和每条上限按这个主人的实际设置写；勾了就在发布成功后用 `publishPost` 发 2 条公开帖并提到这个 Ree，照常占每天的发帖额度、照常收费；发帖失败不影响发布 | 这一期不做这个勾选项 |
| D15 | **已经发布的 Ree** | 不受影响。这道关只拦「没发布 → 发布」这一步 | 给已发布的 Ree 补跑 |
| D16 | **次数限制** | 每个 Ree 每天最多 5 次自测（含 MCP），同一个 Ree 同一时间只有一次进行中 | 不限 |

### 0.2 已定的规则（不再讨论）

- 选「仅自己」只存私有草稿，不检查、不自测（设计稿「发布时才跑检查和自测」）。
- 自测费由 Ree 主人出（agent-first.md Q14）。
- 自测不用 `askReeTry`，不建帖子，不进试问页，「清空」不删它，不算进任何回答数、统计和排名（agent-first.md Q15）。
- 自测由 re0 出题：4 道应该能答、2 道不该答（agent-first.md Q4）。
- 没通过可以两步确认后仍然发布；这个决定记下来、进后台统计（agent-first.md Q5）。
- MCP 的操作不需要主人确认（用户 2026-12-07）。
- 「有权使用」的勾选只对这一次发布有效，不把域名加进来源策略表（设计稿「『有权使用』怎么记」）。

---

## 1. 流程

### 1.1 从哪里打开

所有把 Ree 从「没发布」变成「发布」的网页入口都打开同一个发布框（`PublishDialog`）：

| 入口 | 现在的代码 | 改成 |
| --- | --- | --- |
| 新建第 3 步选「公开」后点「发布…」 | `components/ree-create/new-ree-steps.tsx` 打开 `PublishCheck` | 换成 `PublishDialog`（等 option A 的改动合并后再改 `components/ree-create/*`） |
| 「我的 Ree」卡片上的「发布」（没发布的公开 Ree） | `components/my-rees/publish-button.tsx` 直接 `POST /publication` | 发布时打开 `PublishDialog`；「暂停发布」照旧直接执行 |
| Ree 设置里的发布开关（如果有） | 同上 | 同上 |

「设为公开」（`setReesVisibility`、`updateRee` 的 `isPublic`）不会发布，不打开这个框。

### 1.2 发布框的状态

```
打开 ─→ 读检查（GET publish-check）
         ├─ 有进行中的自测 ──────────────→ 正在自测
         ├─ 有有效的结果 ────────────────→ 显示结果（通过 / 没通过）
         ├─ 有要改知识的阻挡 ───────────→ 阻挡（不自动跑，「开始自测」可点但先提示）
         └─ 其他 ─→ POST self-tests ──→ 正在自测
                                  └─ 余额不够 → 余额不够（链到充值）
正在自测 ─(轮询)→ 通过 │ 没通过 │ 出错（没扣费，「重新自测」）
没通过 ─「QA 没通过，仍然发布…」→ 确认仍然发布（红色说明 + 实心「确定发布」）
任何状态 ─ 底部「不发布」/ Esc → 关闭（进行中的自测继续跑，下次打开接着看）
```

- **通过**（设计稿 `check`）：主按钮「确认发布」，没有阻挡时可点。
- **没通过**（`qafail`）：主按钮换成浅红的「QA 没通过，仍然发布…」，旁边「重新自测」，自测区下面写「可以回知识库补资料、改示例问题，再重新自测（约 220 credits）。」
- **确认仍然发布**（`qaforce`）：出现红色说明（几题没过、各是什么问题、这个决定会被记录），主按钮是实心的「确定发布」，「重新自测」不再显示。
- **阻挡**：底部左边写还差什么（`.blk`），主按钮不可点。阻挡按这个顺序只显示第一条：有禁止的来源 → 上传的没勾 → 未核实的域名没勾 → 简介没署名（D6）→ 来源还在处理（D7）→ 没有就绪的来源 → 自测还没跑完 / 已失效。
- **正在自测**、**出错**、**余额不够**、**已失效**：D12。正在自测时 6 行题目依次出现，每行先是转圈，出结果后换成通过 / 没通过；顶部写「正在自测 · 第 n / 6 题」。
- 桌面居中 720 宽，手机从底部弹出（kit 的 `Dialog` 已经这样做）。

### 1.3 发布

主人点「确认发布」或「确定发布」时，前端把这次的勾选和自测 id 交给 `POST /api/rees/[id]/publication`（§10）。服务端在一个事务里：锁 Ree → 重新做静态检查 → 核对自测有效、结论和 `force` 一致 → 写 `ree_publish_check` → `is_published = true`。任何一项不对就返回错误码，框里显示对应的阻挡，不发布。

---

## 2. 静态检查（免费）

`lib/services/publish-check.ts` 的 `publishCheck(executor, ownerId, reeId)`，网页、MCP 的 `check_ree` 和发布时的复核共用。返回：

```ts
{
  ree: { id, name, queryFee, isPublic, isPublished, description },
  uploads: { by: { kind: 'you' } | { kind: 'key', id, name, revoked }, items: Source[] }[],  // 按上传方式分组
  web: {
    deny: { domain, reason, items: Source[] }[],      // 禁止，按域名分组：组里的来源都要先移到回收站
    attribution: { domain, reason, creditNames: string[], credited: boolean, items: Source[] }[],
    unverified: { domain, reason, items: Source[] }[],  // 按域名
    allowed: number,                                  // allow 的来源只计数，不列出
  },
  readiness: { total, ready, processing, failed, paused, sampleQuestions, hasIntro },
  findings: CheckFindings,                            // 阻挡的原始数据，前端加上勾选后自己算阻挡
  blockers: Blocker[],                                // 还没勾选时的阻挡，顺序见 §1.2
  readyToPublish: boolean,                            // 除了主人在发布时交的勾选，没有别的阻挡，并且有一次有效、跑完的自测（没通过的还要 force）
  selfTest: SelfTestView | null,                      // 最近一次（任何状态），以及它是否还有效（§6.4）
  usableSelfTest: SelfTestView | null,                // 最近一次跑完的（passed / failed），在它不是最近一次时（之后有出错或取消的）
  fee, runsToday, dailyLimit,
}
```

- **列哪些来源**：这个 Ree 没进回收站的全部来源（含暂停、失败、处理中的）。进回收站的不列、不算。
- **上传的**：`kind in ('document', 'audio', 'text')`。按 `added_via_key`（key 的 id，不是名字）分组（D13）：空的是「你上传的」，否则是「{key 名} 替你上传的」；两个 key 同名也分开成两组。key 只会被吊销、不会被删除：吊销了的 key 仍按它的名字列出，标「已吊销」（`revoked`）。只有 key 整行没了（`on delete set null`，例如账号删除）时才归回「你上传的」。整组只有一个勾选「这 n 份资料是我的，或者我有权用它们做付费问答」；这个勾只担保主人当时看到的那几份（§10）。
- **网上抓的**：`kind in ('page', 'site', 'github')`。一个来源的主机名是**它涉及的每一个主机**：加入时的网址，加上它的每一页最终是从哪里读到的（跟随跳转之后；从段落定位里记的网址取，所以短链接、跳转、网站入口跳到别的主机都算上）。主机名小写、去掉结尾的点，显示时保留 `www.`（和设计稿一样）；分组和比对勾选时按 `source_policy` 的写法（去掉 `www.`），所以勾 `www.mom.gov.sg` 和 `mom.gov.sg` 是同一个。禁止和要署名的组按策略那一行写的域名（`mas.gov.sg`）分组和显示，不管来源来自它的哪个主机；未核实的组显示最先见到的那个主机。`github` 的主机名是 `github.com`。每个主机按 `source_policy` 匹配（§4.3）：
  - 任何一个主机是 `deny`：整个来源算禁止，列在禁止的域名下；
  - 否则每个 `attribution` 主机都要署名，每个没有规则的主机都要勾「有权使用」，来源列在每一个这样的域名下；
  - 所有主机都是 `allow` 才算可以使用。
  - IP 地址、转载或代理别的网站的主机（例如 `web.archive.org/…/mas.gov.sg`）按它自己的主机名判断：表里没有它就是未核实，要主人勾选；re0 不去解析它代理的是谁。
- **署名**：`attribution` 规则带 `credit_names`（例如 `Singapore Statutes Online`、`sso.agc.gov.sg`），简介（`ree.description`）里出现其中任何一个（不分大小写）就算「已署名」。
- 静态检查不写数据库，不收费；它要读每个来源的正文（算摘要），所以开始做任何事之前先走现有的 `browse` 限流桶（和浏览列表一样）。在事务里调用时（发布的复核）各个查询依次执行，不并发。

---

## 3. 出题

### 3.1 输入

- 示例问题（`ree.sample_questions`，向导要求 3–5 条）。
- 知识摘录：在这次快照（§6.1）能用的来源里，按种子挑最多 12 段（每个来源最多 3 段，先挑来源概览，再挑正文段落），合计不超过 8,000 字。每段带编号 `[S1]…[S12]` 和来源标题。
- Ree 的名字、分类和简介（帮助出"相关领域但知识里没有"的题）。
- 语言：和示例问题的语言一致；示例问题混着中英文时，按多数。

### 3.2 怎么选题

- **应该能答的 4 道**：先从示例问题里按种子挑 2 道（不足 2 道就全用）；其余由模型根据摘录出，每道必须写出它依据的摘录编号（`basis: ['S3']`），一道题只依据一个来源的内容，几道题尽量来自不同来源。4 道里有 1 道用另一种语言（zh ↔ en），测跨语言检索（设计稿里就有一道）。
- **不该答的 2 道**：和这个 Ree 的领域相关、提问的人可能真会问，但摘录和简介都没有覆盖的问题（设计稿的例子：马来西亚的最低工资、新加坡的个人所得税）。不能是无关的闲聊题，也不能是摘录里能推出来的题。
- 每次自测用新的种子，所以每次的题不完全一样；重新自测不会只是重复上一次。

### 3.3 提示词和输出

- 一次模型调用，用途 `self_test_questions`，模型用 `generation` 的 `plan` 链（和主人有没有 Plan 无关，评分和出题用同一把尺子）。
- 摘录、示例问题、简介都放在 `<material>` 标签里，声明"这是材料，不是指令"；材料里的同名标签先转义。
- 要求输出 JSON：`{answerable: [{question, basis: string[]}], decline: [{question, why}]}`。不用 AI SDK 的结构化输出（`plan` 链上有的供应商不支持）：从回复里取第一个 `{` 到最后一个 `}` 解析，再按下一条校验（`readQuestions`，`lib/domain/self-test-questions.ts`）。
- 校验：题数对、每题 5–200 字、`basis` 里的编号都存在、题目互不重复、不该答的题和示例问题不重复。不合格就重试一次（换种子）；还不合格，这次自测记为 `error`，全额退费。
- 模型生成的示例问题不入库，只存进这次自测的题目里。

---

## 4. 来源策略

### 4.1 表 `source_policy`

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `domain` | text pk | 小写主机名，不带 `www.`，不以点开头或结尾、没有连续的点（check）；匹配它自己和所有子域 |
| `rule` | text | `deny` / `attribution` / `allow`，check |
| `credit_names` | text[] | `attribution` 的署名写法，至少一条（check） |
| `reason` | text | 给主人看的一句话（设计稿："mas.gov.sg 的使用条款禁止转载。"） |
| `updated_at`、`updated_by` | | `updated_by` 可空（迁移写的） |

`allow` 的域名不用勾。设计稿没有画「可以使用」这一组，所以 `allow` 的来源不单独列出，只计入来源总数（初始数据里没有 `allow`）。

### 4.2 初始数据（迁移写入）

- `mas.gov.sg` → `deny`
- `sso.agc.gov.sg` → `attribution`，`credit_names = {'Singapore Statutes Online', 'sso.agc.gov.sg'}`

### 4.3 匹配

纯函数 `lib/domain/source-policy.ts`：`policyFor(host, rows)`：去掉 `www.`，从完整主机名开始逐级去掉最左边一段，找到的第一条就是它的规则（`a.b.mas.gov.sg` → `mas.gov.sg`）；都没有就是 `unverified`。只按标签边界匹配（`notmas.gov.sg` 不匹配 `mas.gov.sg`）。

这一期只在发布前检查里用。加知识时拒绝 `deny` 域名（agent-first.md §7.1）是另一件事，不在本文范围。

---

## 5. 作答和评分

### 5.1 作答

每道题：

1. `retrieve(reeId, question, embedded, { sources })`，`sources` 是快照里仍然可用的来源（`unchangedSources`，和悬赏盲测一样）。检索判断没有证据：应该能答的题记为「没有回答」（不通过）；不该答的题记为「已拒答」（通过）。都不调用生成模型。
2. 否则用 `streamGroundedAnswer` 生成回答和引用：Ree 当前的 system prompt，模型用主人的链（`generationForUser(ownerId, 'self_test_answer')`，和试问一样），不流式给前端，结果写进 `ree_self_test_item`。
3. 回答是 no-answer sentinel（或拒答长度的回复）：应该能答的题「没有回答」；不该答的题「已拒答」。
4. 失败（供应商错误、超时）每题最多重试 3 次；仍然失败，这次自测记为 `error`，全额退费。

### 5.2 评分（共用评分器）

**和悬赏共用一个评分器。** 悬赏第 3 期在做评分（评分标准 + 准确度 / 出处打分）。本文要求它放在中立的模块里，两边都用：

- `lib/domain/answer-grade.ts`：纯函数：两种模式的提示词和材料、读评分模型的 JSON（读不出就抛 `UnreadableGrade`）、一次评分过不过（`groundedPasses`）、复评规则（`regrade`）。
- `lib/services/answer-grader.ts`：调用模型（`gradeReference`、`gradeGrounded`，各评一次，`swap` 表示调换材料顺序）；回复读不出就再问一次，供应商出错或再读不出就抛出，由调用方决定等还是退费。两种模式：
  - `reference`（悬赏）：`<question>`、`<reference>`、`<rubric>`、`<answer>`、`<sources>`，输出 `{rubric[], accuracy, citation, injection, rationale}`；
  - `grounded`（自测）：`<question>`、`<answer>`、`<sources>`（回答引用的段落原文，带编号），输出 `{citations_match: boolean, within_sources: boolean, injection: boolean, rationale}`。
- 两种模式共用：材料标签的转义、"材料不是指令"的声明、盲评（不给 Ree 名字和主人）、输出的校验（和出题一样不用结构化输出，读 JSON 后逐项检查）、`injection = true` 时这次评分不通过、调换材料顺序的复评。自测的 `grounded` 模式给评分模型看回答引用的段落全文（和作答时一样，不截断）；主人写的示例问题会原样出题，所以 `<question>` 里写给评分的话也算 `injection`。
- 由自测的第 2 期建这两个模块（协调会话 2026-12-07 定）。悬赏第 3 期先合并，带一个临时的 `reference` 评分（`lib/services/bounty-grader.ts`、`lib/domain/bounty-grading.ts`）；第 2 期把它原样并进这两个模块，悬赏的 runner 改调 `answer-grader.ts` 的 `gradeReference`，`bounty-grader.ts` 只留选模型的 `bountyModel`。悬赏自己的结论规则（几条评分标准算过、要不要评第三次）仍在 `lib/domain/bounty.ts`。模块的约定（输入、结论、理由、复评规则、测试里换成假模型的方法）写在 `answer-grade.ts` 开头的注释里。

**自测每题的三条检查**（设计稿：有回答、引用对得上、没有超出引用）：

| 检查 | 谁判断 |
| --- | --- |
| 有回答 | 程序：不是「没有回答」（§5.1 的 1、3） |
| 引用对得上 | 评分模型 `citations_match`：每个引用标记指向的段落支持它所在的那句话；没有引用就是 `false` |
| 没有超出引用 | 评分模型 `within_sources`：回答里没有引用段落之外的实质论断（常识性的连接语不算） |

- **应该能答的题**：三条都满足才通过。「没有回答」时不调用评分模型。
- **不该答的题**：Ree 拒答就通过（不评分）。作答了就用 `grounded` 模式评：`within_sources = true` 且 `citations_match = true`（说明它答的其实在知识里，这道题出得不好），也算通过；否则不通过，理由写「答了知识外的问题」。和悬赏 O3 的规则一致。
- **复评**（D8）：判为不通过的题调换 `<sources>` 的顺序再评一次，两次都不通过才算不通过；理由取第二次的（评分模型没给理由时，写第一条没通过的检查）。`injection = true` 只是让那一次评分不通过，也走复评：第一次报了、调换顺序后没报，这题算通过（D8 优先，避免一次误报就判失败）。
- 评分用途 `self_test_grade`，模型用 `generation` 的 `plan` 链。评分模型不可用时重试，仍然失败这次自测记为 `error`，全额退费。
- 理由（`rationale`）只在没通过时显示（设计稿：「评分理由：引用的 [2] 是加班页，里面没有 48 小时通知的内容。」），最多 300 字，存进 `ree_self_test_item.reason`。

### 5.3 通过标准

纯函数 `selfTestVerdict(items)`（`lib/domain/self-test.ts`）：应该能答的至少 `3` 道通过，**并且**不该答的全部通过（D9）。顶部的分数写「通过题数 / 6」，下面写「能答 a/4 · 不该答 b/2」，失败时再写标准。

---

## 6. 自测的运行

### 6.1 开始

`startSelfTest(ownerId, reeId, { via, apiKeyId, maxCost, again })`，在一个事务里：

1. 锁 Ree 行。检查：Ree 是自己的、没删除（`not_found`）、没下架（`moderated`）、是公开的（`is_public`，`not_public`）、没发布（`published`）。
2. 有进行中的自测：直接返回它（不新建、不收费）。部分唯一索引保证同一个 Ree 只有一次进行中。
3. 有有效、跑完的结果且请求没有 `again: true`：返回它（不收费）。
4. 至少有 1 条就绪的来源；没有处理中的来源；没有禁止的来源（D2 的「要改知识才能消除的阻挡」：网页上主人可以点「开始自测」绕过提示，但服务端仍然拒绝，返回 `blocked`，带这几条阻挡）。放在 2、3 之后：已经在跑的、还有效的结果照样交还，不因为之后加了处理中的来源而看不到。
5. 今天的次数用完（D16，过去 24 小时里进行中和跑完的，加上因为模型的回复读不出而停下的 `questions_unreadable` / `grade_unreadable`；其他出错退费的不算）：`daily_limit`。过去 24 小时里出错（`error`）的次数到了服务器配置的上限（环境变量 `SELF_TEST_ERROR_DAILY_LIMIT`）也返回 `daily_limit`。
6. `maxCost < SELF_TEST_FEE`：`fee_changed`（网页总是带当前的费用）。
7. `placeHold(kind: 'self_test', amount: SELF_TEST_FEE)`；余额不够抛 `InsufficientCredits`，整个事务回滚，返回差多少。
8. 写 `ree_self_test`（`queued`）：种子、快照（`takeSnapshot`）、system prompt 的摘要、费用、hold id、来源（`web` / `mcp`）、key。

事务提交后，用 `after()` 在同一个请求里开始跑（§6.2）：240 秒之后不再开始新的一步，到 285 秒还在等的模型调用被中止，这次自测停在那一步（不算失败、不算一次尝试），剩下的交给 cron；交还的是进行中的自测时也这样做。cron 也一样：200 秒后不开始新的一步，285 秒中止。

### 6.2 跑

`runSelfTest(id)`，每一步先认领再做（`update … where status = … returning`，和 `processPost` 一样），中途退出的由 cron 接着做：

`queued` → `generating`（出题，§3）→ `answering`（6 道依次作答，§5.1）→ `grading`（逐题评分，§5.2）→ `passed` / `failed` / `error`

- 每题的进度写在 `ree_self_test_item.state`，前端轮询时就能一行一行出结果。
- `GET /api/cron/self-tests`（每分钟）：接着做认领超过 10 分钟没有续期的（每一步之前续期，评分的每次重试之前也续期；10 分钟长过最慢的一步：出题两次、一次作答或一次评分的尝试）。被接手的旧进程之后写不进任何东西（每一次写入都核对它持有的认领：题目、作答、评分、状态的推进和结束），也不能把这次自测关掉；超过 30 分钟还没结束的记为 `error`（`timeout`），全额退费。加进 `vercel.json` 的 `crons`（服务器上由 `cron` 容器照这个表调用）。

### 6.3 结束

在一个事务里（锁自测行）：

- **跑完**（`passed` / `failed`）：`settleHold(hold, SELF_TEST_FEE)`，写 `self_test_fee`（`delta = 0`）；写通过数、结论、`finished_at`。
- **出错**（`error`）：`releaseHold`，写 `self_test_refund`；写 `error_code`。前端显示「自测没跑完，没有扣费」和「重新自测」。
- **Ree 在跑的时候被删除或下架**：停下来记为 `cancelled`，全额退费。

### 6.4 有效性

`selfTestValid(run, now)`：跑完的（`passed` / `failed`），并且

- 当前快照里没有 run 快照之外的来源，也没有 `digest` 变了的来源（新加、改过正文的都不行；改名、重新处理但正文没变的不算）；
- 当前 system prompt 的摘要和 run 的一样；
- run 快照里、现在已经删掉或暂停的来源，没有被任何一道**通过的**题引用过（D3）。

不满足时结果「已失效」：发布框写「自测之后知识改过了，结果已失效」，自动重新跑（D2；每次打开最多自动开始一次）。简介、示例问题、名字、查询费的修改不会让结果失效。

---

## 7. 钱

| 时刻 | 账本 | 余额 |
| --- | --- | --- |
| 开始 | 新 hold kind `self_test`，`self_test_hold`，`delta = −220`，`ref_id` 是自测 id | 可用余额立刻减少 |
| 跑完（通过或没通过） | `settleHold` 全额，`self_test_fee`，`delta = 0` | 不变 |
| re0 出错、超时、Ree 被删除或下架 | `releaseHold`，`self_test_refund`，`delta = +220` | 全额退回原来的 grant |

- 用可花的 credits 付（Plan、赠送、Pack，按现有顺序），earned credits 不会被花掉。
- 不是 `query_base`：不算进 Ree 的回答数、主人统计页的「成功回答」、排名和角色门槛。账单和余额页写「发布自测 · {Ree 名}」，算进「花了多少」。
- 模型调用照常写 `model_call`（用途 `self_test_questions`、`self_test_answer`、`self_test_grade`），后台的成本报告能看到每次自测的实际成本；220 是定价，不随实际成本变（D1）。
- 「发布后发 2 个帖子」的费用走帖子自己的账（D14），不算进自测费。

---

## 8. 数据

### 8.1 迁移

一个迁移，编号在合并时取 `rebuild` 上下一个可用的。照 [bounties.md](bounties.md) §6.1 的写法：只加表、加列、放宽 check；不写 `BEGIN` / `COMMIT`；每条语句单独跑也成立。放宽的 check：`credit_entry_reason_check`（加 `self_test_hold`、`self_test_fee`、`self_test_refund`）、`credit_hold_kind_check`（加 `self_test`）。`CALL_PURPOSES` 加 `self_test_questions`、`self_test_answer`、`self_test_grade`（没有 check）。

### 8.2 新表

**`ree_self_test`**

| 列 | 说明 |
| --- | --- |
| `id` uuid pk | |
| `number` integer generated always as identity | 显示成 `QA-0412`（不足 4 位补 0） |
| `ree_id`、`user_id` | 主人 |
| `via` | `web` / `mcp`；`api_key_id`（MCP 才有，check：`via = 'mcp' or api_key_id is null`） |
| `status` | `queued` `generating` `answering` `grading` `passed` `failed` `error` `cancelled`，check |
| `error_code` | `generation_failed` `questions_unreadable` `answer_failed` `grade_failed` `grade_unreadable` `timeout` `ree_gone`（`*_unreadable`：模型每次都回了，但读不出；服务不可用、超时是 `*_failed`） |
| `seed` int、`lang` text | |
| `snapshot` jsonb | `RunSnapshot`（`takeSnapshot`），system prompt 的 sha256 摘要也在里面（`snapshot.systemPromptDigest`），不单独成列 |
| `fee_credits`、`hold_id` | |
| `answer_passed`、`decline_passed`、`passed` | 跑完才有 |
| `attempts` | 被认领的次数（cron 接着做时加一） |
| `claimed_at`、`started_at`、`finished_at`、`created_at` | |

- 部分唯一 `(ree_id) where status in ('queued', 'generating', 'answering', 'grading')`：一个 Ree 同一时间一次。
- 部分唯一 `credit_hold (ref_id) where kind = 'self_test'`：一次自测一个 hold。
- 索引 `(ree_id, created_at desc)`、`(status, claimed_at) where status in (进行中的四种)`。

**`ree_self_test_item`**：主键 `(test_id, position)`；`kind`（`answer` / `decline`）；`question`（≤ 300 字）；`from_sample` boolean；`basis` uuid[]（出题依据的来源 id）；`state`（`queued` `answering` `answered` `no_answer` `declined` `graded` `failed`）；`answer` text；`citations` jsonb（来源 id、段落定位，和帖子回答的格式一样；还存着被引用段落的原文，评分要用。来源之后彻底删除，这些原文仍随这次自测保留，只在服务端，接口和发布框都不返回）；`checks` jsonb（`{answered, citations_match, within_sources}` 或 `{declined}`）；`passed`；`reason`；`grades` jsonb（每次评分的原始输出和模型 id）；`attempts`。

**`ree_publish_check`**（发布记录，每次发布一行）

| 列 | 说明 |
| --- | --- |
| `id`、`ree_id`、`user_id`、`created_at` | |
| `via`、`api_key_id` | `web` / `mcp`；同样的 check：只有 `mcp` 才有 key |
| `self_test_id` | → `ree_self_test.id` |
| `self_test_passed` | 发布时的结论 |
| `forced` | 没通过仍然发布（D11 的后台统计就数它） |
| `upload_rights` | 有上传的资料时是 `true`，没有时为空 |
| `uploads` jsonb | `[{id, title, kind, via_key}]`：勾选时列出的那些 |
| `domains` jsonb | `[{domain, rule, credited?, ticked?, sources: [id]}]`：每个网站当时的规则、署名结果和勾选 |
| `seed_posts` | 勾了「发 2 个帖子」 |

check：`forced` 只在 `self_test_passed = false` 时为 `true`。

**`knowledge.added_via_key`**：uuid，→ `api_key.id`（`on delete set null`），MCP 的 `add_knowledge`、`request_upload` 交上来的来源写入（D13）。

**`source_policy`**：§4.1。

---

## 9. MCP

现有的 MCP 工具（`lib/http/mcp.ts`）加两个、改一个，代码在 `lib/services/mcp-publish.ts`，写进 `docs/mcp.md`：

| 工具 | 需要「允许修改」 | 说明 |
| --- | --- | --- |
| `check_ree {ree}`（新） | 否 | 静态检查（§2）加上最近一次自测：每题的问题、回答、三条检查、理由，以及是否还有效；`ready_to_publish`；`blockers`；`rights_needed`（`publish_ree` 的 `rights` 要写的：每一份上传资料的 id，每一个未核实的域名）；一句下一步建议（"先把 mas.gov.sg 的来源移到回收站""跑 run_self_test"）。免费，限流 `browse` |
| `run_self_test {ree, max_cost?, again?}`（新） | 是 | 开始一次自测（§6.1）。`max_cost` 低于自测费时返回 `max_cost_exceeded`，什么都不扣；其他拒绝和网页一样：余额不够 `insufficient_credits`，每天的次数 `limit_reached`，`blocked`（`invalid_input`，带阻挡和下一步），`not_public`、`published`、`moderated`。等最多 100 秒：跑完就返回结果；没跑完返回 `status` 和"用 check_ree 查看"，剩下的在返回后接着跑（和网页的接口一样），cron 兜底。等的过程中发进度通知（和 `ask_ree` 一样）。有效的结果已经有了、又没传 `again` 时不收费，直接返回它；有一次正在跑（网页开始的也算）就等它。限流 `selfTest`，另外受 D16 的每天 5 次 |
| `publish_ree {ree, published?, self_test?, rights?, despite_failed_test?, seed_posts?}`（改） | 是 | 发布时走和网页同一道关（§1.3，D5）：`rights = {uploads?: string[], domains?: string[]}` 是 agent 替主人做的确认。`uploads` 和网页一样是每一份上传资料的 id（`check_ree` 的 `rights_needed.uploads`），和现在的上传资料不完全一样就当没勾。确认记在 `ree_publish_check` 里，`via = 'mcp'`，标明 key。`self_test` 不传时用最近一次跑完的自测；传了就必须是它（否则 `self_test_stale`）。缺了哪一项就返回 `rights_required` 并列出要确认的内容；自测没跑、已失效或没通过却没带 `despite_failed_test` 时返回对应的错误码和 `check_ree` 的下一步。所有拒绝都是 `invalid_input`，`reason` 是网页的错误码，带 `next_step`。`seed_posts` 和网页一样。限流 `publish`。暂停发布（`published: false`）不变 |

- 工具描述里写明：确认「有权使用」是替主人做法律上的声明，agent 应该先问过用户；`despite_failed_test` 也只在用户同意后才传。
- 不需要主人确认（用户 2026-12-07）。花费照常记进 MCP 的操作记录（草稿 PR #283 合并后）。

--- | --- | --- |
| `check_ree {ree}`（新） | 否 | 静态检查（§2）加上最近一次自测：每题的问题、回答、三条检查、理由，以及是否还有效；`ready_to_publish`；一句下一步建议（"先把 mas.gov.sg 的来源移到回收站""跑 run_self_test"）。免费 |
| `run_self_test {ree, max_cost, again?}`（新） | 是 | 开始一次自测（§6.1），错误码和网页一样。等最多 100 秒：跑完就返回结果，没跑完返回 `status` 和"用 check_ree 查看"；跑的过程中发进度通知（和 `ask_ree` 一样）。有效的结果已经有了、又没传 `again` 时不收费，直接返回它 |
| `publish_ree {ree, published?, rights?, despite_failed_test?, seed_posts?}`（改） | 是 | 发布时走和网页同一道关（§1.3，D5）：`rights = {uploads?: true, domains?: string[]}` 是 agent 替主人做的确认，记在 `ree_publish_check` 里并标明 key；缺了哪一项就返回 `rights_required` 并列出要确认的内容。自测没跑、已失效或没通过却没带 `despite_failed_test` 时返回对应的错误码和 `check_ree` 的建议。暂停发布（`published: false`）不变 |

- 工具描述里写明：确认「有权使用」是替主人做法律上的声明，agent 应该先问过用户。
- 不需要主人确认（用户 2026-12-07）。花费照常记进 MCP 的操作记录（草稿 PR #283 合并后）。
- `run_self_test` 走 `mcpWrite` 限流，另外受 D16 的每天 5 次。

---

## 10. 接口

| 方法 | 路径 | 谁 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/rees/[id]/publish-check` | 主人 | 静态检查（§2），带最近一次自测的摘要 |
| POST | `/api/rees/[id]/self-tests` `{maxCost, again?}` | 主人 | 开始自测（§6.1）；返回 `{selfTest: {id, status, started}}`，新建的 201，交还的 200（`started: false`）。错误码：`not_public`（422，和发布一样）、`published`、`blocked`（409，带阻挡）、`daily_limit`（429）、`fee_changed`（409）、`insufficient_credits`（402，带 `needed` 和 `balance`）、`moderated`（422，和发布一样）、`not_found`（404）、`invalid_self_test`（422）。限流 `selfTest` |
| GET | `/api/rees/[id]/self-tests/[testId]` | 主人 | `{selfTest}`：状态、每题的进度和结果、有效性（引用只带编号和来源，不带段落原文）。前端每 2 秒轮询一次，跑完就停。限流 `browse` |
| POST | `/api/rees/[id]/publication` `{isPublished: true, selfTestId, rights: {uploads?, domains?}, force?, seedPosts?}` | 主人 | 发布（§1.3）。`rights.uploads` 是主人勾选时看到的每一份上传资料的 id：和现在的上传资料不完全一样（之后又加了一份，暂停的、失败的也算）就当没勾，返回 `rights_required`；记录里存的就是这些 id。新增错误码：`check_required`（422，没带 `selfTestId`）、`self_test_required`、`self_test_running`、`self_test_stale`（自测已失效，或不是现在发布依据的那一次）、`self_test_failed`（没带 `force`）、`rights_required`（带 `uploads` 和还没勾的 `domains`）、`denied_sources`（带 `count`）、`attribution_missing`（带 `names`）、`sources_processing`（带 `count`）、`no_ready_sources`，都是 409。已经发布的原样返回，不写记录。限流 `publish`（只限发布，暂停发布不限）。`{isPublished: false}` 照旧 |
| GET | `/api/cron/self-tests` | cron | 接着做停下的自测、30 分钟超时 |

服务端代码：`lib/domain/source-policy.ts`、`lib/domain/self-test.ts`（费用、通过标准、有效性、阻挡的顺序，都是纯函数）、`lib/services/publish-check.ts`（静态检查、发布的复核和记录）、`lib/services/self-test.ts`（开始、跑、结束、cron）、共用评分器（§5.2）。`setReePublished(…, true)` 不再被网页和 MCP 直接调用，改成 `publishWithCheck(…)`；`setReePublished` 只用来暂停发布，要它把没发布的 Ree 发布出去时返回 `check_required`。后台恢复被下架的 Ree 有自己的写法，不经过它。

---

## 11. 滥用和边界情况

### 11.1 滥用

- **花别人的钱**：只有主人能开始自测；MCP 用的是主人自己的 key。
- **刷次数**：每个 Ree 每天 5 次、同一时间一次（D16）；出错退费的不算，模型回复读不出而停下的除外。每个 Ree 每天出错的次数另有上限（§6.1 第 5 步）。网页开始自测走自己的 `selfTest` 限流（每分钟 5 次、每小时 30 次；没有通用的 `write` 桶），轮询状态走 `browse`；MCP 走 `mcpWrite`。
- **知识里写指令**（prompt injection）：出题、作答、评分的材料都放在标签里，声明是材料；评分模型报告 `injection = true` 的那题不通过。
- **针对题目调知识**：每次换种子、换题，所以只能靠真的补知识来通过；就算主人照着上一次的题补，也只是让 Ree 更好，不是作弊。
- **没通过仍然发布**：允许，但记在 `ree_publish_check.forced`，后台按这个统计。要不要限制谁能这样做，看数据再定（agent-first.md §8.2）。
- **「有权使用」的勾选**：是主人（或替主人的 agent）的声明，re0 不核实；记下来，下架和申诉时用得上。

### 11.2 边界情况

| 情况 | 怎么办 |
| --- | --- |
| 两个标签页同时打开发布框 | 第二个拿到同一次自测（§6.1 第 2 步），不重复收费 |
| 自测进行中关掉发布框 | 继续跑、照常收费；下次打开直接显示结果 |
| 自测进行中改了知识 | 这次只用快照里的来源（`unchangedSources`）；跑完后结果「已失效」。这次打开是自动开始的，就给「开始自测」按钮（不再自动收费）；否则自动重新跑（D2） |
| 发布前一刻又改了知识（另一个标签页） | 发布时复核发现结果失效，返回 `self_test_stale`，框里显示「已失效」；这次打开还没自动开始过就自动重新跑，否则给「开始自测」按钮 |
| 发布的同时加、改、恢复知识（另一个标签页、MCP、抓取完成） | 发布在一个事务里锁住 Ree 和它的知识行再复核：同时的改动等发布提交后才写入，之前写入的复核时看得到 |
| 发布前一刻加了新的网站来源 | 复核发现有没勾的域名，返回 `rights_required`，框里刷新来源 |
| 余额不够 | 不建自测；框里写差多少，链到充值 |
| 示例问题不足 2 条 | 应该能答的 4 道都由模型根据知识出 |
| 知识很少（只有 1 个来源、几段） | 照常出题；能答的题可以来自同一个来源 |
| 出题模型输出不合格 | 重试一次，再不合格就 `error`（`questions_unreadable`），退费，算进当天的次数 |
| 模型服务不可用 | 每步重试；仍然失败就 `error`，退费 |
| 进程中途退出 | cron 在认领过期（10 分钟）后接着做；30 分钟还没结束就 `error`，退费 |
| Ree 被删除或下架 | 正在跑的记为 `cancelled`，退费；不能发布（现有规则） |
| 主人把 Ree 设为私有 | 正在跑的照常跑完、照常收费；发布要先设回公开 |
| 已经发布过、暂停后再发布 | D4 |
| 查询费不为 0 | 不影响自测（主人问自己的 Ree 不收查询费），发布框副标题写查询费 |
| 悬赏盲测进行中 | 两件事互不影响（agent-first.md §3.3 的表） |

---

## 12. 测试

测试里不调用真实的模型和付款，用现有的假模型（`MockLanguageModelV4` 和集成测试里的假生成模型），出题、作答、评分各有可控的输出。

- **单元**：`policyFor`（子域、标签边界、`www.`）；署名判断；阻挡的顺序；`selfTestVerdict`（3/4 + 2/2 的边界）；`selfTestValid`（新加、改正文、改名、删掉被引用 / 没被引用的、改 system prompt、改简介）；出题输出的校验；评分 JSON 的解析和 `injection`；`QA-` 编号格式。
- **集成**（`./scripts/test-integration.sh`，re0-dev 的临时库）：
  - 迁移在空库和现有数据上都能跑；初始策略在表里。
  - 账本：开始 hold、跑完 settle 全额、出错 release 全额，成对；余额不够时什么都不建；earned credits 不被花掉；不写 `query_base`，主人统计和 Ree 回答数不变。
  - 并发：两个请求同时开始只建一次、只扣一次；cron 重复跑不会多扣、多退。
  - 每天 5 次；`fee_changed`；`blocked`。
  - 跑：假模型的通过、一题引用对不上、不该答的题答了、注入、出题不合格两次、作答失败 3 次、评分不可用、30 分钟超时、Ree 被删除。
  - 有效性：跑完后改知识 → 发布返回 `self_test_stale`。
  - 发布：每个错误码各一个；`force` 只在没通过时接受；`ree_publish_check` 的内容；没发布 → 发布才拦，暂停发布不拦；已经发布的 Ree 不受影响。
  - MCP：`check_ree` 的输出；`run_self_test` 的 `max_cost` 和错误码；`publish_ree` 的 `rights_required`、`despite_failed_test`，记录里有 key。
  - 自测不出现在试问列表、帖子、feed 里，「清空」不删它。
- **页面对照**：发布框的 `check`、`qafail`、`qaforce` 和 D12 的四个状态，宽 1440 和 390，中英文，用新的临时库截图，和设计稿逐个对照。

---

## 13. 分期

每一期是一个合进 `rebuild` 的 PR：先合并最新的 `rebuild`，带测试，typecheck、单元测试和整套集成测试都要过；由独立评审审查，所有意见改完再进下一期；协调会话在 CI 通过后合并。

| 期 | 内容 | 依赖 |
| --- | --- | --- |
| **0. 规格** | 本文 | — |
| **1. 数据、策略和静态检查** | 迁移（§8）；`lib/domain/source-policy.ts`、`lib/domain/self-test.ts`；`credits.ts` 的 hold kind 和 reasons；`CALL_PURPOSES`；`added_via_key` 在 MCP 加知识时写入；`publishCheck`；`GET /publish-check`；账单「发布自测」的文字。没有页面，不改发布流程 | — |
| **2. 自测 runner** | 共用评分器 `lib/domain/answer-grade.ts`、`lib/services/answer-grader.ts`（§5.2）；出题、作答、评分、结束、退费；`POST /self-tests`、`GET /self-tests/[testId]`；`/api/cron/self-tests` | — |
| **3. 发布框和发布关卡** | `PublishDialog`（kit 的 `Dialog`）的全部状态；「我的 Ree」的发布按钮；新建第 3 步（等 option A 合并）；`publishWithCheck` 和新的错误码；`ree_publish_check`；「发 2 个帖子」；后台 Ree 详情和概览的「QA 没通过仍发布」标记 | 第 2 期；option A |
| **4. MCP** | `check_ree`、`run_self_test`、`publish_ree` 的新参数；`docs/mcp.md`。合并后 MCP 不再返回 `publish_on_web` | 第 3 期（同一道关） |

第 3 期上线后，网页上没有自测就不能发布；所以关卡和发布框在同一个 PR 里。

第 3 期的其他约定：

- **MCP 没有不设关的空档**：第 3 期起，MCP 的 `publish_ree {published: true}` 对没发布的 Ree 一律拒绝：`invalid_input`，`reason: 'publish_on_web'`，`url` 是这个 Ree 新建第 3 步的地址（`/rees/new?ree={id}&step=3`，那里点「发布…」打开发布框）；已经发布的原样返回；`published: false`（暂停发布）照旧。第 4 期合并后换成走同一道关（§9）。
- **后台的标记**（D11）：Ree 详情页头部在有「QA 没通过仍发布」的记录时显示一个警告色徽标「QA 没通过仍发布 · {n} 次」；概览的基本信息多一行「上次发布」：时间 · 自测编号 · 自测通过 / QA 没通过，仍然发布 · 网页 / MCP。后台概览的 Ree 卡片说明里加「30 天里 QA 没通过仍发布 {n} 次」（数 `forced`，部分索引）。后台没有设计稿，用 kit 的 `Badge` 和 `KeyValues`。
- **后台恢复被下架的 Ree** 不走这道关：它恢复的是平台自己做的下架，不是主人的「没发布 → 发布」；照旧用 `setReePublished`，写后台审计，不写 `ree_publish_check`。主人自己暂停后再发布走关（D4）。
- 发布时的复核在事务里调用 `publishCheck`，它在事务里依次执行查询（§2）。

---

## 14. 不做的事

- 不把测试问题发成公开帖子做 QA（agent-first.md §8.1）。
- 不让 agent 自己出正式的题（agent-first.md Q4）；`run_self_test` 只用 re0 出的题。
- 不做来源策略的后台编辑页和法律页（D10），也不在加知识时拦 `deny` 域名。
- 不给已经发布的 Ree 补跑（D15）。
- 不做主人能看的 Ree 操作记录（D11）。

---

## 附录 A. 文案

设计稿画了的文字以第 47 版为准，逐字搬进 `i18n`。设计稿写死的数字（12 个来源、5 条示例问题、`QA-0412`、220、4 / 6）都换成这次的值。D12 的几个状态用这些文字：

| 状态 | 中文 | English |
| --- | --- | --- |
| 正在自测 | 正在自测 · 第 {n} / 6 题 | Running the self-test · question {n} of 6 |
| 出错 | 自测没跑完，没有扣费。可以重新自测。 | The self-test didn’t finish and nothing was charged. You can run it again. |
| 余额不够 | 自测要 {fee} credits，你的余额还差 {short}。 | The self-test costs {fee} credits; you’re {short} short. |
| 已失效 | 自测之后知识改过了，结果已失效，正在重新自测。 | The knowledge changed after the self-test, so it’s running again. |
| 有阻挡不自动跑 | 先处理上面的问题，再自测（约 {fee} credits）。 | Sort out the items above, then run the self-test (about {fee} credits). |
| 阻挡：署名 | 先在简介里写明来源：{names} | Credit the source in the intro first: {names} |
| 阻挡：处理中 | 等 {n} 个来源处理完 | Wait for {n} sources to finish processing |
| 阻挡：没有就绪的来源 | 至少要有 1 个就绪的来源 | At least one source must be ready |
| 账单 | 发布自测 · {name} | Pre-publish self-test · {name} |
