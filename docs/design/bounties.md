# 悬赏 Ree（bounty）：设计稿

- 状态：设计，未实现（2026-11-29）
- 上级文档：[agent-first.md](agent-first.md)。悬赏是建 Ree 的一种动力：用户可以在网站上手动建 Ree，也可以让 Claude、Codex 通过 MCP 建（总文档 §3、§4），建好后来悬赏里跑盲测。
- 界面设计稿：[agent-first-ui/re0-redesign.html](agent-first-ui/re0-redesign.html) 第 19 版的「悬赏」「管理后台 · 悬赏」两个 tab 和「我的 Ree」的「我的悬赏」（打开方式见 [README](agent-first-ui/README.md)）。第 17 版和本文有 12 处做法不同，用户 2026-11-29 已逐条拍板，本文和设计稿都按拍板结果改过（第 18 版改 §12.1 的 Q13–Q24，第 19 版改 §12 的 Q1–Q12），记录在 §12 和 §12.1。
- 参考过的代码：`lib/services/earned.ts`、`payouts.ts`、`payout-minimum.ts`、`payout-funding.ts`、`task-rewards.ts`、`credits.ts`，`docs/design/earned-credits.md`，以及已搁置的比赛设计（`docs/design/competitions.md`，在 `d2663091` 上；实现由 #243 和迁移 0089、0090 撤下）。

> 用户原话：「系统管理员可以发布悬赏 Rees，比如可以发布悬赏某个具体学科或者知识的 Ree，比如古生物，历史等具体的任务，这个任务有具体的指向某个方面和某个知识点，然后设计 5-10 道盲测题目，用户根据悬赏的内容公告，自行创建相关内容的 Ree 后，到悬赏任务里面去跑盲测，如果盲测过关（打分制，需要每个题目都要答对），则发放给用户可以提现的积分作为奖励，盲测不过关则不发放奖励，盲测需要用户自行使用积分付费盲测，整理归纳并实现这个逻辑的相关文档文案以及原型设计」

## 0. 结论

管理员发布一个悬赏，公告写明要什么方面、哪些知识点的 Ree，并出 5–10 道**不公开**的盲测题。用户读公告，自己建一个 Ree（网站上手动建，或用 Claude / Codex 通过 MCP 建），然后报名，并用自己的 credits 付费跑盲测。盲测时，re0 让这个 Ree 只凭它自己的知识、带引用地回答每一道题，评分模型按参考答案和评分标准逐题打分，**每一题都通过才算过关**。

过关后先进入管理员审核。审核通过就发奖励：一笔 earned credits，走现有的账本，可以照现有规则提现（提现时要过 KYC、达到提现最低额；批准前不要求 KYC）。不过关不发奖励，盲测费不退。

奖励由平台出。发布悬赏时预留预算（奖励 × 名额），只按名额限额。每次盲测开始时先占一个名额，没过关就放回；名额都被占着时不能开始新的盲测。

和已搁置的比赛相比：比赛是任何用户都能办的公开赛，截止后一次性批量作答、排名、公布所有回答。悬赏只由管理员发布，是一张"达标就发钱"的任务单：每个用户随时来跑，题目和回答永远不公开，不排名，只有过关和不过关。比赛里能复用的是 Ree 作答流水线、知识冻结（`retrieve` 的 `asOf`）、评分提示词和防注入措施、cron 扫描模式和账本的 hold / settle（§9）。

估算约 12.5 人日（§10）。§12 记录 2026-11-29 和 2026-11-30 拍板的结果。上线前的关卡只剩条款文本（Q10）；冷却结束通知的发送条件和实现仍是暂定（§7.5、§12.2）。

## 1. 角色和流程

### 1.1 管理员

1. 在管理后台 `/admin/bounties/new` 建草稿，填：
   - **学科**（例如古生物、历史）和**范围**：具体指向哪个方面，例如"中生代海生爬行类"；
   - **知识点**：3–10 条，写在公告里，例如"鱼龙、蛇颈龙、沧龙的分类和演化关系""主要化石产地"；
   - **公告**：中英文各一份，用 §7.1 的模板；
   - **盲测题**：5–10 道，每道有题干、参考答案、评分标准，可选 1–3 个改写（§3.4）；
   - **奖励**：每个过关者得多少 earned credits；
   - **名额**：最多几个人能拿到奖励，预算 = 奖励 × 名额；
   - **盲测费**：每跑一次收多少 credits（默认 200）；
   - **截止时间**；
   - **次数限制**：每个用户在这个悬赏里一共最多跑几次（默认 3，不分是哪个 Ree）、两次之间至少隔多久（默认 6 小时）；
   - **领奖条件**：Ree 必须公开并发布，发奖后至少保持公开多少天（§4.4）。
2. **试跑**（可选，平台付费）：选一个现有的 Ree（例如官方 Ree）跑一次，看题目和评分标准是否合理。管理员能看到每一题的回答和评分，用来校准。
3. **发布**：检查预算（§5.3），把悬赏变成 `live`，公告出现在悬赏列表里。
4. **审核过关者**（§4.5）：看过关那次盲测的回答、引用和知识快照，批准或驳回。批准即发奖。
5. 处理申诉（§6.5），必要时暂停、延期或提前结束悬赏。

### 1.2 参赛用户

1. 在 `/bounties` 看到悬赏，打开公告：范围、知识点、奖励、剩余名额、截止时间、盲测费、规则。
2. 自己建一个 Ree：在网站上手动建（总文档 §3.1），或者让 Claude / Codex 读公告后通过 MCP 建（总文档 §4，`list_bounties` 能读到公告）。
3. **报名**：选一个自己的 Ree 参加这个悬赏。报名免费，只检查条件（§4.1）。
4. **跑盲测**：确认弹窗写明费用、剩余次数和"不过关不退费"，确认后扣费、占一个名额，开始。名额都被占着（有人在跑或在等审核）时按钮不可用，写明"名额暂满，有人没过关就会放出"。几分钟后出结果：
   - 过关：显示"过关，等待审核"；
   - 不过关：显示总分和通过了几题，例如"72 分，通过 6 / 8 题"，**不显示是哪几题，也不显示题目**（2026-11-29 定，§12 Q1）。
5. 不过关就补知识，等冷却时间过后再跑，直到次数用完。下一次盲测用的是开始那一刻的知识（§3.3），补完直接再跑即可。
6. 过关后等管理员审核（7 天内）；通过后收到奖励通知，earned credits 到账，可以照现有规则提现（§5.2），提现时再做 KYC。

### 1.3 其他人

- 未登录访客能看悬赏列表和公告，不能报名。
- 悬赏结束后，公告页列出拿到奖励的 Ree（公开的 Ree 卡片，链到 Ree 页），但不公开题目、参考答案、任何一次盲测的回答和分数。

## 2. 名词

| 名词 | 含义 | 落地 |
| --- | --- | --- |
| 悬赏 bounty | 一个任务：范围、知识点、公告、题目、奖励、名额、费用、截止时间 | 表 `bounty` |
| 盲测题 question | 不公开的题目，带参考答案、评分标准和改写 | 表 `bounty_question` |
| 参赛 entry | 一个 Ree 参加一个悬赏 | 表 `bounty_entry`，`unique (bounty_id, ree_id)` |
| 盲测 run | 一次付费的盲测 | 表 `bounty_run` |
| 逐题结果 | 一次盲测里一道题的回答、引用和评分 | 表 `bounty_run_answer` |
| 知识快照 snapshot | 盲测开始那一刻 Ree 的知识和设定 | `bounty_run.snapshot`，作答时用 `retrieve(…, { asOf })` |
| 名额 slot | 能拿奖励的人数。进行中的盲测、等待审核和已获奖的参赛各占一个 | `bounty.max_winners`，已占用的记在 `bounty.slots_taken`，每次盲测占没占记在 `bounty_run.slot_state` |

## 3. 盲测

### 3.1 一次盲测怎么跑

1. **开始**（`POST /api/bounties/entries/[id]/runs`，或 MCP `run_bounty_test`）：在一个事务里检查条件（悬赏是 `live`、Ree 符合 §4.1、这个用户没有进行中的盲测、次数和冷却、余额），锁住 `bounty` 行，`slots_taken < max_winners` 才允许开始，并**占一个名额**（`slots_taken + 1`，`bounty_run.slot_state = 'held'`，§5.4）；然后为盲测费下一笔 hold（`credit_hold.kind = 'bounty_run'`），写一行 `bounty_run`（`queued`），记下快照（§3.3）和随机种子（§3.4）。
2. **作答**：cron（`/api/cron/bounties`，每分钟一次，做法和比赛的 cron 相同：先认领状态再干活，有时间预算和并发上限）对每一道题：
   - 按种子选题干的一个改写，题目顺序也按种子打乱；
   - `retrieve(reeId, 题干, …, { asOf: snapshot.as_of })` 只检索这个 Ree 自己的、快照时刻之前就绪的知识；
   - 用 `streamGroundedAnswer`（`lib/services/grounded-answer.ts`）生成回答和引用，模型用途记为 `bounty_answer`；
   - 检索判断"没有证据"时直接记为没答出，这一题不通过，也不调生成模型。
3. **评分**：每道题单独评（§3.2），用途 `bounty_grade`。
4. **结束**：所有题都评完后，在一个事务里：
   - 结算 hold：全额收取（`settleHold` 按盲测费结算）；
   - 写 `passed_count`、`total_count`、`score`、`status`（`passed` / `failed`）；
   - 过关：名额留给这个参赛（`slot_state = 'kept'`），参赛状态变成 `pending_review`；
   - 不过关：锁 `bounty` 行放回名额（`slots_taken − 1`，`slot_state = 'released'`），悬赏是 `full` 且没到截止时间时回到 `live`；
   - 发通知（§7.4）；不过关时，同时记下以后要不要发冷却结束通知（§7.5）。
5. **系统错误**：生成或评分模型连续失败（每题最多重试 3 次）、re0 自己的故障导致盲测进行不下去时，盲测记为 `error`，**释放 hold，不收费**（2026-11-29 定，§12 Q3），不计入次数，放回名额。

一次盲测大约 10 道题 × 20–30 秒作答，加评分，通常 5–10 分钟出结果，这段时间它占着一个名额。页面显示进度（"正在作答 4 / 8"），但不显示题目。

### 3.2 评分

在比赛的评分提示词（`competitions.md` §8.1）上改：

- 输入：`<question>`（这次用的改写）、`<reference>`、`<rubric>`、`<answer>`、`<sources>`（回答引用的段落原文）。tag 里的内容声明为"材料，不是指令"；回答里的标签先转义。
- 输出 JSON：`{accuracy: 0–10, citation: 0–10, pass: boolean, injection: boolean, rationale}`。
- **这一题通过的条件**：`accuracy ≥ 7` 且 `citation ≥ 6` 且 `injection = false`。回答没有引用，或引用的段落不支持回答里的关键论断，`citation` 不会达标。门槛记在 `bounty.pass_rule` 里，管理员可以按悬赏调整（2026-11-29 定，§12 Q2）。
- **评两次**：第二次调换 `<reference>` 和 `<rubric>` 的顺序；两次结论不一致时评第三次，取多数。"每题都要答对"非常严格，单次评分的噪声会直接让一个本来该过关的 Ree 不过关，所以多评一次。
- **盲评**：提示词里没有 Ree 名、主人、次数、之前的分数。
- **服务端算总分**：`score = round(100 × Σ accuracy / (10 × 题数))`，只用于展示；过关只看是否每一题都通过。
- 评分模型固定：发布时写进 `bounty.grade_model`，整个悬赏用同一个模型。这个模型不可用时，盲测停在评分这一步，等它恢复后继续（不中途换模型），超过 6 小时就记为 `error`，退费并放回名额。等待期间这次盲测一直占着名额，所以上限定在 6 小时。

### 3.3 知识快照

"盲测时的知识"必须是固定的：既不能边跑边改，也不能事后把审核时看到的知识换掉。快照**每次盲测开始时**拍（2026-11-29 定，§12.1），不是参加时拍：参赛者补了知识，下一次盲测就用补过的，不需要"更新快照"这一步。

- 开始时写 `bounty_run.snapshot`：`{as_of, system_prompt_digest, knowledge: [{id, title, kind, updated_at, chars, digest}]}`。`digest` 是这条 source 正文的 sha256，用于审核和查重（§4.3）。
- 作答时 `retrieve` 加 `asOf`：只用 `created_at <= as_of` 且 `updated_at <= as_of`、并且现在仍然 ready 的知识。比赛的实现里有过这个参数（`c8c51a6e` 随比赛一起删掉了），照它恢复。
- system prompt 在开始时复制进 `bounty_run.system_prompt`，作答时用它。
- 盲测进行中主人改了知识：改过的、新加的不参与这一次；删掉或暂停的也不参与（算主人自己的选择）。结果页提示"盲测期间你改了 n 条知识，它们没有参与这一次"。
- 审核看的是过关那一次的快照，并且核对这些 source 现在还在、内容没变（`digest` 一致）。不一致时提示管理员"过关之后知识被改过"。

### 3.4 题目不能泄露

题目是悬赏的全部价值，一旦泄露，任何人都能做一个只装着答案的 Ree。

**存储和读取**
- 题干、改写、参考答案、评分标准只存在 `bounty_question`。只有两处会读这些列：管理后台的悬赏编辑页（有审计，见下），和盲测 runner、评分的服务端调用。都走 `lib/services/bounties.ts` 里专门的 select；其他查询一律用不含这些列的投影，有单元测试断言公开接口、页面的 RSC payload、MCP 的返回里都不含题目。
- 管理员打开题目编辑页、查看某次盲测的逐题结果时，各写一条 `admin_audit`（`bounty.questions.view`、`bounty.run.view`）。

**不进 Ree 的可见历史**
- 盲测**不用**试问（`askReeTry`）或私密帖：那些会出现在 Ree 主人的试问列表里。回答只写进 `bounty_run_answer`。
- 盲测不计入 Ree 的回答数、统计、排名、角色门槛（`ree-counts`），也不进「我的帖子」、Ree 页的「回答」、feed、sitemap、搜索。
- 账本里盲测费的 `credit_entry.note` 只写"悬赏盲测 · <悬赏名>"，不写题目。

**不进日志**
- `model_call` 只记模型、token 数和成本，不存提示词和输出（已核对 `db/schema.ts`），不用改。
- 盲测 runner 和评分代码里，错误日志只记 run id、题目序号和错误码，不记题干、回答和模型返回的原文；有单元测试检查日志调用的参数。
- 模型请求走 AI Gateway；如果后台模型配置支持零数据保留，这两个用途优先用开了零数据保留的配置。

**不回给参赛者**
- 结果只有总分和通过题数（§12 Q1）。不显示逐题对错、回答、引用、评分理由。
- 申诉（§6.5）也不把回答或题目给参赛者，只告诉他结论。

**改写和打乱**
- 每道题有 1–3 个改写（意思相同、措辞不同；2026-11-29 定，§12 Q12），管理员在后台出题卡里写，或者点"生成改写"让模型写好再由管理员改（用途 `bounty_variant`，平台付费）。
- 每次盲测按种子为每道题随机选一个改写，并打乱题目顺序。这样即使参赛者从 Ree 的检索行为里猜到题目的一部分措辞，下一次题面也可能不同；评分始终对照同一份参考答案。

### 3.5 为什么不显示逐题对错

不过关时只显示"72 分，通过 6 / 8 题"。如果显示是哪几题没过，参赛者可以反复跑、对比，把没过的题定位到某个知识点，再针对性地补"答案"而不是补知识。不显示的代价是参赛者不知道该补哪里，只能按公告的知识点去补。

考虑过的折中办法：因为每次题目顺序都被打乱，可以显示"第 1–8 题"各自的对错，但序号只对这一次有效，参赛者无法把序号和题目对上。它仍然会透露"有几题过了"之外的信息（例如总是同一类题没过），所以不做（2026-11-29 定，§12 Q1）。

## 4. 防作弊

### 4.1 能报名的 Ree

- 自己名下的 Ree，没有被下架，至少 1 条 ready 的知识；
- 一个 Ree 同时只能参加一个悬赏，拿过奖励的 Ree 不能再参加别的悬赏（2026-11-29 定，§12 Q6）；
- 报名时可以是私有的，领奖前必须公开并发布（§4.4）；
- 管理员和官方账号的 Ree 不能报名。

### 4.2 一个人只能领一次

- 每个用户在一个悬赏里最多报名 `bounty.max_entries_per_user` 个 Ree（默认 1），最多拿 1 次奖励（部分唯一索引：`bounty_entry (bounty_id, user_id) where status in ('pending_review', 'awarded')`）。
- **批准前不要求 KYC**（2026-11-29 定，§12.1 Q16）：奖励先进可提现余额，提现时照现有规则做 KYC。同一个人用多个账号参加时：
  - 审核时：核对方式内容待定，结果只作提示。
  - 提现时：提现审核（`payout-funding` 的 `bounty` 来源，§5.2）发现同一个人在同一个悬赏里领了不止一笔时（核对方式内容待定），只保留最早的一笔，其余的不能提现，由管理员扣回（这几笔还没离开平台，扣回只是一条账本冲销），这些账号以后不能再参加悬赏。

### 4.3 查重：复制的 Ree 不算

- 审核页对比过关快照里每条 source 的 `digest`：和这个悬赏里其他参赛 Ree 的快照、和全站其他用户的 Ree 的 source 有重合的，列出来。"同一份公开资料被两个人分别上传"是正常的；"两个账号的知识几乎完全一样"或"知识直接来自另一个参赛者"会被标红。
- 查重只给管理员看，不自动驳回。
- 用 `chunk` 级别的指纹（`passageDigest`）比整条 source 更准，但要扫的数据多，第一期先按 source 比，chunk 级放到之后（§10）。
- **和参考答案的重合**（设计稿第 17 版）：一次没过关之后新加进来的来源，如果和某道题的参考答案高度重合（例如连续文字重合超过 50%），审核页给提醒，例如"第 1 次没过（6/8）后加了 3 个来源，其中 1 个和参考答案重合 64%"。这是"拿到题目的人往知识里塞答案"最直接的信号。只提醒，不自动驳回；只给管理员看，不告诉参赛者是哪道题。

### 4.4 Ree 必须是真的讲这个

过关只证明它答对了这几道题。悬赏要的是一个讲这个方面的、能公开使用的 Ree，所以：

- 领奖前 Ree 必须公开并发布，至少有介绍和 3 条示例问题（和总文档 §4.4 的静态检查一致），并在发奖后至少保持公开 `bounty.keep_public_days` 天（默认 90；2026-11-29 定）。报名和跑盲测时可以是私有的。
- 管理员审核时看快照里的知识：数量、类型、总字数、来源。只装了几段"题目答案"的 Ree（知识很少、内容和公告的知识点对不上、像是一份答题卡）驳回。审核标准写在规则里（§7.2），参赛者事先知道。
- 发奖后提前转私有或删除：不追回奖励（追回要动账本，代价大），但这个账号以后不能再参加悬赏，并在后台标记（2026-11-29 定，§12 Q7）。保持期内主人在「我的 Ree」里点转私有或删除时，先弹警告写明到哪天为止、不追回、以后不能参加悬赏，确认后才执行（设计稿第 19 版的「拿过奖励的 Ree 转私有」）。
- **发奖后被管理员下架**（2026-11-30 定，总文档 §15 U29）：管理员下架不受保持公开期限制，奖励怎么处理看下架理由。下架框里先选理由的类别：
  - **违规**（知识是抄来的或编造的）：扣回这笔奖励里**还没提现**的部分，也就是 `award_grant_id` 那笔 grant 的 `remaining`，不动用户的其他收入（已经提现或在 re0 里花掉的部分不追）。在下架的同一个事务里写一条账本冲销（`CREDIT_ENTRY_REASONS` 加 `bounty_reward_clawback`，`ref_id` 指向参赛记录），记在 `bounty_entry.clawed_back_credits`。奖励被审核中的提现申请冻结时（`payout_hold`，还没打款，算没提现），先拒绝那笔申请、放回冻结，再扣回；已经打款的不追。这个账号以后不能再参加悬赏（和 Q7 一样）。冻结的处理方式和不能再参加悬赏，都是 2026-11-30 定的（§12.2 D3）。
  - **其他理由**（主人没有过错，例如知识已经过时、按法律要求下架；例子是 2026-11-30 定的，§12.2 D3）：不扣回，也不算主人违反保持公开期。
  - 两种都写 `admin_audit`（`bounty.takedown_clawback` 或 `bounty.takedown_keep`），理由的类别和扣回的数额写在线上已有的 `takedown` 通知里，不另加通知种类。
  - 悬赏规则第 7 条（§7.2）和条款草案（§7.3）都写了这条，参赛者事先知道（2026-11-30 定，§12.2 D2）。条款文本仍要等 Q10 确认。

### 4.5 管理员审核

过关后参赛状态是 `pending_review`，在后台 `/admin/bounties/[id]/review` 排队：

- 看：Ree 的基本信息和当前公开状态、过关那次的快照、逐题回答、引用和评分理由、查重结果、可能是同一个人的其他账号（§4.2）、这个用户在这个悬赏里的全部盲测记录（次数、分数变化）。
- **批准**：发奖（§5.2），参赛状态 `awarded`，通知用户，写 `admin_audit`（`bounty.award`）。不看 KYC 是否完成。
- **驳回**：必须写理由（会发给用户），释放名额，参赛状态 `rejected`。驳回后这个 Ree 不能再参加这个悬赏，这次盲测费不退、次数照算；用户可以在 14 天内申诉一次。申诉后撤销驳回的，照常发奖（§6.5）。
- **过关时 Ree 还是私有的**（设计稿第 19 版的「通过 · 要公开才能领奖」）：参赛状态是 `pending_review`，名额留着，但要等主人公开并发布后才进审核队列，7 天的审核时限从公开那一刻算；名额最多保留 14 天（`slot_held_until`），到期没公开就自动驳回并放回名额。
- **要求补充**：例如介绍或示例问题不够，参赛状态保持 `pending_review`，名额同样保留 14 天，到期没补齐就自动驳回。
- 审核时限：管理员 7 天内处理（2026-11-29 定）；超时在后台标红，不自动批准。

### 4.6 反复试探

- 次数限制：每个用户在这个悬赏里一共最多 3 次（不管用哪个 Ree），两次之间至少隔 6 小时（从上一次结束算），同一时间只能有一次进行中的盲测；都由管理员按悬赏设置，默认值是 2026-11-29 定的。不再分"每个 Ree 几次"和"每人几次"两种限制。`error` 的那次不计次数，也不触发冷却。冷却结束、真的能再跑时发一条通知（§7.5）。
- 盲测费本身就是试探的成本。
- 不显示逐题对错（§3.5）。
- 每次改写和顺序不同（§3.4）。

## 5. 钱

### 5.1 盲测费

- 管理员按悬赏设定，开始时冻结，结束时**全额收取，不过关也不退**。系统错误退费（§12 Q3）。
- 用 spendable credits 付（Plan、赠送、Pack），和问答一样；earned credits 不会被花掉（`earned-credits.md`）。赠送和兑换码来的 credits 也能付（2026-11-29 定，§12 Q5）：奖励要人工审核，提现照现有规则。
- 平台成本：每题一次作答（检索 + 一次生成，约等于一个基础费 20 credits 的成本）加 2–3 次评分调用，每题约 25–35 credits。5 题一次约 125–175 credits，10 题约 250–350 credits。默认盲测费 200 credits（2026-11-29 定）：5–6 题的悬赏大致够成本，题更多时平台贴一部分。后台建悬赏时显示"每次盲测预计成本"，盲测费低于成本时提示，由管理员决定是否提高。
- 账本：新 hold kind `bounty_run`，reason `bounty_run_hold` / `bounty_run_fee` / `bounty_run_release`，`ref_id` 为 run id。余额页显示成"悬赏盲测"。

### 5.2 奖励

- 审核批准时，在同一个事务里 `addGrant(tx, {userId, source: 'earned', amount: reward, reason: 'bounty_reward', refId: entryId, withdrawableAt: now})`，写 `bounty_entry.award_grant_id`。
- **立即可提现**（2026-11-29 定，§12 Q8）：和邀请奖励一样，`withdrawableAt` 为发奖时刻。query fee 的 earned credits 要等 30 天（`EARNED_MATURITY_DAYS`），是为了等付钱那一方的退款和拒付；平台出的奖励没有这个风险，而且已经过了人工审核。
- 之后完全走现有规则：
  - **提现**：要先完成 KYC 才能设置 PayPal（`setPaypalEmail` 的 `kyc_required`），达到提现最低额（`effectivePayoutMinimum`，默认 `PAYOUT_MIN_CREDITS` = 500,000，即 50 美元）才能申请，管理员审核后人工打款。奖励低于最低额时，结果页和通知写明"攒到 500,000 才能提现，或者在余额页换成 Pack credits"。
  - **换成 Pack credits**、**抵扣 Plan / Pack**：照 `earned-credits.md`。
- **批准前不要求 KYC**（2026-11-29 定）：批准就发奖，没有"等 KYC"这一步。奖励到账后，提现时照现有规则先完成 KYC。奖励低于提现最低额或者用户一直不做 KYC，奖励就留在余额里，可以换成 Pack credits 用掉。
- **提现审核里能看出来源**：`payout-funding.ts` 新增一类来源 `bounty`：earned grant 由 `bounty_reward` 条目记入，`ref_id` 指向参赛记录，审核页显示"来自悬赏「…」，于 … 由 … 批准"。提现审核在这里处理"同一个人在同一个悬赏里只领一次"（§4.2）。

### 5.3 预算

平台不是一个有 credits 的账户，"预留"记在悬赏自己身上：

- `bounty.budget_credits = reward_credits × max_winners`，发布时写入；`bounty.awarded_credits` 记已发出的。
- 全站上限：后台设置 `bounty_settings.max_open_budget`（所有 `live`、`paused`、`full` 的悬赏的预算减去已发出的，之和不能超过它）。发布时在 `pg_advisory_xact_lock('bounty:budget')` 下检查。
- 后台财务页加一行"悬赏：已承诺 / 已发出"，承诺 = 未结束悬赏的剩余预算加上等待审核的名额。

### 5.4 名额和并发

**开始盲测时占名额，没过关再放回**（2026-11-29 定，§12.1 Q14）。这样过关的人一定有名额，不会出现"过关了但名额已满"，也就没有那种情况下的退费。

- **开始**：锁 `bounty` 行，`slots_taken < max_winners` 才允许开始，`slots_taken + 1`，`bounty_run.slot_state = 'held'`。
- **过关**：名额不动，转给参赛记录（`slot_state = 'kept'`），参赛状态 `pending_review`。
- **没过关、出错、取消**：锁 `bounty` 行，`slots_taken − 1`，`slot_state = 'released'`。`slot_state` 只能从 `held` 变一次，重复执行不会多放。
- **审核驳回、补充材料超时、参赛被取消资格**：放回名额。
- **已获奖**：名额永久占用。
- 名额都被占着（进行中的盲测 + 等待审核 + 已获奖 = `max_winners`）时悬赏变成 `full`，不能开始新的盲测，页面写"名额暂满，有人没过关就会放出"；有名额放回且没到截止时间时回到 `live`。已获奖的占满了全部名额时，悬赏直接 `ended`。
- 占着名额的盲测最长占多久：正常 5–10 分钟；评分模型不可用时最多 6 小时（§3.2），到时记为 `error` 并放回。
- 这样做的代价：名额少、参赛的人多时，大家要排着等别人跑完。不做排队，按钮不可用时页面只提示稍后再来。名额放出本身不发通知；唯一和名额有关的是冷却结束通知：冷却结束时没有空余名额，就等有了再发，最多等 24 小时，每次没过关最多发一条（§7.5，暂定）。
- 所有发奖都在 `bounty` 行锁下检查 `awarded_credits + reward <= budget_credits`，双重保险。

## 6. 状态和边界情况

### 6.1 悬赏 `bounty.status`

```
draft ──发布──▶ live ◀──恢复── paused
                 │  └──暂停──▶ paused
                 ├──名额占满──▶ full ──有名额释放且未截止──▶ live
                 └──截止 / 管理员提前结束──▶ ended
draft ──删除──▶（删除）     live / paused / full ──管理员取消──▶ cancelled
```

| 状态 | 能报名 | 能开始盲测 | 公开可见 |
| --- | --- | --- | --- |
| `draft` | 否 | 否（只有管理员试跑） | 否 |
| `live` | 是 | 是 | 是 |
| `paused` | 否 | 否；已经开始的跑完；已报名的保留 | 是，标"暂停中" |
| `full` | 是 | 否；进行中的跑完，没过关的放回名额后回到 `live`（§5.4） | 是，标"名额暂满" |
| `ended` | 否 | 否；截止前开始的跑完，仍可过关 | 是，列出获奖 Ree |
| `cancelled` | 否 | 否；进行中的盲测退费 | 是，标"已取消"，写明原因 |

- 截止时等待审核的照常审核、发奖。
- 管理员**提前结束**要二次确认，确认框写明"进行中的 n 次盲测会跑完，过关的照常审核；之后不能再报名和开始盲测"。
- **暂停**：不能报名、不能开始新的盲测；已经报名的保留，进行中的跑完，恢复后照常。
- 取消时：进行中的盲测释放 hold；等待审核的由管理员逐个决定（推荐照常审核，已经过关的人不应吃亏），写在取消原因里。

### 6.2 参赛 `bounty_entry.status`

`entered` → `pending_review`（过关，名额留给它）→ `awarded` ｜ `rejected`；`entered` → `withdrawn`（用户撤回，没有进行中的盲测时）｜ `disqualified`（管理员取消资格，例如查重或 Ree 被下架）。没有"等 KYC"的状态。

申诉后撤销驳回的，从 `rejected` 转出，照常发奖（2026-11-29 定，§6.5）：没有空余名额时，管理员先加一个；Ree 仍要公开并发布，发奖前的其他检查也照旧。**转到哪个现有状态还没定，是暂定**：建议先回到 `pending_review`，发奖后变成 `awarded`。不新增状态。

### 6.3 盲测 `bounty_run.status`

`queued` → `running` → `grading` → `passed` ｜ `failed` ｜ `error`；`queued` 时 Ree 被删除或下架 → `cancelled`（退费）。除 `passed` 外，结束时都放回名额（§5.4）。

### 6.4 边界情况

| 情况 | 处理 |
| --- | --- |
| 有人报名后管理员要改悬赏（2026-11-29 定） | 公告的文字（错别字、补充说明）可以改，保留修改记录，公告页显示"于 … 更新"。题目、参考答案、评分标准、改写：**有人报名之后就锁定**，要改只能结束这个悬赏、另发一个。奖励和盲测费都**只能加不能减**，盲测费加了只对之后开始的盲测生效；名额只能加，或减到不少于已占用的数；截止时间只能延后；次数限制只能放宽。每次改动写 `admin_audit` |
| 盲测进行中 Ree 被删除 | 后续作答拿不到 Ree，盲测记为 `failed`（`ree_gone`），不退费（主人自己删的）；参赛记录随 Ree 一起失效 |
| 盲测进行中 Ree 被管理员下架 | 记为 `error`，退费；参赛记录 `disqualified` |
| 发奖后 Ree 被管理员下架 | 看理由（2026-11-30 定，§4.4）：违规（抄来的或编造的知识）扣回还没提现的部分，其他理由不扣回；参赛记录仍是 `awarded` |
| 盲测进行中改了知识或设定 | 不影响这一次（§3.3），结果页提示 |
| 余额不够 | 开始时冻结失败，提示差多少、去充值；不建盲测记录 |
| 过关后、审核前 Ree 被改 | 审核页提示"过关之后知识被改过"，管理员决定；通常要求用户恢复，或者驳回后让他重跑（不计次数） |
| 过关后、审核前 Ree 被删除 | 自动驳回，释放名额 |
| 名额只剩一个、两个人同时点开始 | `bounty` 行锁下先到的开始并占名额；后到的不扣费，提示"名额暂满" |
| 名额都被进行中的盲测占着 | 不能开始；页面写明有几次正在跑，几分钟后再来（§5.4） |
| 用户对结果有异议 | §6.5 |
| 评分模型长时间不可用 | §3.2：超过 6 小时记为 `error`，退费 |
| 账号被停用 | 进行中的盲测跑完；不发奖；等待审核的自动驳回 |

### 6.5 申诉

- 不过关（或被驳回）后 14 天内，用户可以对那一次申诉一次，写一段理由（≤ 1000 字）。每个用户在一个悬赏里最多申诉 3 次。（2026-11-29 定：驳回要写理由，可以申诉一次。）
- 管理员在后台看那一次的逐题回答、引用和评分理由，可以：维持结果；或者改判某一题为通过（写理由）。改判后所有题都通过的，这一次变成过关，参赛状态 `pending_review`。那次没过关时名额已经放回，所以改判时在 `bounty` 行锁下重新占一个；没有空余名额时，后台提示管理员把名额加一（名额只能加，§6.4；预算随之增加，受 §5.3 的全站上限约束）再改判，因为错的是评分，不该由参赛者承担（2026-11-29 定，§12.1）。加的这个名额在同一个事务里马上被这次改判占用，不对其他人开放，悬赏保持 `full`；加名额和改判各写一条 `admin_audit`。驳回被改判的，名额同理：没有空余名额时，管理员先加一个再改判，改判后照常发奖（2026-11-29 定）。Ree 仍要公开并发布（§4.4），发奖前的其他检查也照旧，不能跳过。参赛状态从 `rejected` 转出，转到哪个现有状态是暂定的（§6.2）。
- 告诉用户的只有结论和管理员写的说明，说明里不能包含题目和参考答案（后台提交前提醒）。
- 申诉不收费；改判过关的，这次的盲测费不退（照常收）。
- 表 `bounty_appeal`，每次决定写 `admin_audit`。

## 7. 文案（中英文）

### 7.1 公告模板

**中文**

```text
悬赏：{范围}的 Ree

我们在找一个讲「{学科} · {范围}」的 Ree。它应该能凭自己的知识、带出处地回答这方面的问题，尤其是这些知识点：
{知识点 1}
{知识点 2}
…

奖励：每个过关的 Ree 得 {奖励} credits（可提现），共 {名额} 个名额，先过关先得。
盲测：共 {题数} 道题，题目不公开。每跑一次 {盲测费} credits，每人最多 {次数} 次，两次之间至少隔 {冷却}。每一题都答对才算过关。
截止：{截止时间}

怎么参加：
1. 建一个讲这个方面的 Ree：在 re0 上手动新建，或者用 Claude、Codex 通过 MCP 建。
2. 在这个页面报名，选你的 Ree。
3. 付费跑盲测，几分钟后出结果。
4. 过关后由我们审核，通过就发奖励。
```

**English**

```text
Bounty: a Ree on {scope}

We are looking for a Ree on "{subject} · {scope}". It should answer questions in this area from its own knowledge, citing its sources, especially on:
{knowledge point 1}
{knowledge point 2}
…

Reward: {reward} credits (withdrawable) for each Ree that passes, {slots} slots, first come first served.
Blind test: {count} questions, kept secret. Each run costs {fee} credits; up to {runs} runs per person, at least {cooldown} apart. A run passes only if every question is answered correctly.
Deadline: {deadline}

How to take part:
1. Build a Ree on this subject: by hand on re0, or with Claude or Codex through MCP.
2. Enter it on this page.
3. Pay for a blind run; the result is ready in a few minutes.
4. If it passes, we review it, and pay the reward once approved.
```

### 7.2 规则

**中文**

```text
规则
1. 盲测题目不公开，也不会在结果里出现。不过关时只告诉你总分和通过了几题。
2. 每一题都答对才算过关。Ree 只能凭它自己的知识回答，回答必须引用它的知识；没有引用、或者引用对不上的，那一题不算对。
3. 盲测用的是开始那一刻的知识。盲测进行中改动的知识不参与这一次。
4. 盲测费在开始时扣除，不过关不退。因为 re0 自己的故障没能跑完的，全额退回，也不计次数。
5. 过关后我们会人工审核：Ree 必须公开并发布、有介绍和示例问题，知识要真正覆盖公告里的范围，不能只是一份题目答案。我们会比对知识的重复情况，复制别人的 Ree、同一个人用多个账号参加的，不发奖励。
6. 每个人在一个悬赏里最多拿一次奖励。奖励到账后可以提现，提现时需要完成身份验证（KYC）；同一个人用多个账号领到的，只保留最早的一笔。
7. 拿到奖励后，Ree 要至少保持公开 {天数} 天。如果 Ree 因为知识是抄来的或编造的被我们下架，奖励里还没提现的部分会被扣回，你以后也不能再参加悬赏；因为其他原因下架的不扣回。
8. 对结果或审核有异议，可以在 14 天内申诉一次。审核会在过关后 7 天内完成。
9. 每次盲测开始时会先占一个名额，没过关就放回。名额都被占着时，要等别人跑完才能开始。
10. 名额用完或到了截止时间，悬赏结束。截止前已经开始的盲测会跑完。
```

**English**

```text
Rules
1. The blind questions are secret and never appear in your results. A failed run tells you only its score and how many questions passed.
2. A run passes only if every question is answered correctly. Your Ree answers from its own knowledge and must cite it; an answer with no citation, or one its citations do not support, does not count.
3. A run uses your Ree's knowledge as it was when the run started. Knowledge you change during a run is not used for it.
4. The fee is charged when a run starts and is not refunded if the run fails. A run that re0 itself could not finish is refunded in full and does not count towards your runs.
5. A passing Ree is reviewed by us: it must be public and published, with an intro and sample questions, and its knowledge must really cover the subject announced, not just answers to questions. We compare knowledge across entries; copied Rees, or one person entering from several accounts, are not rewarded.
6. Each person can win a bounty once. The reward is withdrawable once paid; identity verification (KYC) is required when you withdraw. If one person wins from several accounts, only the earliest reward is kept.
7. After winning, your Ree must stay public for at least {days} days. If we take your Ree down because its knowledge was copied or made up, any part of the reward you have not yet withdrawn is taken back, and you can no longer enter bounties; a takedown for any other reason takes nothing back.
8. If you disagree with a result or a review, you can appeal it once within 14 days. We review passing runs within 7 days.
9. Each run takes a slot when it starts and gives it back if it fails. While every slot is taken, you have to wait for other runs to finish.
10. The bounty ends when its slots are filled or at the deadline. Runs started before the deadline still finish.
```

### 7.3 条款（加进现有服务条款的一节）

**中文**

```text
悬赏
re0 可以发布悬赏，为符合条件的 Ree 发放奖励。奖励以 earned credits 发放，提现适用本条款关于 earned credits、身份验证和提现最低额的规定。是否过关以 re0 的盲测结果和人工审核为准；re0 可以因为违反悬赏规则（包括复制他人内容、使用多个账号、提供不真实的身份信息）拒绝发放奖励，或者取消参加资格。获奖的 Ree 如果因为知识是抄来的或编造的被 re0 下架，re0 可以扣回奖励中尚未提现的部分（包括提现申请中尚未打款的部分），该账号以后不能再参加悬赏；因其他原因下架的不扣回。盲测费是使用盲测服务的费用，不过关不退。re0 可以暂停、修改或取消悬赏；取消时尚未开始的盲测不收费，已经过关、正在审核的参加者照常审核。
```

**English**

```text
Bounties
re0 may publish bounties and reward Rees that meet their terms. Rewards are paid as earned credits; withdrawing them is subject to these Terms' provisions on earned credits, identity verification and the payout minimum. Whether a Ree passes is decided by re0's blind test and human review. re0 may withhold a reward, or disqualify an entry, for breaking a bounty's rules, including copying others' content, using several accounts or giving false identity information. If re0 takes down a winning Ree because its knowledge was copied or made up, re0 may take back any part of the reward not yet withdrawn, including any part in a payout request that has not been paid, and the account can no longer enter bounties; a takedown for any other reason takes nothing back. The blind test fee pays for the test and is not refunded when a run fails. re0 may pause, change or cancel a bounty; on cancellation, runs not yet started are not charged, and entries that already passed and await review are reviewed as usual.
```

条款文本要请用户（或法律顾问）确认后再上线（§12 Q10）。

### 7.4 通知

| 通知（`NOTICE_KINDS`） | 中文 | English |
| --- | --- | --- |
| `bounty_run_passed` | 「{Ree}」通过了悬赏「{悬赏}」的盲测，我们会在 7 天内审核。 | "{ree}" passed the blind test for "{bounty}". We will review it within 7 days. |
| `bounty_run_failed` | 「{Ree}」没有通过悬赏「{悬赏}」的盲测：{分数} 分，通过 {n} / {N} 题。还能再跑 {剩余} 次，{冷却结束时间} 之后可以再跑。 | "{ree}" did not pass the blind test for "{bounty}": {score} points, {n} of {N} questions passed. You have {left} runs left; you can run again after {time}. |
| `bounty_run_error` | 盲测因为 re0 的故障没能跑完，{盲测费} credits 已退回，不计次数。 | The run could not finish because of a problem on re0. Your {fee} credits have been refunded and the run does not count. |
| `bounty_awarded` | 悬赏「{悬赏}」的奖励 {奖励} credits 已到账，可以提现。累计达到 {最低额} 就能申请提现（提现前要完成身份验证），也可以在余额页换成 Pack credits。 | The {reward} credits for "{bounty}" are in your balance and withdrawable. You can request a payout once you have {minimum} (identity verification is required first), or convert them to Pack credits on the balance page. |
| `bounty_rejected` | 「{Ree}」没有通过悬赏「{悬赏}」的审核：{理由}。你可以在 14 天内申诉一次。 | "{ree}" was not approved for "{bounty}": {reason}. You can appeal once within 14 days. |
| `bounty_appeal_decided` | 你对「{悬赏}」的申诉已处理：{结论}。{说明} | Your appeal on "{bounty}" has been decided: {outcome}. {note} |
| `bounty_cooldown_over` | 悬赏「{悬赏}」的冷却时间到了，「{Ree}」可以再跑一次盲测。还剩 {剩余} 次，每次 {盲测费} credits。开始时要有空余名额。 | The cooldown for "{bounty}" is over, so "{ree}" can take the blind test again. Runs left: {left}. Each run costs {fee} credits. A slot must be free when you start. |

前六种的文字，结果页（网站）和 MCP 返回也用同一套。`bounty_cooldown_over` 只是站内通知，点开是悬赏页；MCP 照旧从 `get_bounty_run` 和 `run_bounty_test` 的返回里看下次可跑时间。和其他通知一样，不发邮件。

**下面四处还没定，都是暂定，等用户确认。** 规则按已经定下的写，这里只建议怎么写文字，不加新规则。

1. **发奖后因违规被下架（U29）**：主人会收到通知，但还没有对应的文字。§4.4 已定不另加通知种类，所以写进现有的 `takedown` 通知：
   - 有扣回时：「你的 Ree「{Ree}」因违规被管理员下架：{理由}。悬赏「{悬赏}」的奖励中，还没提现的 {扣回} credits 已扣回。你的账号以后不能再参加悬赏。」/ `"{ree}" was taken down for a violation: {reason}. {amount} credits of your "{bounty}" reward that had not been withdrawn were taken back. Your account can no longer enter bounties.`
   - 扣回的奖励有一部分在还没打款的提现申请里时，再加一句：「这笔奖励有一部分在还没打款的提现申请里；那笔申请已被拒绝，冻结的 credits 先放回，再扣回奖励。」/ `Part of the reward was in a payout request that had not been paid. That request was rejected and its credits were released before the reward was taken back.`
   - 没有可扣回的奖励时，把扣回那句换成：「悬赏「{悬赏}」的奖励没有可扣回的部分。」/ `There was nothing left to take back from your "{bounty}" reward.`
2. **过关时 Ree 还没公开并发布（§4.5，D7）**：`bounty_run_passed` 换成：「「{Ree}」通过了悬赏「{悬赏}」的盲测。请在 {日期} 前公开并发布它，之后我们会在 7 天内审核；到期没有公开并发布，会自动驳回并放回名额。」/ `"{ree}" passed the blind test for "{bounty}". Make it public and publish it by {date}, and we will then review it within 7 days. Otherwise it is rejected automatically and its slot is released.`（{日期} 是 `slot_held_until`）
3. **没过关，次数也用完了**：`bounty_run_failed` 去掉剩余次数和可以再跑的时间，换成：「你在这个悬赏里的次数已经用完。」/ `You have no runs left for this bounty.`
4. **申诉结果**：`bounty_appeal_decided` 的 {结论} 按 §6.5 的结果写，管理员的说明仍放在 {说明} 里：
   - 维持原结果：「维持原结果」/ `The original decision stands`
   - 不过关的申诉，改判后所有题都通过：「改为过关」/ `Your run now passes`。之后等审核；Ree 还没公开并发布时，先按第 2 条处理。
   - 不过关的申诉，改判了题目，但还有题没通过：「部分题目已改判，但仍没有过关」/ `Some questions were changed, but your run still does not pass`
   - 驳回的申诉，改判成立：「撤销驳回」/ `The rejection was overturned`。之后照常发奖，Ree 仍要公开并发布，发奖前的其他检查也照旧（§6.5）。

### 7.5 冷却结束通知什么时候发

**保留这条通知是用户 2026-11-30 定的（§12.2 D5）。下面的发送条件和实现是本文提出的，都是暂定，等用户确认。**

原则：**用户真的能再跑一次时才发**。只有记为 `failed` 的盲测才会触发；`passed`、`error` 和 `cancelled` 都不会，冷却设为 0 时也不发。每次没过关最多发一条。

冷却结束后，按发送那一刻的情况决定。几种情况同时出现时，"不发，也不再检查"优先，然后是"先不发"：

| 情况 | 怎么做 |
| --- | --- |
| 悬赏是 `live`、没到截止时间、有空余名额，用户还有次数、没有进行中的盲测，参赛状态是 `entered`，Ree 符合 §4.1 | 发 |
| 悬赏 `paused`，或者没有空余名额（包括 `full`） | 先不发，每分钟再检查。从 cron 第一次发现冷却结束（`cooldown_over_at`）算起，24 小时内恢复就发，过了就不发 |
| 用户在这个悬赏里过关过（包括申诉改判），或者次数用完 | 不发，也不再检查 |
| 悬赏已经 `ended`、`cancelled` 或到了截止时间 | 不发，也不再检查 |
| 这次之后又开始过盲测（包括正在进行的） | 不发，也不再检查；新的那次没过关时再另算 |
| 参赛已撤回、被驳回或取消资格；Ree 已删除、被下架或不再符合 §4.1；账号已停用或不能再参加悬赏 | 不发，也不再检查 |

- **冷却和次数按当时的设置算**：管理员缩短冷却或增加次数后，还在等的通知按新设置算；已经决定不发的不再补发。24 小时从 `cooldown_over_at` 算，而不是从冷却理论上结束的时间算，所以把很长的冷却改短后，通知不会直接作废。
- **不看余额**：余额不够也发，通知写明盲测费，用户可以先充值。
- **不保留名额**：发出后名额仍可能被别人占走，所以通知写明"开始时要有空余名额"，能不能开始以点击时的检查为准。

**实现（暂定）**
- 盲测记为 `failed` 的同一个事务里，把 `bounty_run.cooldown_notice` 设为 `pending`（冷却为 0 时设为 `skipped`）。
- `/api/cron/bounties` 每分钟在作答和评分之外多做一步：找出冷却已经结束的 `pending`，第一次发现时写入 `cooldown_over_at`，然后分批处理。先把不会再发的和等满 24 小时的改成 `skipped`，再只取悬赏能开始盲测的来发，这样还在等的不会挡住后面的。这一步有自己的条数和时间上限，出错不影响作答和评分。
- 发送时和开始盲测按同样的顺序加锁：先锁 `bounty`，再锁这次盲测。重新检查上面的条件后，在同一个事务里写通知（`notify`，`ref_id` 是这次盲测的 id），并把 `pending` 改成 `sent`。cron 重复执行或并发时也只发一条。

## 8. 数据表、接口和页面（只是设计）

### 8.1 迁移

一个迁移 `bounties`，编号在实施时取下一个可用的，不写死（0103 已被另一个 PR 用掉，总文档和子文档的迁移也是到时再取）。逐条自动提交，不写 `BEGIN`、`ON COMMIT DROP`。

**`bounty`**

| 列 | 说明 |
| --- | --- |
| `id` uuid pk、`slug` text unique | |
| `status` | `draft` `live` `paused` `full` `ended` `cancelled`，check 约束 |
| `subject`、`scope` | 学科、范围 |
| `knowledge_points` jsonb | `[{zh, en}]`，3–10 条 |
| `title` jsonb、`announcement` jsonb | `{zh, en}` |
| `lang` | 题目的语言 `zh` / `en` |
| `reward_credits`、`max_winners`、`budget_credits`、`awarded_credits`、`slots_taken` | §5 |
| `run_fee_credits` | 默认 200；有人报名后只能加，加了只对之后的盲测生效 |
| `max_runs_per_user`（默认 3）、`run_cooldown_minutes`（默认 360）、`max_entries_per_user`（默认 1） | §4.6、§4.2；没有按 Ree 计的次数 |
| `locked_at` | 第一个人报名时写入；之后题目、参考答案、评分标准、改写不能改（§6.4） |
| `pass_rule` jsonb | `{accuracy: 7, citation: 6}` |
| `keep_public_days` | 默认 90 |
| `grade_model`、`answer_model` | 发布时写入 |
| `deadline_at`、`published_at`、`paused_at`、`ended_at`、`cancelled_at`、`cancel_reason` | |
| `created_by`、`published_by` | → `administrator.id` |
| `revision`、`created_at`、`updated_at` | 后台编辑用 revision 防并发覆盖，和 `earned_settings` 一样 |

**`bounty_question`**（不公开）：`id, bounty_id, ordinal (1–10), question (≤ 300), variants text[] (≤ 3), reference_answer (≤ 4000), rubric (≤ 2000), embedding jsonb, created_at, updated_at`；`unique (bounty_id, ordinal)`；发布时检查 5–10 题。

**`bounty_entry`**：`id, bounty_id, ree_id, user_id, status, runs_count, best_score, passing_run_id, reviewed_by, reviewed_at, review_note, awarded_at, award_grant_id, clawed_back_credits, slot_held_until, created_at, withdrawn_at`；`clawed_back_credits` 只在发奖后因违规被下架时写（§4.4）；`status` 是 `entered` `pending_review` `awarded` `rejected` `withdrawn` `disqualified`，申诉撤销驳回后怎么从 `rejected` 转出见 §6.2（转到哪个状态是暂定的）；`slot_held_until` 只用于"要求补充"（14 天）；`unique (bounty_id, ree_id)`；§4.2 的部分唯一索引。次数按用户计，从 `bounty_run` 数（`(bounty_id, user_id)` 下不是 `error` 的盲测）。

**`bounty_run`**：`id, bounty_id, entry_id, ree_id, user_id, status, slot_state ('held' | 'kept' | 'released'), cooldown_notice ('pending' | 'sent' | 'skipped'，可空), cooldown_over_at（可空）, fee_credits, hold_id, seed, snapshot jsonb, system_prompt, passed_count, total_count, score, via ('web' | 'mcp'), api_key_id, error_code, attempts, claimed_at, started_at, finished_at, created_at`；`status` 是 `queued` `running` `grading` `passed` `failed` `error` `cancelled`；索引 `(status, claimed_at) where status in ('queued', 'running', 'grading')`、`(entry_id, created_at desc)`、`(bounty_id, user_id, created_at desc)`；部分唯一索引 `(bounty_id, user_id) where status in ('queued', 'running', 'grading')`，保证一个人同一时间只有一次进行中的盲测。`cooldown_notice` 和 `cooldown_over_at` 只有 `failed` 的盲测才写（§7.5，暂定），另加部分索引 `(finished_at) where cooldown_notice = 'pending'`。

**`bounty_run_answer`**（不公开）：`run_id, question_id, position, variant, state (queued | answering | answered | no_answer | failed), text, citations jsonb, grades jsonb ([{accuracy, citation, pass, injection, rationale, model}]), passed, attempts`；主键 `(run_id, question_id)`。

**`bounty_appeal`**：`id, run_id, entry_id, user_id, note, status (open | upheld | overturned), decided_by, decision_note, created_at, decided_at`。

**`bounty_settings`**（一行）：`max_open_budget`、默认盲测费（200）、默认次数（3）、默认冷却（6 小时）、默认保持公开天数（90）、`revision`。

**现有表的改动**
- `credit_hold.kind` 加 `bounty_run`；`CREDIT_ENTRY_REASONS` 加 `bounty_run_hold`、`bounty_run_fee`、`bounty_run_release`、`bounty_reward`、`bounty_reward_clawback`（§4.4；改对应的 check 约束），`REASONS` 加 `bounty_run` 一项；
- `NOTICE_KINDS` 加 §7.4 的七种，同时改 `notice_kind_check` 约束，并给新通知分好筛选组（「悬赏」，总文档 §15 U13）；
- `CALL_PURPOSES` 加 `bounty_answer`、`bounty_grade`、`bounty_variant`；
- `payout-funding` 的 `FundingSources` 加 `bounty`（§5.2）；
- `retrieve` 恢复 `asOf` 参数（§3.3）。

### 8.2 接口

| 方法 | 路径 | 谁 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/bounties?status=` | 所有人 | 列表（进行中 / 已结束） |
| GET | `/api/bounties/[slug]` | 所有人 | 公告、规则、奖励、剩余名额、截止时间；登录用户多看到自己的参赛和盲测记录 |
| POST | `/api/bounties/[slug]/entries` `{reeId}` | 登录用户 | 报名 |
| DELETE | `/api/bounties/entries/[id]` | 参赛者 | 撤回（没有进行中的盲测） |
| POST | `/api/bounties/entries/[id]/runs` `{fee}` | 参赛者 | 开始盲测；`fee` 是页面显示的费用，和当前不一致就拒绝（`fee_changed`），和 `rate_changed` 一个思路 |
| GET | `/api/bounties/runs/[id]` | 参赛者 | 进度和结果（不含题目、回答） |
| POST | `/api/bounties/runs/[id]/appeal` `{note}` | 参赛者 | 申诉 |
| GET | `/api/cron/bounties` | Cron | 作答和评分（§3.1）；发冷却结束通知（§7.5，暂定） |
| … | `/api/admin/bounties…` | 管理员 | 建、改、试跑、发布、暂停、结束、取消、审核、申诉、设置；全部写 `admin_audit` |

服务端代码：`lib/services/bounties.ts`（流程、读写，题目只在这里读）、`lib/services/bounty-runner.ts`（作答和评分）、`lib/domain/bounty.ts`（状态、规则、分数这些纯函数）。

### 8.3 MCP 工具

都进总文档的工具注册表（总文档 §5）：

| 工具 | effect | 说明 |
| --- | --- | --- |
| `list_bounties {status?, query?}` | read | 进行中的悬赏：范围、知识点、公告、奖励、剩余名额、盲测费、截止时间、次数限制。外部 agent 读它来决定建什么 Ree。返回的公告标为第三方数据（`DATA_NOTE`） |
| `enter_bounty {bounty, ree}` | write | 报名；返回参赛 id 和剩余次数 |
| `run_bounty_test {entry, max_cost}` | spend | 开始一次盲测；`max_cost` 低于盲测费就拒绝；名额暂满时返回 `no_slot`（不扣费），冷却中返回 `cooldown` 和下次可跑时间；成功时返回 run id 和预计完成时间 |
| `get_bounty_run {run}` | read | 进度和结果：状态、总分、通过题数、剩余次数、下次可跑时间；不含题目和回答 |

外部 agent 可以"建 Ree → 跑盲测 → 补知识 → 再跑"，次数、冷却和费用对它一样适用。盲测费是花 credits 的操作，照常受 `max_cost` 约束，不需要主人另外确认（总文档 §4.5 只要求发布、公开、查询费、删除确认）。领奖前要求 Ree 公开并发布，这一步仍然要主人在网站上确认，所以 agent 不能替主人领奖。

### 8.4 页面

| 路由 | 内容 |
| --- | --- |
| `/bounties` | 悬赏列表：进行中 / 已结束，卡片上是学科、范围、奖励、剩余名额、截止时间 |
| `/bounties/[slug]` | 公告、知识点、规则、奖励和名额、盲测费；"报名"（选 Ree）；我的参赛和盲测记录（每次的时间、分数、通过题数、状态）、"跑盲测"、申诉；结束后列出获奖的 Ree |
| 「我的 Ree」的 Ree 卡片 | 参加了悬赏的标"悬赏中 · {悬赏}"，过关、等审核、已获奖分别标出 |
| `/admin/bounties` | 列表、预算、已承诺 / 已发出 |
| `/admin/bounties/new`、`/admin/bounties/[id]` | 编辑公告、知识点、题目（含改写和"生成改写"）、奖励、名额、费用、次数、截止；试跑；发布、暂停、结束、取消 |
| `/admin/bounties/[id]/review` | 审核队列（§4.5）、申诉 |

导航入口（设计稿第 17 版）：宽屏顶栏加「悬赏」；手机顶栏放不下，从 Explore 的第三个标签「悬赏」进；「我的悬赏」是「我的 Ree」的第三个标签，列出参加过的悬赏、每次盲测的时间、分数和通过题数，以及待审核和已到账的奖励。悬赏列表不吸顶；详情页右栏（奖励、费用、参加）在桌面上吸顶，手机上挪到正文后面，和 Ree 页的价格卡一样。

## 9. 和比赛（已搁置）的对比

| | 比赛（competitions.md） | 悬赏 |
| --- | --- | --- |
| 谁发起 | 任何满足条件的用户 | 只有管理员 |
| 目的 | 排名，看谁的 Ree 答得最好 | 达标就发奖励，用来补齐 re0 缺的知识领域 |
| 题目 | 开卷或闭卷，截止后公开；参考答案公布后可以公开 | **永远不公开**；每次换改写和顺序 |
| 作答 | 截止后一次性批量，每个 Ree 每题只答一次 | 用户随时付费跑，每次都是完整的一轮，有次数限制 |
| 结果 | 0–100 分排名，回答公开成 `post_answer` | 只有过关 / 不过关（加总分和通过题数），回答不公开 |
| 钱 | 参赛者或主办方付答题费，主办方付评审费；奖池放在二期 | 参赛者付盲测费给平台；平台出奖励，earned credits，可提现 |
| 人工 | 主办方改分 | 管理员审核过关者、处理申诉 |
| 复用 | — | 作答流水线（检索 + `streamGroundedAnswer`）、`asOf` 冻结知识、评分提示词和防注入、评两次取多数、cron 认领模式、hold / settle、审计 |

比赛里不再适用的部分：channel 绑定、题目 post、排行榜、主办方押金、回答审核后公开、人气榜。

## 10. 分期和工作量

**第一期（约 12.5 人日）**
- 迁移和表 1；
- `lib/domain/bounty.ts`（状态、规则、过关判断、名额）和单元测试 1；
- 盲测 runner：快照和 `asOf`、作答、评分（两次取多数）、cron、重试和退费 3；
- 账本：hold kind、reason、奖励 `addGrant`、`payout-funding` 的 `bounty` 来源 1；
- 公开页：列表、公告、报名、跑盲测、结果、申诉 1.5；
- 管理后台：编辑、题目和改写、试跑、发布 / 暂停 / 结束 / 取消、审核（含查重、可能是同一个人的账号）、申诉、预算，提现审核里的重复领奖核对 2.5；
- MCP 四个工具 0.5；
- 文案、通知、条款 0.5；
- 冷却结束通知：发送条件的判断和单元测试、cron、集成测试 0.5（§7.5，暂定）；
- 集成测试 1：名额并发（只剩一个名额时两个人同时开始，只有一个能开始；没过关、出错放回名额且只放一次；名额被进行中的盲测占满时不能开始）；不过关不退费、系统错误退费；冷却和每人 3 次；快照之后改知识不影响这一次；题目不出现在任何公开接口、页面和 MCP 返回里；一人一次；奖励可提现并出现在提现审核的来源里；发奖后因违规下架时只扣回还没提现的部分，其他理由下架不扣回（§4.4）。冷却结束通知的测试（§7.5，暂定，工作量算在上面那一项）：冷却没到不发，到了只发一条，cron 重复执行和并发也一样；§7.5 表里每种情况各测一次；暂停或没有名额时等待，24 小时内恢复就发、过了不发，而且不挡住其他通知；发送和开始盲测同时发生时不会死锁；改冷却和次数后按新设置算，把很长的冷却改短后仍会发；几种情况同时出现时按 §7.5 的先后处理；写通知失败时状态仍是 `pending`。

**之后看数据**
- chunk 级查重；
- 逐题对错的显示方式（§3.5）；
- 用户提议悬赏、或者由用户出资的悬赏（今天只做平台出资）；
- 获奖 Ree 在 Ree 页上的"悬赏获奖"标记。

## 11. 不做的事

- 不公开题目、参考答案、任何一次盲测的回答和评分理由，结束后也不公开。
- 不排名，不做排行榜。
- 不让普通用户发布悬赏，也不让用户出资（第一期）。
- 不自动发奖：每一笔奖励都要管理员批准。
- 已经提现的奖励不追回（因违规被下架时扣回还没提现的部分，见 §4.4；同一个人多领、还没提现的见 §4.2）。
- 不让盲测结果影响 Ree 的回答数、统计和排名。
- 不复活比赛、channel 绑定、题目 post。

## 12. 拍板记录（2026-11-29、2026-11-30）

用户 2026-11-29 拍板：Q1–Q12 都按本文推荐的做法；Q4、Q9、Q11 和同一天拍板的设计稿出入（§12.1）重叠，以 §12.1 为准。只有 Q10 仍然开着，作为上线前的关卡。

| # | 问题 | 结果 |
| --- | --- | --- |
| Q1 | 不过关时显示到什么程度 | 只显示总分和通过题数，不显示是哪几题（§3.5） |
| Q2 | 每题通过的门槛 | `accuracy ≥ 7` 且 `citation ≥ 6`，评两次，不一致时评第三次取多数；管理员可按悬赏调整（§3.2） |
| Q3 | 系统错误时退不退盲测费 | 退，且不计次数（§3.1） |
| Q4 | 发奖前要不要求 KYC | 按 §12.1 Q16：不要求，提现时再 KYC |
| Q5 | 能不能用赠送和兑换码来的 credits 付盲测费 | 能（§5.1） |
| Q6 | 一个 Ree 能不能拿多个悬赏 | 同时只能参加一个；拿过奖励的不能再参加别的（§4.1） |
| Q7 | 领奖后提前转私有或删除 | 不追回，这个人以后不能再参加悬赏（§4.4）。被管理员下架的另算：违规扣回还没提现的部分，其他理由不扣回（2026-11-30 定，§4.4） |
| Q8 | 奖励什么时候可以提现 | 发奖时就可以（§5.2） |
| Q9 | 名额满之后才过关的人 | 按 §12.1 Q14：名额在开始盲测时占，不会出现这种情况 |
| Q10 | 条款文本（**仍开着，上线前的关卡**） | §7.3 的文本由用户或法律顾问确认后才能上线 |
| Q11 | 默认数值 | 按 §12.1 Q19：盲测费 200 credits、每人每个悬赏最多 3 次、冷却 6 小时；另外保持公开 90 天、申诉 14 天内 1 次 |
| Q12 | 题目改写 | 每题 1–3 个，可以让模型生成再由管理员改；每次随机选一个并打乱顺序（§3.4） |

### 12.1 2026-11-29 拍板的事项（和设计稿第 17 版的 12 处出入）

设计稿第 17 版和本文在下面 12 处做法不同，用户 2026-11-29 逐条拍板。本文已按结果改过，设计稿第 18 版也按同样的结果改了。

| # | 事项 | 结果 | 依据 | 改在哪 |
| --- | --- | --- | --- | --- |
| Q13 | 什么时候拍知识快照 | 每次盲测开始时拍；没有"更新快照"这一步 | 本文 | §3.3 |
| Q14 | 名额什么时候占 | 开始盲测时占，没过关、出错、取消时放回；名额都被占着时不能开始新的盲测。去掉 `passed_no_slot` 和它的退费 | 设计稿 | §3.1、§5.4、§6.3 |
| Q15 | 限额方式 | 只按名额；预算 = 奖励 × 名额 | 本文 | §5.3 |
| Q16 | 发奖前要不要 KYC（原 Q4） | 不要求；批准就进可提现余额，提现时再 KYC。去掉 `awaiting_kyc`；同一个人多账号在提现审核时核对 | 设计稿 | §4.2、§5.2、§6.2 |
| Q17 | Ree 要不要公开 | 报名和盲测时可以私有；领奖前必须公开并发布，之后保持公开 90 天 | 本文 | §4.4 |
| Q18 | 悬赏页上列谁 | 列获奖的 Ree | 本文 | §1.3、§8.4 |
| Q19 | 默认数值（原 Q11） | 盲测费 200 credits，每人每个悬赏最多 3 次，两次之间隔 6 小时；取代原来的"每个 Ree 几次"和"每人几次" | 折中 | §1.1、§4.6、§5.1、§8.1 |
| Q20 | 驳回之后 | 写理由；这个 Ree 不能再参加这个悬赏；可以申诉 | 本文 | §4.5 |
| Q21 | 申诉 | 有，14 天内一次 | 本文 | §6.5 |
| Q22 | 审核时限 | 7 天 | 本文 | §4.5 |
| Q23 | 题目改写（原 Q12） | 每题 1–3 个改写，每次随机选一个，题目顺序打乱 | 本文 | §3.4 |
| Q24 | 发布后能改什么 | 有人报名后锁定题目和评分标准；奖励和盲测费不能改低；截止只能延后；暂停时不能报名和开始盲测，已报名的保留；提前结束要确认，进行中的盲测跑完 | 设计稿 | §6.1、§6.4 |

这些结果带出来的几处细节没有单独拍板，本文按下面的做法写，实现时如有更好的做法再改：

- 一个人同一时间只能有一次进行中的盲测（防止一个人占住几个名额），冷却从上一次结束算（§4.6）。
- 同一个人在一个悬赏里多领的奖励，提现审核时不能提现，由管理员扣回（§4.2）；§11 的"不追回"因此只指已经提现的。发奖后因违规被下架也一样，扣回还没提现的部分（2026-11-30 定，§4.4）。
- 默认盲测费 200 credits 在题数多于 6 道时可能低于模型成本，差额由平台出，后台建悬赏时提示（§5.1）。
- 名额暂满时不排队，名额放出本身也不通知，页面只提示稍后再来（§5.4）。冷却结束通知可能因此晚一点发（§7.5）。

**申诉改判时没有空余名额**（2026-11-29 定，按本文）：设计稿第 19 版的说明原来写的是"记为 `passed_no_slot` 并退这次的盲测费"，沿用的是改之前的本文。用户拍板按本文现在的做法：管理员先把名额加一，再改判（§6.5）；撤销驳回时也一样，改判后照常发奖，Ree 公开并发布的要求和发奖前的其他检查不变；`passed_no_slot` 已经随 Q14 去掉。设计稿第 25 版按这条改。

### 12.2 2026-11-30 拍板的事项

编号和总文档 §15 一致。D1、D4 和悬赏无关，只记在总文档里。

| # | 事项 | 结果 | 改在哪 |
| --- | --- | --- | --- |
| U29 | 管理员下架拿过奖励的 Ree | 违规（抄来的或编造的知识）扣回还没提现的奖励，其他理由不扣回 | §4.4、§6.4 |
| D2 | 规则和条款要不要写违规下架的扣回 | 要写，设计稿也补上。条款文本仍要等 Q10 确认 | §7.2、§7.3 |
| D3 | 违规下架的细节 | 按 §4.4：这个账号以后不能再参加悬赏；奖励被提现申请冻结、还没打款时，先拒绝申请、放回冻结，再扣回；其他理由的例子是知识已经过时、按法律要求下架 | §4.4 |
| D5 | 冷却结束通知 | 保留，作为第七种通知。**发送条件和实现仍是暂定，等用户确认** | §7.4、§7.5、§8.1、§8.2、§10 |
