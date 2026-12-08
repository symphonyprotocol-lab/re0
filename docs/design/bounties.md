# 悬赏（bounty）：实施规格

- 状态：**实施规格**，2026-12-07。§0.1 的 18 条，用户 2026-12-07 已全部拍板；从第 1 期起按本文写代码（§12）。
- 界面以 [agent-first-ui/re0-redesign.html](agent-first-ui/re0-redesign.html) **第 47 版**为准（第 48 版去掉了转让和「待你确认」，悬赏的部分没有变）：「悬赏」页（20 个状态）、「管理后台 · 悬赏」（7 个状态）、「我的 Ree」的「我的悬赏」和 `keeppub`、Ree 设置的 `won` 和 `won-private`、知识库、试问、统计里的悬赏提示、通知的「悬赏」筛选、账户余额的「悬赏奖励」、价格页、首页「两种赚钱方式」、法律页的「悬赏条款（占位）」、后台的 Rees 下架框。页面要和设计稿一模一样：宽 1440 和 390，中英文都要对。
- 本文取代 2026-11-30 的上一版（第 19–25 版设计稿时写的）。那一版拍板的规则都保留，见 §0.2 和附录 B。这一版加上了第 47 版新画的部分，按 `rebuild`（`71c0cf17`）上现在的代码写清数据表、接口和分期。
- 设计稿和 [agent-first.md](agent-first.md) 还引用上一版的节号，对应关系是：§3（盲测）→ 本文 §3；§4.4（保持公开、违规下架）→ §5.4 和 §11；§4.5（审核）→ §2.2 和 §9；§5（钱）→ §5；§6.5（申诉）→ §4；§7.4（通知）→ §10.1；§7.5（冷却结束通知）→ §10.2；§12 的 Q1–Q24 → 附录 B；Q10（条款）→ O1。
- 用户 2026-12-07 的决定：**不做 Ree 转让**；**MCP 的操作不需要主人确认**（没有「待你确认」）；**悬赏由 re0 出资**。
- 读过的代码：`lib/services/credits.ts`、`earned.ts`、`payouts.ts`、`payout-funding.ts`、`notices.ts`、`admin-rees.ts`、`rees.ts`、`mcp-rees.ts`、`grounded-answer.ts`、`retrieval.ts`、`ree-try.ts`；`lib/domain/credits.ts`、`notice-groups.ts`、`model-calls.ts`、`payouts.ts`；`db/schema.ts`；`lib/http/mcp.ts`；`app/(product)/(site)/bounties/page.tsx`（现在是「即将上线」页）；`components/admin/console-shell.tsx`（「悬赏」是不能点的项）；`docs/development.md`、`README.md`（迁移）；已撤下的比赛（`c8c51a6e` 之前的 `d2663091`，可以从里面找回作答、评分和 `asOf` 的写法）。
- 仓库是公开的。防作弊的细节（查重的做法和门槛、多账号核对办法），本文只写到"有这一步、结果给谁看"为止，具体的不进仓库。

---

## 0. 拍板结果和已定规则

### 0.1 2026-12-07 拍板的事项（O1–O18）

下面是第 47 版设计稿没画、标了「暂定」或「占位」、或者和现在的代码冲突的 18 处。用户 2026-12-07 拍板，全部按「结果」一列做。

| # | 事项 | 设计稿 / 上一版怎么写 | 结果 |
| --- | --- | --- | --- |
| O1 | **悬赏条款的正文**（上一版 Q10） | 法律页「悬赏条款」和详情页的条款都标「占位 · 待用户或律师确认」 | 代码照设计稿的文字上线，但加一道关：后台「悬赏设置」里有「条款已确认」（`bounty_settings.terms_confirmed_at`），没确认时**正式环境不能发布悬赏**（发布按钮不可用，写明原因），条款页显示「待确认」标记。确认后去掉标记。这样代码可以先合进 `rebuild`、发到 `main`，等条款确认后再开放。**2026-12-08 更新**：条款正文已经定稿（12 条，见 `i18n/pages/bounties.ts` 的 `legal.items`），标记从「占位 · 待用户或律师确认」改成「待确认」；只剩用户自己在后台点「条款已确认」 |
| O2 | **审核分一步还是两步** | 第 47 版后台画了两步：「盲测审核」点「确认过关」后进「奖励发放」，再点「批准发放」（还能「暂缓」）。上一版是"批准即发奖"，只有一步 | 照设计稿做两步。参赛加一个状态 `approved`（审核通过、等发放），「奖励发放」页上批准才写账本。用户那边，`approved` 显示成第 3 步「管理员审核 · 已通过」、第 4 步「进可提现余额 · 处理中」，不加新的通知种类。后台只有一个人也一样两步，第二步顺手核对预算和这个账号的悬赏资格 |
| O3 | **「不该答」的题**（第 47 版新加） | 出题卡上每道题标「应该能答」或「不该答」；知识点下写"有的题故意超出范围，Ree 要会拒答" | 每个悬赏 0–2 道「不该答」的题，算在 5–10 道里。Ree 拒答（`NO_ANSWER_SENTINEL`，或检索没有证据）就算这题通过；如果它作答了，评分模型判断有没有给出超出范围的论断，给了就不通过。拒答题没有参考答案，评分标准固定一条"拒答，不给出超出范围的论断" |
| O4 | **评分标准的形式** | 第 47 版：评分标准是几条，"每条都满足才算这题通过"；另有准确度 ≥ 7、出处 ≥ 6 的门槛（上一版 Q2） | 两个都用：评分模型逐条判断评分标准，再打准确度和出处两个分。**每条标准都满足，并且两个分都达到门槛**，这题才算通过。门槛可以按悬赏调整（Q2 已定），公开规则里不写数字 |
| O5 | **「关注中」**（第 47 版「我的悬赏」新画的） | 「我的悬赏」里有一张"关注中 · 还没选 Ree"的卡；但详情页没画「关注」按钮 | 第一期不做关注。「我的悬赏」只列参加过的悬赏。要做的话，详情页右栏得先补画一个按钮，之后另开一期 |
| O6 | **盲测费从哪个余额扣** | 第 47 版参加框写"先用赠送的（注册礼、兑换码），不够再用充值的" | 照账本现在的顺序扣（`lib/domain/credits.ts` 的 `spendOrder`：Plan → 赠送 → Pack），不为悬赏另排顺序。确认框按这次实际要扣的写，例如"从赠送余额扣 200（剩 1,800）"。设计稿的例子里没有 Plan，所以写出来和设计稿一样 |
| O7 | **谁能参加** | 上一版：自己的 Ree，管理员和官方账号的 Ree 不能参加 | 任何登录、没被停用、没被禁止参加悬赏（§11.1）的用户都能参加；不要求 KYC、认证或账号年龄。re0 自己的账号不能参加，满足任一条就算：`role = 'official'`；在后台「悬赏设置」的「不能参加悬赏的网站账号」里（`bounty_settings.excluded_user_ids`，填邮箱或账号 ID，保存时换成 ID，找不到的拒绝保存，记审计）；邮箱和一个没停用的管理员相同（只是补充检查，不靠它）。参加、开始盲测、发奖时都查一次：参加后才变成官方账号或被列进去的，开始盲测时拒绝（`staff`），发奖时也拒绝（`staff`） |
| O8 | **谁能发布悬赏** | 只有管理员（已定） | 只有管理员，第一期不让用户提议或出资（已定，列在这里方便确认） |
| O9 | **默认数值和全站预算上限** | 设计稿的例子：奖励 8,000–30,000，名额 3–10，盲测费 100–300 | 后台新建悬赏时的默认值：奖励 20,000、名额 5、盲测费 200、每人 3 次、间隔 6 小时、领奖后公开 90 天（盲测费、次数、间隔、公开天数这四项已定，奖励和名额是新建时的默认值，管理员每次都可以改）。全站上限 `max_open_budget`（所有没结束的悬赏还没发出的预算加起来）默认 **1,000,000 credits（100 美元）**，在后台可以改 |
| O10 | **一个人被驳回后能不能换一个 Ree 再参加** | 上一版："这个 Ree 不能再参加这个悬赏"；没说能不能换 Ree | 能：每人同时只能有 1 个有效参赛（`entered`、`pending_review`、`approved`、`awarded`），被驳回或撤回后可以换一个 Ree 再参加。次数按人算（3 次不变），所以换 Ree 不会多出次数 |
| O11 | **拿过奖励、还在 90 天保持公开期内的 Ree，MCP 能不能把它转私有、暂停发布或删除** | 网站上先弹警告，确认后才执行；MCP 现在不需要主人确认 | MCP 拒绝这三种操作，返回 `bounty_keep_public` 和到期日，请主人去网站上操作。账号因此被禁止参加悬赏是大事，不该由 agent 一次调用决定。其他 MCP 操作照旧，不需要确认 |
| O12 | **学科列表** | 设计稿画了 6 个：古生物、历史、天文、植物、语言、法律，各有图标和颜色 | 代码里固定一张表（这 6 个加「其他」），每项有中英文名、图标和颜色。要加学科就改代码，第一期不在后台管理 |
| O13 | **首页推荐哪个悬赏** | 第 46 版："推荐哪个待定，可以是管理员置顶的" | 后台列表上可以把一个悬赏设为「首页推荐」（`bounty.featured_at`，同时只有一个）。没有推荐的，就用还有名额、截止最早的那个；没有进行中的悬赏时，卡片只写「看全部悬赏」 |
| O14 | **截止时间按哪个时区** | 设计稿只写日期（"12 月 31 日截止"） | 后台选日期，存成那天 23:59:59 新加坡时间（UTC+8）。页面按读者的语言显示日期，不显示时分 |
| O15 | **冷却结束通知的发送条件**（上一版 §7.5） | 保留这条通知已定（D5）；上一版没定什么时候发 | 照 §10.2：只有没过关的盲测会触发，每次最多一条，用户真的能再跑时才发；悬赏暂停或没有空余名额时先等，最多 24 小时；不看余额，也不保留名额 |
| O16 | **上一版 §7.4 没定的四处文字** | 发奖后违规下架、过关时 Ree 还没公开、次数用完、申诉的几种结果 | 照 §10.1 的文字 |
| O17 | **申诉撤销驳回之后参赛转到哪个状态**（上一版 §6.2） | 第 47 版「申诉成立」直接写"改为通过审核，进奖励发放" | 转成 `approved`（O2 的状态），直接进「奖励发放」，不用再审核一次。没过关的盲测改判过关的，转成 `pending_review`，照常审核 |
| O18 | **奖励换成 Pack credits 之后再违规下架** | 已定：违规只扣回"还没提现的部分"；已经提现或在 re0 里花掉的不追 | 换成 Pack 算"在 re0 里花掉"，不追，和已定的规则一致。后台下架框写明"这笔奖励里有 n 已换成 Pack，不追" |

### 0.2 已定的规则（不再讨论）

- 只有管理员发布悬赏，re0 出资。奖励发成 earned credits，**到账就能提现**（不等 30 天），提现照现有规则：先做 KYC、填 PayPal、达到提现最低额（Q8、Q16、U17）。批准前不要求 KYC。
- 每个悬赏 5–10 道题，题目永远不公开；每题 1–3 个改写，每次盲测随机选一个说法，题目顺序也打乱（Q12、Q23）。
- 每次盲测**开始时**拍知识快照，这一次只用快照里的知识（Q13）。
- **每一题都通过才算过关**。每题评两次，两次不一致时评第三次，取多数（Q2）。没过关只告诉得分和通过了几题，不说是哪几题（Q1）。
- 盲测费在开始时扣，没过关、被驳回都不退；因为 re0 自己的故障没跑完的全额退回，也不算次数（Q3）。赠送的 credits（注册礼、兑换码）可以付盲测费（Q5）。
- 每人每个悬赏最多 3 次，两次之间至少隔 6 小时，同一时间只能有一次进行中的盲测；这些数值管理员可以按悬赏改（Q19）。
- 名额在开始盲测时占，没过关、出错、取消时放回；名额都被占着时不能开始新的盲测（Q14）。只按名额限额，奖励池 = 奖励 × 名额（Q15）。
- 一个 Ree 同一时间只能参加一个悬赏；拿过奖励的 Ree 不能再参加别的悬赏（Q6）。
- 报名和跑盲测时 Ree 可以是私有的；领奖前必须公开并发布，领奖后至少保持公开 90 天（Q17）。90 天内主人自己转私有、暂停发布或删除：奖励不追回，但这个账号以后不能再参加悬赏（Q7）。
- 发奖后被管理员下架（U29、D2、D3）：理由是违规（知识是抄来的或编造的）时，扣回这笔奖励里还没提现的部分（包括还没打款的提现申请里的部分），这个账号以后也不能再参加悬赏；其他理由（例如知识已经过时、按法律要求下架）不扣回。扣回的部分回到这个悬赏的预算（`awarded_credits` 按参赛重算）。
- **2026-12-08 拍板**：因违规（`violation`）或一人多账号（`multi_account`）被禁止参加悬赏的账号，在封禁解除前**不能申请提现，也不能批准新的提现**，不只是悬赏奖励：新的提现申请一律拒绝（`bounty_banned`），批准也拒绝（`bounty_banned`）。写封禁的那一刻还在等审核（`pending`）的提现申请被拒绝，冻结的 credits 退回余额；已经批准（`approved`）的提现留着，PayPal 转账可能已经发出，由管理员照常手动登记打款或失败。例外是用到被扣回的那笔奖励的已批准提现：写封禁时按失败处理，奖励整笔回到 grant 再扣回，登记打款也会拒绝（§5.4 C）。除了扣回违规的那笔奖励，不没收别的 credits。`keep_public` 封禁不影响提现。管理员解除封禁后照常提现。只影响这一个账号，其他用户的收入（包括用悬赏奖励付的查询费）照常提现。
- 管理员 7 天内审核；驳回要写理由，驳回后这个 Ree 不能再参加这个悬赏，盲测费不退，次数照算；14 天内可以申诉一次，每人每个悬赏最多申诉 3 次（Q20–Q22）。
- 申诉改判过关时如果名额已经满了，管理员先给悬赏加一个名额，再改判；加的这个名额只给这次改判用（§12.1 的补充决定）。
- 有人报名后：题目、参考答案、评分标准、改写都锁定；奖励和盲测费只能加不能减；名额只能加，或者减到不少于已占用的数；截止时间只能延后；次数限制只能放宽（Q24）。
- 七种悬赏通知，冷却结束那条保留（D5）。悬赏通知在通知页有自己的筛选（U13）。
- 2026-12-07：不做转让；MCP 不需要主人确认；re0 出资。

---

## 1. 用户故事

**参赛者**
1. 作为访客，我能看悬赏列表和每个悬赏的公告、知识点、规则、奖励、剩余名额和截止时间，但不能参加。
2. 作为用户，我能按学科筛选悬赏，按截止时间、奖励或盲测费排序。
3. 我读完公告，在网站上建一个 Ree，或者把公告贴给 Claude / Codex，让它通过 MCP 建；然后选这个 Ree 参加。参加不收费。
4. 我点「开始盲测」，确认框写明这次要扣多少、从哪个余额扣、还剩几次、不过关不退；确认后它开始跑，我可以离开页面，跑完会收到通知。
5. 没过关时，我看到得分和通过了几题，知道下次什么时候能再试，可以去补知识，或者对结果申诉。
6. 过关时，如果 Ree 还是私有的，页面让我先公开并发布它；公开后进入审核，审核通过后奖励进我的可提现余额。
7. 我在「我的 Ree · 我的悬赏」里看到参加过的所有悬赏、每次盲测的时间、得分、通过题数、花了多少，以及待审核和已到账的奖励。
8. 我的 Ree 拿过奖励后，在 90 天内想转私有、暂停发布或删除时，先看到警告：奖励不追回，但以后不能再参加悬赏。
9. 我让 agent 通过 MCP 读悬赏、报名、跑盲测、查结果，花费受 `max_cost` 约束。

**管理员**
10. 我建一个悬赏草稿：学科、标题、范围、知识点、公告（Markdown，中英文）、5–10 道题（每题有类型、1–3 个改写、参考答案、几条评分标准），以及奖励、盲测费、名额、截止、次数、间隔、保持公开天数和通过门槛。
11. 我可以让模型起草改写，起草的先标「草稿」，我改完才算数。
12. 我可以拿一个现有的 Ree 试跑草稿（平台付费），看每题的回答和评分，用来校准题目。
13. 我发布、暂停、继续、提前结束或取消悬赏；发布时系统检查题目是否完整、预算是否够、条款是否已确认（O1）。
14. 我在「盲测审核」里看过关的那次盲测：快照、逐题回答和出处、评分、查重提醒；然后确认过关、驳回（要写理由），或者要求补充。
15. 我在「申诉」里处理申诉：维持原结果、把某道题改判为通过，或者撤销驳回；名额已满时先加一个名额再改判。
16. 我在「奖励发放」里批准发放或暂缓（要写原因），看这个用户的 KYC 状态和这个悬赏的预算用了多少。
17. 我下架一个拿过奖励的 Ree 时，先选理由：违规时系统算出要扣回多少、要拒绝哪笔提现申请，我勾选确认后执行。
18. 我在提现审核里能看出一笔提现有多少来自悬赏奖励、来自哪个悬赏。

**其他人**
19. 悬赏结束后，任何人都能在悬赏页看到拿到奖励的 Ree，点进去提问；题目、回答和分数不公开。

---

## 2. 状态

### 2.1 悬赏 `bounty.status`

```
draft ──发布──▶ live ◀──继续── paused
  │              │  └──暂停──▶ paused
  │              ├──名额全被占着──▶ full ──有名额放回、没到截止──▶ live
  │              └──截止 / 提前结束 / 名额全部发完──▶ ended
  └──删除（只有草稿）        live / paused / full ──取消──▶ cancelled
```

| 状态 | 列表里 | 能参加 | 能开始盲测 | 说明 |
| --- | --- | --- | --- | --- |
| `draft` | 不显示 | 否 | 只有管理员试跑 | 可以随意改、删除 |
| `live` | 「进行中」 | 是 | 是 | |
| `paused` | 「已暂停」 | 否 | 否 | 已参加的保留；进行中的盲测跑完 |
| `full` | 「名额已满」 | 是 | 否 | 进行中、待审核、已获奖加起来等于名额；有名额放回且没到截止就回到 `live` |
| `ended` | 「已结束」 | 否 | 否 | 截止前开始的盲测跑完，过关的照常审核和发奖；列出拿到奖励的 Ree |
| `cancelled` | 「已取消」，写原因 | 否 | 否 | 还在排队的盲测退费；待审核的照常审核，管理员也可以逐个驳回（写理由） |

- `live` 和 `full` 之间、到了截止变 `ended`，都由服务端在改名额的同一个事务里算，或者由 cron 扫到截止时改，不靠页面。
- 名额全部发完（`awarded` 的数等于名额）时直接 `ended`。

### 2.2 参赛 `bounty_entry.status`

```
entered ──盲测过关──▶ pending_review ──确认过关──▶ approved ──批准发放──▶ awarded
   │                      │  └──驳回 / 补充超时 / Ree 删除──▶ rejected ──申诉撤销驳回──▶ approved
   ├──用户撤回──▶ withdrawn                └──取消资格──▶ disqualified
   ├──取消资格（Ree 被下架、账号被禁止参加）──▶ disqualified
   └──悬赏结束或取消（没有进行中的盲测）──▶ closed ──申诉改判过关──▶ pending_review
```

- `closed`：悬赏变 `ended` 或 `cancelled` 时，还是 `entered`、又没有进行中盲测的参赛，在改悬赏状态的同一个事务里变 `closed`（截止的 cron、后台结束或取消、最后一个名额发奖，都一样）。有盲测还在跑的先保持 `entered`：过关照常进审核（§11.3），没过关、出错或被取消时在结束这次盲测的事务里变 `closed`。cron 每分钟也扫一遍，补上漏掉的（例如上线迁移时旧版本留下的），一个悬赏一个事务，先锁悬赏。`pending_review`、`approved`、`awarded` 不受影响，照常审核和发奖。`closed` 不算有效参赛，也不占着 Ree，所以这个 Ree 可以马上参加别的悬赏；它仍然算参加过这个悬赏（`unique (bounty_id, ree_id)`）。悬赏结束前没过关的盲测仍然可以申诉，改判过关时参赛回到 `pending_review`，和 `entered` 一样；如果这个人在这个悬赏里有了别的有效参赛，或者这个 Ree 已经参加了别的悬赏，按 §4 拒绝。

- `pending_review` 有两种情况，看 Ree 当时是否公开并发布：
  - 还没公开：页面显示「公开这个 Ree 才能领奖」，名额最多留 14 天（`slot_held_until`），到期自动驳回并放回名额。
  - 已经公开：进审核队列，7 天审核时限从公开那一刻算（`review_due_at`）。超时在后台标红，不自动批准。
- 「要求补充」（介绍或示例问题不够）：状态不变，写 `review_note`，名额同样最多留 14 天，从第一次要求补充算起；再要求一次只换说明，不重新计时。
- `approved`：管理员确认过关，名额继续占着，等「奖励发放」（O2）。在发放页「暂缓」只写原因（`payout_hold_note`），状态不变。
- `awarded`：奖励写进账本，名额永久占用，开始算 90 天保持公开期（`keep_public_until`）。
- 每人同时只能有 1 个有效参赛（`entered`、`pending_review`、`approved`、`awarded`，O10）。
- 参加时必须勾选参加框里的确认（`acceptTerms: true`，否则 `422 terms_required`）。参赛记下 `terms_accepted_at` 和当时的条款版本 `terms_version_at`（那一刻的 `bounty_settings.terms_confirmed_at`；条款没确认时为空，只会出现在非正式环境）。
- re0 自己的账号（O7）不能参加，参加后才变成的，开始盲测和发奖时拒绝。
- 撤回（`withdrawn`）以后，这个 Ree 也不能再参加这个悬赏：`unique (bounty_id, ree_id)` 不分状态。撤回的确认框要写明这一点。
- 参赛和发奖都要锁 `ree` 行，顺序是 `bounty` → `ree` → 参赛。这样它们不会和转私有、暂停发布、删除、下架同时发生。不经过悬赏的改动（用户自己把 Ree 转私有、暂停发布、删除）是 `ree` → 参赛；下架拿过奖励的 Ree 之后还要拿这个人的提现锁，再锁提现申请和 credits；写一条会停止提现的封禁（`violation`、`multi_account`）都是这样：提现锁 → 这个账号所有还没打款的提现申请行 → 一次锁上要放回的冻结用到的 credits（和要扣回的奖励 grant）→ 写封禁；申请提现先拿提现锁，再锁账号、读封禁，再锁 credits；批准、登记打款、登记失败先锁提现申请行，再锁冻结和 credits。扣回之后按参赛重算 `bounty.awarded_credits`：下架和重复领奖时悬赏已经锁着；退款或拒付、换一个新的结账而放回旧结账冻结的 credits、清理没付款的结账时，在锁任何 credits（和欠款）之前先锁被扣回奖励所在的悬赏（按 id 顺序），再锁 credits；提现和其他冻结被放回时已经先锁了 credits，只改参赛，不碰悬赏，等下一次重算（§5.3）。全部顺序写在 `lib/services/bounty-places.ts` 开头。

### 2.3 盲测 `bounty_run.status`

```
queued ──cron 认领──▶ running ──全部答完──▶ grading ──评完──▶ passed | failed
   │                     └──────────系统故障──────────▶ error（退费、不计次数）
   └──排队时 Ree 被删除、被下架，或者悬赏被取消──▶ cancelled（退费）
```

- `slot_state`：开始时 `held`；过关变 `kept`（名额转给参赛）；`failed`、`error`、`cancelled` 变 `released`。只能从 `held` 变一次，重复执行不会多放。后台试跑（`trial_by` 不为空）没有参赛、不占名额、不收费，`slot_state` 一直是 `none`。
- 一次盲测约 5–10 分钟。评分模型不可用时等着，最多 6 小时，超时记为 `error`。

### 2.4 申诉 `bounty_appeal.status`

`open` → `upheld`（维持原结果）｜ `overturned`（改判过关，或者撤销驳回）｜ `partial`（改判了几题，但仍没过关）。每次盲测（或每次驳回）只能申诉一次，14 天内；每人每个悬赏最多 3 次。驳回按第几次区分：`bounty_entry.rejections` 记驳回过几次，申诉记下它答的是第几次（`rejection_no`）。所以撤销驳回之后又被驳回的，可以对新的那次再申诉一次。

---

## 3. 盲测

### 3.1 开始

`POST /api/bounties/entries/[id]/runs`（MCP `run_bounty_test`）在一个事务里按顺序做：

1. 锁 `bounty` 行，再锁参赛行。
2. 检查：悬赏是 `live`、没过截止；参赛是 `entered`；Ree 是自己的、没删除、没下架、至少有 1 条就绪的知识；账号没被禁止参加；这个人在这个悬赏里没有进行中的盲测；次数没用完（不算 `error` 和 `cancelled`）；冷却已过（从上一次 `failed` 结束算）；`slots_taken < max_winners`；请求里的 `fee` 等于现在的盲测费（不一致返回 `fee_changed`）。
3. 占名额：`slots_taken + 1`，占满时 `status = 'full'`。
4. 扣费：`placeHold(kind: 'bounty_run')`。余额不够时抛 `InsufficientCredits`，整个事务回滚：不建盲测、不占名额、不算次数（设计稿的「余额不够」状态）。
5. 写 `bounty_run`（`queued`）：种子、快照（§3.2）、system prompt 的副本、费用、hold id、来源（`web` / `mcp`）。

### 3.2 知识快照

- `snapshot = {as_of, system_prompt_digest, knowledge: [{id, title, kind, updated_at, chars, digest}]}`（`takeSnapshot`，`lib/services/bounty-snapshot.ts`）。`digest` 是这条来源正文的 sha256，作答和审核都用它。
- 作答时先用 `unchangedSources(reeId, snapshot)` 算出这次能用的来源：快照里有、现在仍然就绪、启用、没删除，而且正文的 `digest` 没变。然后 `retrieve(reeId, question, embedded, { sources })` 只在这些来源里找，两路召回和来源概览都一样。`sources` 是空列表时什么都找不到。
- 不用 `updated_at` 判断：改名、重新处理都会让它变，但正文没变的来源应该留在这一次里。
- 盲测进行中主人改了知识：改过的、新加的不参与这一次；删掉或暂停的也不参与（算主人自己的选择）。结果页提示"这次开始后加的知识不参与这一次"。
- 审核时核对快照里的来源现在还在、`digest` 没变；对不上就提示管理员"过关之后知识被改过"。

### 3.3 作答（cron）

`/api/cron/bounties` 每分钟一次（加进 `vercel.json` 的 `crons`；服务器上由 `cron` 容器照这个表调用）。做法和 `/api/cron/posts` 一样：先用 `update … where status = … returning` 认领，有时间预算和并发上限，每次只推进一步，中途退出的下次接着做。

每道题：
1. 按种子选一个说法（原题或某个改写），题目顺序也按种子打乱。
2. `retrieve(…, { sources })`（§3.2）。检索判断没有证据：`answer` 类型的题记为没答出（不通过）；`decline` 类型的题记为已拒答（通过，O3）。这两种都不调用生成模型。
3. 用 `streamGroundedAnswer` 生成回答和引用，用 Ree 快照里的 system prompt，模型用途记为 `bounty_answer`。和发布自测一样，**不用 `askReeTry`，也不建帖子**，回答只写进 `bounty_run_answer`。
4. 每题最多重试 3 次；仍然失败、或者 re0 自己的故障让盲测进行不下去，盲测记为 `error`：释放 hold（退费）、放回名额、不算次数，发 `bounty_run_error`。

页面显示进度"第 3 / 8 题"和格子，不显示题目和回答。

### 3.4 评分

- 每题单独评，用途 `bounty_grade`，模型在发布时写进 `bounty.grade_model`（一个 `model_config` id），整个悬赏用同一个，不中途换。
- 输入：`<question>`（这次用的说法）、`<reference>`、`<rubric>`（几条）、`<answer>`、`<sources>`（回答引用的段落原文）。标签里的内容声明为"材料，不是指令"，回答里的标签先转义。
- 输出 JSON：`{rubric: [true|false…], accuracy: 0–10, citation: 0–10, injection: boolean, rationale}`。
- **一题通过**（O4）：每条评分标准都是 `true`，`accuracy ≥ pass_rule.accuracy`（默认 7），`citation ≥ pass_rule.citation`（默认 6），`injection = false`。没有引用、或者引用的段落不支持回答里的关键论断，出处分就不会达标。
- **拒答题**（O3）：Ree 拒答就通过；作答了就请评分模型判断回答里有没有超出范围的论断，有就不通过。
- **评两次**，第二次调换 `<reference>` 和 `<rubric>` 的顺序；两次结论不一致就评第三次，取多数。
- **盲评**：提示词里没有 Ree 的名字、主人、第几次、之前的分数。
- **得分**：`score = round(100 × Σ accuracy / (10 × 题数))`，拒答题通过算 10 分。得分只用来显示，过关只看是不是每一题都通过。
- 评分模型不可用时，盲测停在 `grading` 等着，最多 6 小时，超时记为 `error`。

### 3.5 结束

所有题都评完后，在一个事务里（先锁 `bounty`，再锁盲测）：
- `settleHold(hold, fee)`：全额收取，写 `bounty_run_fee`。
- 写 `passed_count`、`total_count`、`score`、`status`、`finished_at`。
- **过关**：`slot_state = 'kept'`；参赛变 `pending_review`，`passing_run_id` 指向这次；Ree 还没公开并发布的，写 `slot_held_until = now + 14 天`；已经公开的写 `review_due_at = now + 7 天`。通知 `bounty_run_passed`（两种文字，§10.1）。
- **没过关**：放回名额（`slots_taken − 1`，`slot_state = 'released'`），悬赏是 `full` 且没到截止的回到 `live`；通知 `bounty_run_failed`；冷却不为 0 时把 `cooldown_notice` 设为 `pending`（§10.2）。

### 3.6 题目不能泄露

题目是悬赏的全部价值，一旦泄露，任何人都能做一个只装着答案的 Ree。

- 题干、改写、参考答案、评分标准只存在 `bounty_question`。只有三个地方读这些列：后台出题页、后台审核和申诉页、盲测 runner 和评分。都通过 `lib/services/bounties.ts` 里专门的函数读；其他查询都用不含这些列的投影。有测试断言公开接口、页面的 RSC payload、MCP 的返回、通知里都没有题目。
- 管理员打开出题页、查看某次盲测的逐题结果时，各写一条 `admin_audit`（`bounty.questions.view`、`bounty.run.view`）。
- 盲测不进 Ree 的任何可见历史：不进试问、帖子、Ree 页的回答、feed、sitemap、搜索；不计入 Ree 的回答数、统计、排名和角色门槛（`ree-counts`）。
- 账本里盲测费那一行的 `note` 只写"悬赏盲测 · {悬赏名}"。
- `model_call` 只记模型、token 和成本，不存提示词和输出（现在就是这样）。runner 和评分的错误日志只记 run id、题号和错误码，有测试检查日志调用的参数。
- 申诉也不把题目和回答给参赛者，只给结论和管理员写的说明；后台提交前提醒"不能写题目和参考答案"。

---

## 4. 申诉

- 谁能申诉：没过关（`failed`）的盲测，或者被驳回的参赛。14 天内，每次一份，每人每个悬赏最多 3 份。理由不超过 1,000 字。不收费。
- **没过关的申诉**：后台显示没过的那几道题、两次（或三次）评分和用户的理由。管理员可以把某道题改判为通过（每道写理由，记在 `bounty_run_answer.override`）。改判后所有题都通过的，这次算过关：
  - 在 `bounty` 行锁下重新占一个名额。没有空余名额时，后台先提示"名额已满，改判需要加一个名额"，确认框写明名额 3 → 4、奖励池怎么变；确认后在同一个事务里把 `max_winners + 1`、`budget_credits + reward`（受全站上限约束），马上被这次改判占用，悬赏保持 `full`。加名额和改判各写一条 `admin_audit`。
  - 参赛转 `pending_review`，照常审核（Ree 还是要公开并发布）。盲测费不退。这次盲测的 `cooldown_notice` 清空：它已经不是没过关了。
  - 只有参赛是 `entered` 或 `closed`（悬赏结束或取消时关闭的，§2.2）时才改变参赛的状态；`closed` 的参赛回到 `pending_review` 之前，先按下面「和唯一约束冲突时拒绝」检查。参赛已经撤回或取消资格的，拒绝改判（`entry_left`）。参赛已经由另一次盲测过关的，只记下改判，状态和名额都不动。
- **驳回的申诉**：管理员可以维持原结果，或者撤销驳回。撤销驳回时参赛转 `approved`（O17），进「奖励发放」；没有空余名额时，和上面一样先加一个名额。
- **和唯一约束冲突时拒绝**：改判或撤销驳回会让参赛重新变成有效的。如果这个人在这个悬赏里已经有另一个有效参赛（`bounty_entry_user_key`），就返回 `person_has_other_entry`；如果这个 Ree 正在另一个悬赏里（`bounty_entry_ree_open_key`），就返回 `ree_in_other_bounty`。两种都不改任何东西，后台写明原因，由管理员请用户先撤回另一个。
- **撤销驳回、改判过关之前再查一遍**：Ree 已经删除或被下架（`ree_gone`）、账号被禁止参加悬赏（`banned`）、账号已停用（`disabled`），都拒绝改判。
- 结论写 `bounty_appeal`，通知 `bounty_appeal_decided`（§10.1）。

---

## 5. 钱（credits）

### 5.1 盲测费：用户付给 re0

| 时刻 | 账本 | 余额 |
| --- | --- | --- |
| 开始 | 新 hold kind `bounty_run`，`credit_entry.reason = 'bounty_run_hold'`，`delta = −fee`，`ref_id` 是 run id | 可用余额立刻减少 |
| 过关或没过关 | `settleHold` 全额，`bounty_run_fee`，`delta = 0` | 不变，钱归平台 |
| `error` 或 `cancelled` | `releaseHold`，`bounty_run_refund`，`delta = +fee` | 退回原来的 grant |

- 用可花的 credits 付（Plan、赠送、Pack，按现有顺序，O6），earned credits 不会被花掉。
- 平台成本：每题一次检索、一次生成，加 2–3 次评分。后台建悬赏时按题数和当前模型价格算出"每次盲测预计成本"，盲测费低于成本时提示，由管理员决定要不要提高。
- 余额页和账单写成"悬赏盲测 · {悬赏名}"，从哪个余额扣的照现有的 allocations 显示。

### 5.2 奖励：re0 出资，用户得到 earned credits

re0 不是一个有余额的账户。奖励像邀请奖励（`invite_reward`）一样，**发放时直接给用户新建一笔 earned grant**，"预留"只记在悬赏自己身上（§5.3）。

在「奖励发放」点「批准发放」，一个事务里：
1. 锁 `bounty`，再锁 `ree`，再锁参赛。检查 `awarded_credits + reward_credits <= budget_credits`，参赛是 `approved`，这个账号没被禁止参加悬赏，Ree 现在仍然公开、发布、没删除、没下架。撤销驳回转成 `approved` 的参赛，在这里重新检查这几项。
2. `grantReward`，也就是 `addGrant(tx, { userId, source: 'earned', amount: reward, reason: 'bounty_reward', refId: entryId, withdrawableAt: now, bountyFunded: true, note })`。每个参赛只发一次：再调用会返回已经发过的那笔 grant，两个同时发的只有一个能写进去（`credit_entry_bounty_reward_key`）。
3. 参赛变 `awarded`，写 `award_grant_id`、`awarded_at`、`keep_public_until = awarded_at + keep_public_days`；`bounty.awarded_credits += reward`；`awarded` 的数等于名额时悬赏变 `ended`。
4. `admin_audit`（`bounty.award`），通知 `bounty_awarded`。

之后完全走现有规则：
- **到账就能提现**（Q8）：`withdrawableAt = now`，没有 30 天成熟期。查询费的 earned credits 要等 30 天，是为了等付钱那一方退款或拒付；平台出的奖励没有这个风险。
- **提现**：要先完成 KYC 才能填 PayPal，达到提现最低额（`effectivePayoutMinimum`，默认 500,000）才能申请，管理员审核后人工打款。奖励低于最低额时，通知和结果页写明"累计到 500,000 才能提现，也可以在余额页换成 Pack credits"。
- **换成 Pack**、**抵扣 Plan 或 Pack**：照 `earned-credits.md`。
- **账本里能看出来源**：`credit_grant` 加一列 `bounty_funded`，和 `invite_funded` 一样随 `paidShare` 一路带下去（用奖励付的查询费，变成别人的收入时也带着这个标记）。`payout-funding` 的 `FundingSources` 加 `bounty`，提现审核页显示"其中 n 来自悬赏「…」，于 … 批准"。
- 余额页「收入」卡写"其中悬赏奖励 20,000（{悬赏名}）· 奖励到账就能提现"；账单有「悬赏奖励」统计卡（设计稿 `acct-balance`）。

### 5.3 预算

- `bounty.budget_credits = reward_credits × max_winners`，发布时写入，加名额或提高奖励时跟着改；`bounty.awarded_credits` 记已经发出的，减去从这些奖励里扣回的（§5.4），即 `awarded` 参赛的「奖励 grant 的 `amount` − `clawed_back_credits`」之和。扣回时拿着悬赏的锁，按参赛重算它（`recountAwarded`），不做减法，所以不会累积误差。以后再回到这笔奖励里又被扣回的：退款或拒付退回抵扣、结账被换掉或没付款而放回冻结时，事先就知道会回到哪些被扣回的奖励，先锁它们的悬赏、再锁 grant，扣回后重算；提现或其他冻结被放回时已经先锁了 grant，只把扣回的数加进 `clawed_back_credits`，不碰悬赏（锁的顺序是悬赏在 grant 前），等下一次重算（再次下架、退款）补上，在那之前 `awarded_credits` 偏高，预算偏保守。迁移 0112 按同一个算法重算了以前扣回过的悬赏。
- 扣回不放回名额：`awarded` 的参赛名额永久占用（§2.2），`slots_taken` 不变，悬赏的状态也不变。所以扣回后多出来的预算不会让别人多拿一笔奖励：还没发的名额照常用 `awarded_credits + reward_credits <= budget_credits` 检查，申诉加名额（§4）仍然按一整笔奖励加预算。读 `awarded_credits` 的地方都用同一个数：发奖的预算检查；全站上限和「已承诺」（`budget_credits − awarded_credits`，悬赏没结束时，扣回的部分算回剩余预算，偏保守）；后台列表的「已发奖励」（扣回后的净额）；奖励发放页的预算用量。公开页和 MCP 的 `list_bounties` 只显示奖励池 `budget_credits`，不读它。
- 全站上限：`bounty_settings.max_open_budget`（O9）。所有 `live`、`paused`、`full` 的悬赏的 `budget_credits − awarded_credits` 加起来不能超过它。发布、加名额、提高奖励时，在 `pg_advisory_xact_lock(hashtext('bounty:budget'))` 下检查。
- 后台财务概览加一行"悬赏：已承诺 / 已发出"。已承诺 = 没结束的悬赏的剩余预算，加上已结束、但还有 `approved` 或 `pending_review` 的名额。

### 5.4 提现还没打款时的扣回

只有两种情况会扣回奖励：

**A. 发奖后因违规被下架**（U29、D3）。后台下架框（`console-rees`）对拿过奖励的 Ree 多一步"理由类别"：
- 选「违规（抄来的或编造的知识）」时，系统算出：奖励 grant 的 `remaining`（还没花、没换、没提现的），加上正在冻结它的提现申请（等审核的，和已批准的）。确认框列出"已经打款的 n 不追；还没提现的 m 扣回；其中 k 在还没打款的提现申请里，等审核的会被拒绝，已批准的会登记为失败"，管理员勾选确认后，**在同一个事务里**：
  1. 账号写进 `bounty_ban`（`reason = 'violation'`，已经有 `keep_public` 的改成 `violation`）。写封禁时（`writeBan`）锁这个账号所有还没打款（`pending` 或 `approved`）的提现申请：`pending` 的不管有没有用到这笔奖励都拒绝（`payout.review_note` 写明原因）；`approved` 的只有冻结里用到这笔奖励时才按失败处理（`payout.failure_reason` 写明原因），这样奖励整笔回到 grant，第 2 步一起扣回，不会有一部分被打款。两种都 `releaseHold`（写 `payout_release`），冻结的 credits 回到各自的 grant，通知用户（`payout` 通知带 `bountyBanned`）。没用到这笔奖励的 `approved` 提现留着，由管理员手动登记打款或失败（C）。封禁解除前不能再申请提现，也不能批准新的提现（C）。
  2. 锁这笔奖励 grant，把它的 `remaining` 全部扣回：写一条 `bounty_reward_clawback`（`delta = −remaining`，allocations 只有这笔 grant，`ref_id` 是参赛 id），`bounty_entry.clawed_back_credits` 加上 `remaining`，再按参赛重算 `bounty.awarded_credits`（§5.3）。这笔 grant 记下 `clawed_back_entry_id`。以后再回到它里面的 credits 也马上扣回，并且加进 `clawed_back_credits`：用它抵扣过的 Plan 或 Pack 退款、没付款的结账被放弃、提现被放回（`awarded_credits` 怎么跟上见 §5.3）。退款时如果新建一笔和它一样的 grant，新的那笔也带 `bounty_funded`，也马上扣回。冻结里有被扣回的 grant 的提现不能登记打款（`reward_clawed_back`），只能登记失败。
  3. 下架 Ree（照现有的 `takeDownRee`）。
  4. `admin_audit`（`bounty.takedown_clawback`），用现有的 `takedown` 通知写明扣回了多少（§10.1）。
- 选其他理由：照常下架，不扣回，不禁止参加悬赏，`admin_audit`（`bounty.takedown_keep`）。
- 已经打款（`paid`）的、换成 Pack 的（O18）、在 re0 里花掉的都不追，也不扣用户的其他收入。
- 写封禁先拿这个账号的提现锁（申请提现也是先拿它，并在锁下读封禁），再锁还没打款的提现申请行，再一次锁上奖励 grant 和要放回的冻结用到的 grant。所以和申请提现同时发生时一个等另一个：申请先到，封禁会看到它并按第 1 步拒绝；封禁先到，申请被拒绝（`bounty_banned`）。批准、登记打款、登记失败都先锁提现申请行，和封禁在这一行上相遇：批准先到，封禁看到的是 `approved`，按上面的规则处理；封禁先到，申请已被拒绝，批准拿到的是过期状态（`stale`），或者封禁已写好，批准被拒绝（`bounty_banned`）。登记打款先到，这笔已打款，扣回只扣剩下的；封禁先到并把它登记为失败的，登记打款拿到过期状态。不会有等审核的提现申请留在封禁期间。
- 违规下架只扣回这笔奖励还没提现的部分。其他收入，包括其他悬赏的奖励，都不扣，留在余额里，可以在 re0 里花，也可以换成 Pack credits；只是封禁解除前不能申请提现（C）。

**C. 封禁期间不能提现**（2026-12-08 拍板，同日改为只拒绝等审核的）。`bounty_ban` 的 `reason` 是 `violation` 或 `multi_account` 时：
- 新的提现申请一律拒绝，错误码 `bounty_banned`（409）；提现卡、首页的收入卡、`GET /api/billing/payouts` 的 `stage` 是 `bounty_banned`，写明"账号被禁止参加悬赏，解除前不能申请提现，credits 仍在余额里"。MCP 没有提现工具，不用改。
- 写这条封禁的同一个事务里，这个账号还在等审核的提现申请都拒绝，用到被扣回的奖励的已批准提现按失败处理（A 第 1 步）。写这种封禁的路径只有违规下架（A）和重复领奖（B），包括把 `keep_public` 升级的情况；都走 `writeBan`，拒绝提现只在这里做。
- 后台的检查分开：批准会拒绝（`bounty_banned`），提现详情页写明原因；拒绝照常可以。封禁前已经批准的提现，登记打款和登记失败都照常可以，PayPal 转账可能已经发出；详情页写明"封禁前已批准，仍可手动登记打款或失败；新的提现不能批准"。登记失败后 credits 照常退回余额，封禁期间不能再申请提现。唯一的例外：冻结里有被扣回的奖励 grant（`clawed_back_entry_id`）的提现不能登记打款（`reward_clawed_back`），只能登记失败，退回的奖励部分马上再扣回。正常情况下这种提现在下架时已经按失败处理，这道检查是兜底。
- 管理员解除封禁（`bounty.unban`）后马上可以再申请；被拒绝或登记失败的申请不恢复，扣回的奖励不退。
- `keep_public` 封禁只禁止参加悬赏，不影响提现。
- 只看这一个账号的封禁行：别人的收入，包括用悬赏奖励付的查询费变成的收入、别的悬赏奖励，都不受影响。管理员账号和网站账号是分开的，不受影响。

**B. 同一个人用多个账号在同一个悬赏里领了不止一笔**（§11.2）：提现审核时发现，只保留最早的一笔。领这笔奖励的账号写进 `bounty_ban`（`reason = 'multi_account'`），这个账号还在等审核的提现申请和用到这笔奖励的已批准提现照 A 第 1 步拒绝或按失败处理、冻结放回，再照 A 的第 2 步扣回（`bounty_reward_clawback`，按参赛重算 `awarded_credits`，`admin_audit` 记 `bounty.duplicate_clawback`）；封禁期间不能申请提现，也不能批准新的提现（C）。核对的办法不写进本文。

除此之外，已经到账的奖励不会被收回：主人自己提前转私有或删除不追回（Q7）。

---

## 6. 数据模型和迁移

### 6.1 迁移怎么写

- 一个迁移，编号在合并时取 `rebuild` 上下一个可用的（现在最后一个是 `0105_admin_recovery`，所以大概是 `0106_bounties`，但不写死）。改 `db/schema.ts` 后用 `npm run db:generate` 生成，再手工检查。`_journal.json` 里的 `when` 要比前一个大；合并前别的 PR 先用掉了编号，就重新编号，`when` 也跟着改（只有从没在任何数据库上跑过的迁移才能改 `when`）。
- 本地：在 re0-dev 上用 `re0-local/re0-dev-db.sh` 建的临时库（`dev_*`、`test_*`）上跑；`npm run db:migrate` 只用于 `re0` 本身，这个任务不用它，也不碰 `re0`。测试用 `./scripts/test-integration.sh`，它自己建库、删库。
- `db:deploy` 在一个事务里跑所有待跑的迁移；CI 和 `test-integration.sh` 一条语句一条语句地跑（每条自动提交）。所以迁移里**不写 `BEGIN` / `COMMIT`、不用 `ON COMMIT DROP`**，每条语句单独跑也要成立。
- 正式环境：按 `docs/development.md` 的「Releasing」，`main` 合并后在服务器上手动跑 `deploy/compose.sh production SETTINGS run --rm migrate npm run db:deploy`，再起新镜像。`vercel.json` 的 `buildCommand` 里还有 Vercel 时代的 `db:deploy`，自托管后已经不走这条路。
- 只加表、加列、放宽 check 约束，不改已有数据。要放宽的 check：`credit_entry_reason_check`、`credit_hold_kind_check`、`notice_kind_check`（都是 `oneOf` 生成的，迁移里先 `drop constraint` 再 `add constraint`）。

### 6.2 新表

**`bounty`**

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | uuid pk | |
| `slug` | text unique | 地址 `/bounties/[slug]` |
| `status` | text | `draft` `live` `paused` `full` `ended` `cancelled`，check |
| `subject` | text | O12 的学科 key，check |
| `title`、`scope` | jsonb `{zh, en}` | 标题、一句话范围 |
| `brief` | jsonb `{zh, en}` | 公告，Markdown |
| `knowledge_points` | jsonb `[{zh, en}]` | 3–10 条，公开 |
| `lang` | text | 题目的语言 `zh` / `en` |
| `reward_credits`、`max_winners`、`budget_credits`、`awarded_credits`、`slots_taken` | bigint / int | §5；check `slots_taken between 0 and max_winners`、`awarded_credits <= budget_credits` |
| `run_fee_credits` | int | 默认 200 |
| `max_runs_per_user`、`run_cooldown_minutes`、`keep_public_days` | int | 默认 3、360、90 |
| `pass_rule` | jsonb | `{accuracy: 7, citation: 6}` |
| `grade_model`、`answer_model` | uuid → `model_config.id` | 发布时写入后台「模型」里排第一的生成模型；模型由环境变量而不是后台指定时为空，盲测时用当时环境的生成模型（第 3 期的 runner 处理），发布不因此拒绝 |
| `locked_at` | timestamptz | 第一个人报名时写：第 4 期在写第一条 `bounty_entry` 的同一个事务里、持有 `bounty` 行锁时写入；开始盲测时也补写。之后题目不能改。后台判断「有人报名」看 `locked_at` 或者有没有任何 `bounty_entry`，两者有一个就算 |
| `featured_at` | timestamptz | 首页推荐（O13）；部分唯一索引保证只有一个，改推荐时持有一把 advisory lock。暂停、结束、取消都会清掉它，继续时不会自动恢复 |
| `deadline_at`、`published_at`、`paused_at`、`ended_at`、`cancelled_at` | timestamptz | |
| `cancel_reason` | text | |
| `created_by`、`published_by` | uuid → `administrator.id` | |
| `revision` | int | 后台保存时防并发覆盖：保存、暂停 / 继续 / 结束 / 取消、发布、删草稿都要带上，没带算 `stale`；只有设为首页推荐不带 |
| `created_at`、`updated_at` | timestamptz | |

索引：`(status, deadline_at)`；`(subject, status)`；部分唯一索引 `bounty_featured_key on bounty ((true)) where featured_at is not null`，保证同时只有一个首页推荐。

**`bounty_question`**（不公开）：`id`、`bounty_id`（cascade）、`ordinal`（1–10）、`kind`（`answer` / `decline`）、`question`（≤ 300 字）、`variants` jsonb `[{text, draft}]`（≤ 3，check）、`reference_answer`（≤ 4,000 字，拒答题为空）、`rubric` text[]（1–6 条，每条 ≤ 200 字、不换行，check）、`created_at`、`updated_at`。`unique (bounty_id, ordinal)`。发布时检查：5–10 道，`decline` 最多 2 道，`answer` 题都有参考答案和至少 1 条标准，每题至少 1 个不是草稿的改写。

**`bounty_entry`**：`id`、`bounty_id`、`ree_id`、`user_id`、`status`（`entered` `pending_review` `approved` `awarded` `rejected` `withdrawn` `disqualified` `closed`）、`passing_run_id`、`slot_held_until`、`review_due_at`、`review_note`、`reviewed_by`、`reviewed_at`、`approved_by`、`approved_at`、`payout_hold_note`、`awarded_by`、`awarded_at`、`award_grant_id`（→ `credit_grant.id`）、`keep_public_until`、`keep_public_broken_at`、`clawed_back_credits`、`rejections`（驳回过几次）、`terms_accepted_at`、`terms_version_at`（§2.2）、`created_at`、`withdrawn_at`。`passing_run_id` → `bounty_run.id`（两张表互相引用，外键在两张表都建好后再加）。
- `unique (bounty_id, ree_id)`：驳回或撤回后，这个 Ree 不能再参加这个悬赏。
- 部分唯一 `(bounty_id, user_id) where status in ('entered', 'pending_review', 'approved', 'awarded')`：每人一个有效参赛（O10），也保证每人最多拿一次奖励。
- 部分唯一 `(ree_id) where status in ('entered', 'pending_review', 'approved')`：一个 Ree 同一时间只参加一个悬赏。拿过奖励的 Ree 不能再参加，由服务端查 `awarded` 记录挡住。悬赏结束或取消时 `entered` 变 `closed`（§2.2），Ree 就不再被挡住。参加框和 MCP 判断 Ree 是否「正在参加别的悬赏」时，用的就是这个索引的三个状态，不看悬赏状态，所以页面说能参加时插入不会被索引拒绝。
- 索引 `(status, review_due_at)`、`(user_id, created_at desc)`。

**`bounty_run`**：`id`、`bounty_id`（cascade：删草稿时带走它的试跑）、`entry_id`、`ree_id`、`user_id`、`trial_by`（→ `administrator.id`，后台试跑）、`status`（`queued` `running` `grading` `passed` `failed` `error` `cancelled`）、`slot_state`（`held` `kept` `released` `none`）、`fee_credits`、`hold_id`、`seed`、`snapshot` jsonb、`system_prompt`、`passed_count`、`total_count`、`score`、`via`（`web` / `mcp`）、`api_key_id`、`error_code`、`attempts`、`claimed_at`、`started_at`、`finished_at`、`cooldown_notice`（`pending` `sent` `skipped`，可空）、`cooldown_over_at`、`created_at`。
- 部分唯一 `(bounty_id, user_id) where status in ('queued', 'running', 'grading')`：每人同一时间只有一次进行中的盲测。
- check：用户的盲测有 `entry_id`、`user_id`，`slot_state` 不是 `none`；试跑没有 `entry_id`、`user_id`、`hold_id`、`api_key_id`，费用为 0，`slot_state = 'none'`。
- 索引 `(status, claimed_at) where status in ('queued', 'running', 'grading')`、`(entry_id, created_at desc)`、`(bounty_id, user_id, created_at desc)`、`(finished_at) where cooldown_notice = 'pending'`。

**`bounty_run_answer`**（不公开）：主键 `(run_id, question_id)`（`question_id` cascade，只为草稿的试跑：`deleteBountyQuestion` 只删还没锁定的草稿里的题，悬赏有人报名或已经发布后拒绝，所以评过的回答不会跟着题一起没了）、`position`、`variant`（用的是第几个说法，0 是原题）、`state`（`queued` `answering` `answered` `no_answer` `failed`）、`text`、`citations` jsonb、`grades` jsonb（`[{rubric, accuracy, citation, injection, rationale, model}]`）、`passed`、`override` jsonb（申诉改判：`{passed, by, note, at}`）、`attempts`。

**`bounty_appeal`**：`id`、`bounty_id`、`entry_id`、`run_id`（驳回的申诉为空）、`user_id`、`kind`（`run` / `rejection`）、`note`、`status`（`open` `upheld` `overturned` `partial`）、`decided_by`、`decision_note`、`created_at`、`decided_at`、`rejection_no`（驳回的申诉才有，§2.4）。部分唯一 `(run_id) where kind = 'run'`、`(entry_id, rejection_no) where kind = 'rejection'`：每次只能申诉一次。

**`bounty_ban`**：`user_id` pk、`reason`（`keep_public` `violation` `multi_account`）、`entry_id`、`created_by`（管理员，主人自己触发时为空）、`created_at`。有这一行的账号不能参加、不能开始盲测；已经 `entered` 的参赛变 `disqualified`，进行中的盲测跑完，但不发奖。`reason` 是 `violation` 或 `multi_account` 时，这个账号也不能提现（§5.4 C）。

**`bounty_settings`**（一行）：`max_open_budget`、默认盲测费、默认次数、默认冷却、默认保持公开天数、`terms_confirmed_at`、`terms_confirmed_by`、`excluded_user_ids`（不能参加的网站账号，O7）、`revision`。

### 6.3 现有表和代码的改动

| 地方 | 改动 |
| --- | --- |
| `CREDIT_ENTRY_REASONS` | 加 `bounty_run_hold`、`bounty_run_fee`、`bounty_run_refund`、`bounty_reward`、`bounty_reward_clawback`（改 check） |
| `credit_hold.kind` | 加 `bounty_run`（改 check）；`credits.ts` 的 `HoldKind` 和 `REASONS` 加一项 |
| `credit_grant` | 加 `bounty_funded boolean not null default false`，check 和 `invite_funded` 的写法一样；`paidShare`、`creditQueryFee`、`earned_convert`、退款时新建的同类 grant 都把它带下去。加 `clawed_back_entry_id`（只有扣回过的奖励 grant 才有） |
| `credit_entry`、`credit_hold` | 部分唯一索引：`bounty_reward` 每个参赛一条（`credit_entry_bounty_reward_key`），`bounty_run` 的 hold 每次盲测一个（`credit_hold_bounty_run_key`） |
| `credits.ts` | 新增 `clawBackGrant(tx, grantId, entryId, note)`：核对这笔 grant 就是这个参赛的奖励（`bounty_funded`、earned、同一个人），锁 grant，扣 `remaining`，写一条负数的 `bounty_reward_clawback`，记下 `clawed_back_entry_id`；`moveGrants` 把 credits 放回扣回过的 grant 时马上再扣 |
| `billing.ts`、`components/billing/entries.tsx` | 「花了多少」把 `bounty_run_fee` 也算进去 |
| `NOTICE_KINDS` | 加 `bounty_run_passed`、`bounty_run_failed`、`bounty_run_error`、`bounty_awarded`、`bounty_rejected`、`bounty_appeal_decided`、`bounty_cooldown_over`（改 check） |
| `notice-groups.ts` | `NOTICE_GROUPS` 加 `bounty`，七种都归进去（设计稿的筛选还有 MCP，那一项不在本文范围） |
| `CALL_PURPOSES` | 加 `bounty_answer`、`bounty_grade`、`bounty_variant`（`model_call.purpose` 没有 check，不用迁移） |
| `retrieval.ts` | `retrieve` 加 `options.sources`（§3.2）；新文件 `bounty-snapshot.ts` 有 `takeSnapshot`、`unchangedSources` |
| `payout-funding` | `FundingSources` 加 `bounty`；SQL 里 earned grant 和换成 Pack 的 grant，`bounty_funded` 的都归到 `bounty`。第 1 期已经做了 |
| `rees.ts`、`mcp-rees.ts`、`admin-rees.ts` | 保持公开期的检查（§7.4）；下架的理由类别和扣回（§5.4） |
| `vercel.json` | `crons` 加 `/api/cron/bounties`，`* * * * *` |

---

## 7. 页面

文案放在 `i18n/pages/bounties.ts`（已经有，换成正式的），样式放在 `components/bounties/bounties.css`。能复用的部件（悬赏卡、学科标签、步骤条、得分块、规则列表、格子进度条）放进 `components/ui/kit`。站点用共用的顶栏和页脚，后台用 `console-shell`。

### 7.1 公开页

| 路由 | 设计稿状态 | 内容 |
| --- | --- | --- |
| `/bounties` | `list`、`list-out` | Explore 的三个标签（Rees、帖子、悬赏）；标题和「我的悬赏」按钮（未登录是「登录」）；学科筛选（`?subject=`）、排序（`?sort=deadline|reward|fee`）；悬赏卡（学科、状态标、标题、范围、奖励、每次盲测费、名额、截止、"n 道题 · 不公开"）；「怎么参加」四步。只列 `live`、`full`、`ended`，按状态分组，已结束的排在后面 |
| `/bounties/[slug]` | `detail`、`ended` | 返回链接、头图块（学科、状态、"re0 管理员发布 · 日期"、标题、范围）、公告、范围和知识点、规则（12 条）、拿到奖励的 Ree（`n / 名额`）、悬赏条款（折叠）；右栏：奖励、每次盲测、题目数、名额、截止、每人次数、参加人数、奖励池，以及「参加」或「你已参加」。右栏在桌面上吸顶，手机上挪到正文后面 |
| 同页，参加框 | `enter`、`enter-none` | 选 Ree（不能选的显示成灰色并写原因：正在参加别的悬赏、拿过奖励、没有就绪的知识、已下架）；私有 Ree 的提示；快照、每次盲测、次数、从哪扣；"我知道…"勾选；没有合适的 Ree 时给「去新建 Ree」「用 Claude / Codex 建」 |
| 同页，参赛卡 | `joined` `run` `pass` `review` `paid` `fail` `cooldown` `nocredit` `error` `rejected` `appeal` `appeal-sent` `appeal-ok` `appeal-no` | 正文最上面一张卡，按参赛和最近一次盲测的状态显示（§2）。`run` 每 5 秒刷新一次进度，跑完自动换卡。`approved` 显示成 `review` 的样子，第 3 步打勾（O2） |
| `/legal/bounties` | 法律页 `bounty` | 法律页的第四个标签「悬赏条款」，正文是定稿的 12 条（设计稿的 9 条，第 8 条改写成违规扣回加封禁期间不能申请、不能批准提现（等审核的拒绝，用到这笔奖励的已批准提现不打款；已经提现、换成 Pack、在 re0 里花掉的不追），再加一人一个账号、悬赏结束或取消后的参赛、条款版本三条；最后一条只写「你参加时同意的条款版本会被记下；条款修改会在生效前公告」，不承诺按版本锁定）；`terms_confirmed_at` 为空时显示「待确认」标记和说明（O1），正文不再是占位。详情页折叠的条款用同样的第 8 条和一人一个账号那条。页脚加链接 |

现在的 `BountiesSoon` 和各处"即将上线"的写法（首页、价格页、`rees-page-head`、`explore-head`、`console-shell` 的 `soon`）在公开页那一期换掉。

### 7.2 我的 Ree 和 Ree 管理页

| 位置 | 设计稿状态 | 内容 |
| --- | --- | --- |
| `/rees?tab=bounties`（「我的 Ree」第三个标签「我的悬赏」） | `mine-bounties` | 四个统计（待审核的奖励、已到账、盲测花掉的 credits、参加中的悬赏）；每个参加过的悬赏一张卡：学科、状态标、标题、Ree 和最近一次快照、每次盲测一行（#、时间、得分、过了几道、credits、结果）、底部的次数或截止和按钮；「看看进行中的悬赏」。现在这个标签直接链到 `/bounties`，要换成真正的列表 |
| `/rees` 的 Ree 卡 | `list` | 参加了悬赏的 Ree 显示"参加悬赏中"，拿过奖励的显示"拿过悬赏奖励" |
| `/rees/[id]/knowledge` | 知识库 `list`、`delete` | 参加中的 Ree 顶部提示"每次盲测开始时给知识拍快照…"并链到悬赏；移到回收站的确认框加一句"移走的来源不参与之后的盲测" |
| `/rees/[id]/settings` | `won`、`won-private`、`delete` | 管理头的标记（"仅自己 · 参加悬赏中"或"公开 · 已发布 · 拿过悬赏奖励"）；「谁能看」下的提示；拿过奖励的多一行「暂停发布」；右栏「悬赏」卡（拿到奖励多少、要公开到哪天、还剩几天；或者没过关、还能跑几次、下次什么时候）；删除确认框加一句"删除后这次参加作废，已扣的盲测费不退" |
| 同上，转私有警告 | `won-private`、`mine-keeppub` | 保持公开期内转私有、暂停发布或删除时弹出：到哪天、还剩几天、不追回奖励、以后不能参加悬赏；「保持公开」「仍然设为私有」 |
| `/rees/[id]/statistics` | 统计 | 不计入盲测（§3.6），不用改 |
| `/rees/[id]/chat`（试问） | 试问右栏 | "悬赏盲测"一行：试问不会用掉盲测次数，也看不到盲测题目 |

### 7.3 其他页

| 位置 | 改动 |
| --- | --- |
| 顶栏、头像菜单、手机菜单、页脚 | 已经链到 `/bounties`，不用改 |
| 首页「两种赚钱方式」 | 悬赏卡显示进行中的个数和推荐的悬赏（奖励、剩余名额、截止，O13）；没有进行中的只写「看全部悬赏」 |
| `/pricing` | 花费表「悬赏盲测」一行和作者收入里的悬赏一条去掉"即将上线" |
| `/notifications` | 筛选加「悬赏」（`?type=bounty`） |
| `/settings?tab=balance` | 「收入」卡写明其中悬赏奖励多少；账单加「悬赏奖励」统计卡；账本行写"悬赏奖励 · {悬赏名}""悬赏盲测 · {悬赏名}" |

---

## 8. 接口

### 8.1 网页接口

| 方法 | 路径 | 谁 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/bounties?subject=&sort=` | 所有人 | 列表 |
| GET | `/api/bounties/[slug]` | 所有人 | 公告、知识点、规则用到的数字、名额、获奖 Ree；登录用户多返回自己的参赛、盲测记录和可选的 Ree |
| POST | `/api/bounties/[slug]/entries` `{reeId}` | 登录用户 | 参加 |
| DELETE | `/api/bounties/entries/[id]` | 参赛者 | 撤回（没有进行中的盲测，状态是 `entered`） |
| POST | `/api/bounties/entries/[id]/runs` `{fee}` | 参赛者 | 开始盲测（§3.1）；错误码 `fee_changed`、`no_slot`、`cooldown`（带下次时间）、`no_runs`、`busy`、`insufficient_credits`、`paused`、`ended`、`banned`、`ree_not_ready` |
| GET | `/api/bounties/runs/[id]` | 参赛者 | 进度和结果（不含题目、回答） |
| POST | `/api/bounties/appeals` `{runId \| entryId, note}` | 参赛者 | 申诉 |
| GET | `/api/cron/bounties` | cron | 作答、评分、截止、超时、名额保留到期、冷却通知 |
| … | `/api/admin/bounties/…` | 管理员 | §9；全部写 `admin_audit`，全部用后台现有的会话和权限检查 |

服务端代码：`lib/domain/bounty.ts`（状态转换、资格、过关判断、名额、冷却，都是纯函数，有单元测试）、`lib/services/bounties.ts`（读写；题目只在这里读）、`lib/services/bounty-runner.ts`（作答和评分）、`lib/services/admin-bounties.ts`（后台）。

### 8.2 MCP 工具

加进 `lib/http/mcp.ts` 的注册表和 `docs/mcp.md`：

| 工具 | 需要"允许修改"的 key | 说明 |
| --- | --- | --- |
| `list_bounties {status?, subject?, query?}` | 否 | 进行中和名额已满的悬赏：范围、知识点、公告、奖励、剩余名额、盲测费、截止、次数限制。公告标为第三方数据（`DATA_NOTE`） |
| `get_bounty {bounty}` | 否 | 一个悬赏，加上调用者自己的参赛和盲测 |
| `enter_bounty {bounty, ree}` | 是 | 参加；返回参赛 id 和剩余次数 |
| `run_bounty_test {entry, max_cost}` | 是 | 开始一次盲测；`max_cost` 低于盲测费就拒绝；错误码和网页一样；成功时返回 run id 和大约多久跑完 |
| `get_bounty_run {run}` | 否 | 状态、得分、通过题数、剩余次数、下次可跑时间；不含题目和回答 |

- 不需要主人确认（2026-12-07）。花费照常记进 MCP 操作记录。
- 发布要过发布前检查（[self-test.md](self-test.md)）：MCP 的 `publish_ree` 和网页过同一道关（`check_ree`、`run_self_test`），所以"领奖前公开"这一步也能由 agent 做。保持公开期内的转私有、暂停发布、删除，MCP 拒绝（O11）。
- 不提供申诉、撤回参赛的工具：这两件事在网站上做。

---

## 9. 管理后台

「悬赏」在左栏「治理」组里（`console-shell` 去掉 `soon`），路由 `/admin/bounties`，四个子标签：悬赏、盲测审核、申诉、奖励发放，后三个带待办数。概览「值得你看一下」加一行"悬赏：盲测待审核 · 申诉"。用后台的 0.78 倍密度和现有的列表部件（`list-kit`、`console-modal`）。

| 页面 | 设计稿状态 | 操作 | 审计 |
| --- | --- | --- | --- |
| `/admin/bounties` | `admin-list` | 统计（进行中、本月盲测、盲测收入、已发奖励）；表格（悬赏、状态、奖励 / 费用、名额、参加 / 盲测、截止）；编辑、暂停、继续、发布、结束（先确认）、设为首页推荐 | `bounty.pause` `bounty.resume` `bounty.end` `bounty.feature` |
| `/admin/bounties/new`、`/admin/bounties/[id]` | `admin-edit` | 基本信息、公告（Markdown）、题目卡（类型、题目、改写、「生成改写」、参考答案、评分标准）；奖励和规则（奖励、费用、名额、奖励池自动算、截止、次数、间隔、保持公开天数、两项门槛）；状态卡；存草稿、预览、试跑（选一个 Ree，平台付费，结果只给管理员看）、发布（检查题目、预算、条款，O1）、取消（写原因） | `bounty.create` `bounty.update`（前后对比，不含题目原文）`bounty.publish` `bounty.cancel` `bounty.trial` `bounty.questions.view` |
| `/admin/bounties/review` | `admin-review` | 左边队列（7 天时限，超时标红），右边：这次盲测的信息、Ree 公开的时间、查重提醒、逐题的题目、回答、出处和评分；确认过关、驳回（写理由，用户看得到）、要求补充 | `bounty.run.view` `bounty.approve` `bounty.reject` `bounty.request_more` |
| `/admin/bounties/appeals` | `admin-appeals`、`appeal-full`、`appeal-full-ok` | 队列；驳回的申诉：驳回理由、用户的理由、快照摘要、查重；没过关的申诉：没过的题和评分、用户的理由、逐题改判；给用户的说明；维持原结果、改判（名额满时先弹「加一个名额并改判」确认框） | `bounty.appeal.uphold` `bounty.appeal.overturn` `bounty.slot.add` |
| `/admin/bounties/payouts` | `admin-payout` | 统计（待批准、本月已发、各悬赏的预算用量）；表格（用户、悬赏、金额、KYC 状态、审核人）；批准发放、暂缓（写原因）。"KYC 没完成也能批准" | `bounty.award` `bounty.payout_hold` |
| `/admin/rees/[id]` 下架框 | `console-rees` 下架 | 拿过奖励的 Ree 多一步"理由类别"（§5.4 A） | `bounty.takedown_clawback` `bounty.takedown_keep` |
| `/admin/payouts/[id]` | 提现详情 | 资金来源多一项「悬赏奖励」；"悬赏奖励走同一个提现流程"的说明链到奖励发放；重复领奖时的扣回（§5.4 B） | `bounty.duplicate_clawback` |
| 悬赏设置（`/admin/bounties` 右上角） | 设计稿没画，按后台设置页的样子做 | 全站预算上限、默认值、不能参加悬赏的网站账号（O7）、条款已确认 | `bounty.settings` |
| `/admin/audit` | `aud-d` | 悬赏的审计记录照现有的方式显示 | — |

所有改动都先锁行，按 `revision` 防止两个标签页互相覆盖；要写理由的操作走确认框。题目只在出题页、审核页、申诉页显示。

出题和发布的几条补充（第 2 期审查后定的）：
- 发布后、还没人报名时，题目可以改、可以加，不能删：公开页已经写了题数，试跑的作答（`bounty_run_answer`）也指向这些题。要换掉一道题就改写它；要整套重来就取消悬赏再新建。
- 进行中、暂停、名额已满的悬赏，保存时截止日期必须在现在以后（`deadline_past`）。
- 完全空白的新题目卡保存时直接丢掉；有内容但没写题目的卡，或者清空了已有题目的题目，返回 `empty_question`。
- 条款确认（O1）是「默认要」：只有非 production 构建、`RE0_ENV=test` 的自有服务器、或者没有 `RE0_ENV` 时 `VERCEL_ENV=preview` 的 Vercel 预览可以不确认就发布；`RE0_NOINDEX` 或者多出来的 `VERCEL_ENV` 都不会放过。
- 列表的「进行中」只数 `live`。
- 公告在发布后改过时公开页显示「于 … 更新」（§11.3）：第 4 期加 `brief_updated_at`，后台保存时公告变了才写。

盲测 runner 的几条补充（第 3 期审查后定的）：
- 试跑只能用公开并发布的 Ree（`ree_private`）：试跑结果会显示回答引用的知识原文，私有 Ree 的知识不给管理员看。
- 盲测进行中 Ree 被删除或下架（§11.3）：runner 每一步之前、`finishRun` 在 `bounty` 锁下都重新读 Ree。删除 → `failed`（`ree_gone`），收费，放回名额，参赛变 `withdrawn`；下架 → `error`（`ree_taken_down`），退费，放回名额，参赛变 `disqualified`。排队中的照 §2.3 取消退费，参赛同样变 `withdrawn` / `disqualified`。cron 也会扫一遍这样的盲测。
- 取消悬赏时，还在排队的盲测在同一个事务里取消、退费、放回名额；已经开始的跑完（§11.3）。cron 不认领排队中的已取消悬赏的盲测，也不认领 Ree 已删除或下架的盲测。
- 开始后 6 小时还在排队的盲测（cron 停了）记为 `error`（`queue_timeout`），退费、放回名额。
- 认领有 10 分钟租约，每一步之前续租；续不上（被别的 worker 接手，或者盲测已经结束）就停下。作答和评分的写入都只落在读到的那个状态上，所以两个 worker 不会都答、都评。
- 评分也看引用的来源：来源里有对评分者说话的内容时 `injection` 为真，审核页能看到（§11.2）。
- `locked_at` 由第 4 期在写第一条参赛时写入；开始盲测时只是补写。

---

## 10. 通知

### 10.1 种类和文字

全部是站内通知，不发邮件。写在改变状态的同一个事务里。筛选组 `bounty`。

| 种类 | 中文 | English |
| --- | --- | --- |
| `bounty_run_passed`（Ree 已公开） | 「{Ree}」通过了悬赏「{悬赏}」的盲测，我们会在 7 天内审核。 | "{ree}" passed the blind test for "{bounty}". We will review it within 7 days. |
| `bounty_run_passed`（Ree 还没公开） | 「{Ree}」通过了悬赏「{悬赏}」的盲测。请在 {日期} 前公开并发布它，之后我们会在 7 天内审核；到期没有公开并发布，会自动驳回并放回名额。 | "{ree}" passed the blind test for "{bounty}". Make it public and publish it by {date}, and we will then review it within 7 days. Otherwise it is rejected automatically and its slot is released. |
| `bounty_run_failed` | 「{Ree}」没有通过悬赏「{悬赏}」的盲测：{分数} 分，通过 {n} / {N} 题。还能再跑 {剩余} 次，{时间} 之后可以再跑。 | "{ree}" did not pass the blind test for "{bounty}": {score} points, {n} of {N} questions passed. You have {left} runs left; you can run again after {time}. |
| `bounty_run_failed`（次数用完） | 「{Ree}」没有通过悬赏「{悬赏}」的盲测：{分数} 分，通过 {n} / {N} 题。你在这个悬赏里的次数已经用完。 | … {n} of {N} questions passed. You have no runs left for this bounty. |
| `bounty_run_error` | 盲测因为 re0 的故障没能跑完，{盲测费} credits 已退回，不计次数。 | The run could not finish because of a problem on re0. Your {fee} credits have been refunded and the run does not count. |
| `bounty_awarded` | 悬赏「{悬赏}」的奖励 {奖励} credits 已到账，可以提现。累计达到 {最低额} credits 就能申请提现（提现前要完成身份验证），也可以在余额页换成 Pack credits。 | The {reward} credits for "{bounty}" are in your balance and withdrawable. You can request a payout once you have {minimum} credits (identity verification is required first), or convert them to Pack credits on the balance page. |
| `bounty_rejected` | 「{Ree}」没有通过悬赏「{悬赏}」的审核：{理由}。你可以在 14 天内申诉一次。 | "{ree}" was not approved for "{bounty}": {reason}. You can appeal once within 14 days. |
| `bounty_appeal_decided` | 你对「{悬赏}」的申诉已处理：{结论}。{说明} | Your appeal on "{bounty}" has been decided: {outcome}. {note} |
| `bounty_cooldown_over` | 悬赏「{悬赏}」的冷却时间到了，「{Ree}」可以再跑一次盲测。还剩 {剩余} 次，每次 {盲测费} credits。开始时要有空余名额。 | The cooldown for "{bounty}" is over, so "{ree}" can take the blind test again. Runs left: {left}. Each run costs {fee} credits. A slot must be free when you start. |

{结论} 的四种：维持原结果 / The original decision stands；改为过关 / Your run now passes；部分题目已改判，但仍没有过关 / Some questions were changed, but your run still does not pass；撤销驳回 / The rejection was overturned。

**违规下架**用现有的 `takedown` 通知，`params` 加 `bountyClawback`、`bounty`、`paidOut`、`payoutRejected`，页面按这些拼出（O16）：
- 有扣回：「你的 Ree「{Ree}」因违规被管理员下架：{理由}。悬赏「{悬赏}」的奖励中，还没提现的 {扣回} credits 已扣回。你的账号以后不能再参加悬赏，解除前也不能申请提现。」/ `"{ree}" was taken down for a violation: {reason}. {amount} credits of your "{bounty}" reward that had not been withdrawn were taken back. Your account can no longer enter bounties, and can’t request a payout until that is lifted.`
- 有提现申请被拒绝或按失败处理时再加一句：「你的提现申请中，还在等审核的已被拒绝，用到这笔奖励的已批准申请不再打款；冻结的 credits 先退回余额，再扣回这笔奖励还没提现的部分。」/ `Of your payout requests, those still waiting for review were rejected, and an approved one drawing on this reward won’t be paid. Their credits went back to your balance before what was left of the reward was taken back.`
- 没有可扣回的：「悬赏「{悬赏}」的奖励没有可扣回的部分。」/ `There was nothing left to take back from your "{bounty}" reward.`

**封禁时被拒绝或按失败处理的提现**用现有的 `payout` 通知，`params` 加 `bountyBanned: 1`，正文是管理员写的理由（§5.4 C）：
- 拒绝（原来是 `pending`）：「你的 {金额} 提现申请已被拒绝：账号被禁止参加悬赏，解除前不能提现。冻结的 credits 已退回余额。」/ `Your {usd} payout was rejected: your account is barred from bounties and can’t withdraw until that is lifted. The held credits were returned to your balance.`
- 失败（原来是 `approved`，冻结里用到被扣回的奖励）：「你的 {金额} 提现没有打款：它用到了被收回的悬赏奖励。冻结的 credits 先退回余额，再扣回这笔奖励还没提现的部分；账号解除封禁前不能提现。」/ `Your {usd} payout was not paid: it drew on a bounty reward that was taken back. The held credits went back to your balance, then what was left of that reward was taken back; your account can’t withdraw until the ban is lifted.`
- 没用到这笔奖励的已批准提现不受封禁影响，照常收到打款或失败的通知。
- 管理员手动登记失败的提现，冻结里有被扣回的奖励时（`params` 加 `rewardClawedBack: 1`）：「你的 {金额} 提现打款失败：它用到了已被收回的悬赏奖励。冻结的 credits 已退回余额，其中这笔奖励的部分已再次扣回。」/ `Your {usd} payout could not be paid: it drew on a bounty reward that had been taken back. The held credits went back to your balance, and that reward’s part of them was taken back again.`

网站的结果页和 MCP 的返回用同一套文字。

### 10.2 冷却结束通知什么时候发（O15）

只有 `failed` 的盲测会触发；`passed`、`error`、`cancelled` 不会，冷却设为 0 时也不发。每次没过关最多发一条。cron 每分钟找出冷却已经结束的 `pending`，第一次发现时写 `cooldown_over_at`，然后：

| 发送那一刻的情况 | 怎么做 |
| --- | --- |
| 悬赏 `live`、没到截止、有空余名额；用户还有次数、没有进行中的盲测、没被禁止参加；参赛是 `entered`；Ree 还符合条件 | 发，改成 `sent` |
| 悬赏 `paused`，或者没有空余名额 | 先不发；从 `cooldown_over_at` 起 24 小时内恢复就发，过了就改成 `skipped` |
| 这个人在这个悬赏里过关过、次数用完、之后又开始过盲测、参赛不是 `entered`、Ree 或账号不再符合条件、悬赏结束或取消或到了截止 | 改成 `skipped`，不再检查 |

- 冷却和次数按当时的设置算；不看余额；不保留名额，文字写明"开始时要有空余名额"。
- 加锁顺序和开始盲测一样：先 `bounty`，再这次盲测，重新检查后在同一个事务里 `notify` 并改成 `sent`。cron 重复跑或并发跑也只发一条。这一步有自己的条数和时间上限，出错不影响作答和评分。

---

## 11. 防作弊和边界情况

### 11.1 禁止参加悬赏（`bounty_ban`）

三种情况会写进去：保持公开期内主人自己转私有、暂停发布或删除（`keep_public`）；违规下架（`violation`）；一人多账号重复领奖（`multi_account`）。一个账号只有一行：已经因为 `keep_public` 写过的，再因为 `violation` 或 `multi_account` 写时改成后者；反过来不会降回 `keep_public`。写进去之后不能参加、不能开始盲测；已经 `entered` 的参赛变 `disqualified`；`pending_review` 和 `approved` 的自动驳回，理由写明。`violation` 和 `multi_account` 还让这个账号不能申请提现、不能批准新的提现，写封禁的同一个事务里拒绝还在等审核的提现申请，用到被扣回的奖励的已批准提现按失败处理；其他已批准的提现由管理员照常手动登记打款或失败（§5.4 C）；`keep_public` 不影响提现。管理员可以在用户详情里看到，也可以解除（写理由，`bounty.unban`），解除后可以再参加，也可以再提现。这些参赛在写禁止记录的事务提交之后逐个处理；cron 每分钟也扫一遍，补上中途没处理完的。Ree 删除、下架之后它的参赛也一样。

### 11.2 防作弊

- **知识要是自己的**：审核页和申诉页有查重这一步：过关快照里的来源和这个悬赏的其他参赛、和全站其他用户的 Ree 重合的，以及一次没过关之后新加、和某道题的参考答案相似的，列出来提醒。相似度检查，门槛在后台设置里设；没设门槛时不按相似度提醒，页面写「未设置阈值」。只给管理员看，不自动驳回。
- **一人多账号**：审核和提现审核时核对，结果只是提醒，由管理员决定（§5.4 B）。核对办法不写在仓库里。
- **反复试探**：次数、冷却、盲测费、不说是哪几题没过、每次换说法和顺序。
- **占着名额**：每人同一时间只能有一次进行中的盲测；名额最多保留 14 天。
- **评分被注入**：评分提示词把回答当材料；`injection = true` 的这题不通过；审核时人工再看一遍。
- **只装答案的 Ree**：领奖前要公开并发布，有介绍和至少 3 条示例问题（和发布检查一样）；审核看知识的数量、类型和是否覆盖知识点。

### 11.3 边界情况

| 情况 | 处理 |
| --- | --- |
| 只剩一个名额，两个人同时点开始 | `bounty` 行锁下先到的开始；后到的不扣费，返回 `no_slot` |
| 余额不够 | 开始时冻结失败，整个事务回滚；页面写差多少，链到充值 |
| 盲测进行中主人删除了 Ree | 后面的题拿不到 Ree，记为 `failed`（`ree_gone`），不退费（主人自己删的）；参赛变 `withdrawn` |
| 盲测进行中 Ree 被管理员下架 | 记为 `error`，退费；参赛变 `disqualified` |
| 盲测进行中悬赏被暂停、结束或取消 | 已经开始的跑完；取消时还在 `queued` 的变 `cancelled`，退费 |
| 截止时还有盲测在跑 | 跑完，过关的照常审核和发奖 |
| 过关后、审核前改了知识 | 审核页提示"过关之后知识被改过"，由管理员决定 |
| 过关后、审核前删除了 Ree | 自动驳回，放回名额 |
| 过关时 Ree 是私有的，14 天没公开 | 自动驳回，放回名额，发 `bounty_rejected`（理由"没有在期限内公开并发布"） |
| 发奖时预算不够（例如管理员改小了名额） | 不发；后台提示先加名额或提高预算 |
| 有人报名后改悬赏 | 只允许 Q24 列的改法，其他改动服务端拒绝；公告改动保留记录，页面显示"于 … 更新" |
| 拿过奖励的 Ree 在保持公开期内转私有、暂停发布、删除 | 网站弹警告，确认后执行并写 `bounty_ban`（`keep_public`），`keep_public_broken_at` 记时间；MCP 拒绝（O11）；奖励不追回 |
| 保持公开期过后 | 随便改，没有后果 |
| 管理员下架拿过奖励的 Ree | 不受保持公开期限制，按理由类别处理（§5.4 A） |
| 账号被停用 | 进行中的盲测跑完；不发奖；`pending_review` 和 `approved` 的在停用的同一个事务里自动驳回（按悬赏 → Ree → 参赛加锁），放回名额，发 `bounty_rejected`（理由 `account_disabled`） |
| 评分模型长时间不可用 | 超过 6 小时记为 `error`，退费 |
| 改判过关但名额满了 | 先加一个名额（§4） |
| 拿过奖励的人想用另一个 Ree 参加同一个悬赏 | 不行：每人每个悬赏最多拿一次 |

---

## 12. 分期

每一期是一个合进 `rebuild` 的 PR，先合并最新的 `rebuild`，带测试，typecheck、单元测试和整套集成测试（`./scripts/test-integration.sh`，跑在 re0-dev 的临时库上）都要过。测试里不调用真实的模型和付款，模型用现有的假模型。页面要逐个状态对照设计稿（宽 1440 和 390、中英文），用 `preview_start` 起服务，`scripts/dev/guard.cjs` 要加载。每一期由协调会话审查，CI 通过后合并。

| 期 | 内容 | 测试 |
| --- | --- | --- |
| **1. 数据和账本** | 迁移（§6）；`lib/domain/bounty.ts`；`credits.ts` 的 hold kind、reasons、`bounty_funded`、`clawBackGrant`；`NOTICE_KINDS` 和筛选组；`CALL_PURPOSES`；`retrieve` 的 `sources` 和快照；`payout-funding` 的 `bounty` 来源。没有页面 | 单元：状态转换、资格、过关判断、名额、冷却、得分。集成：迁移在空库和现有数据上都能跑；hold → settle / release 的账本成对；奖励 grant 可以马上提现；`bounty_funded` 经过查询费后还在；扣回只动那一笔 grant，退回来的也扣回；奖励只发一次；盲测费算进「花了多少」；快照排除之后加的、改过正文的、暂停的知识，改名的留着 |
| **2. 后台出题和发布** | `/admin/bounties` 列表、新建 / 编辑（`admin-list`、`admin-edit`）、「生成改写」、发布检查、暂停、继续、结束、取消、首页推荐、悬赏设置（预算上限、默认值、条款确认）；`console-shell` 去掉 `soon` | 集成：发布检查（题数、拒答题个数、参考答案、标准、预算上限、条款）；有人报名后的锁定规则；预算上限的并发；`revision` 冲突；审计不含题目原文。页面对照 |
| **3. 盲测 runner** | 开始盲测的服务；`/api/cron/bounties`：认领、作答、评分（两次取多数、拒答题）、结束、出错退费、6 小时超时、截止、14 天名额到期；后台试跑 | 集成（假模型）：名额并发（只剩一个时两个人同时开始）；没过关、出错只放一次名额；一人一次进行中；冷却和次数；快照之后改知识不影响这一次；评分不一致时评第三次；注入的回答不通过；cron 重复执行不会多扣、多放；日志里没有题目 |
| **4. 公开页** | `/bounties`、`/bounties/[slug]` 的全部 20 个状态、参加框、参赛卡、`/legal/bounties`；kit 里加悬赏卡、学科标签、步骤条、得分块；换掉"即将上线" | 集成：公开接口、RSC payload 里没有题目；资格的每种情况；`fee_changed`。页面对照（20 个状态 × 2 宽度 × 2 语言） |
| **5. 审核、申诉、发放** | `/admin/bounties/review`、`appeals`、`payouts` 的全部状态；发奖；14 天和 7 天的时限；申诉的三种结果和加名额；`bounty_ban`；保持公开期的检查（`rees.ts`、`mcp-rees.ts`）和警告框；下架框的理由类别和扣回；重复领奖的扣回；申诉改判和唯一约束冲突时的拒绝（§4）；发奖时重新检查 Ree 公开、发布 | 集成：一人一次奖励；发奖检查预算；驳回、改判、加名额的名额数；保持公开期内转私有、暂停发布、删除写 `bounty_ban`，MCP 被拒；违规下架时拒绝等审核的提现、用到这笔奖励的已批准提现按失败处理、只扣回剩下的、其他理由不扣回；已经打款的不受影响 |
| **6. 我的悬赏、提示和通知** | 「我的悬赏」标签；Ree 卡标记；知识库、设置、试问的提示和右栏卡；通知文字和「悬赏」筛选；冷却结束通知（§10.2）；余额页和账单；首页推荐；价格页 | 集成：§10.2 表里每种情况各一个；重复和并发只发一条；暂停或没有名额时 24 小时内恢复才发；和开始盲测同时发生不会死锁。页面对照 |
| **7. MCP** | 五个工具、`docs/mcp.md` | 集成：`max_cost`、错误码、返回里没有题目、操作记录 |

第 4 期和第 5 期可以同时做，都要等第 3 期合并。两期的文件大多不重叠，但都会改 `i18n/pages/bounties.ts` 和 `lib/services/bounties.ts`：后合并的那一期先合并最新的 `rebuild`，再解决冲突。第 6、7 期在第 5 期之后。上线前的关卡：O1 的条款确认，以及在 `docs/acceptance/` 里（和 `prototype-parity.md` 放在一起）补一份悬赏的验收清单。

---

## 13. 不做的事

- 不公开题目、参考答案、任何一次盲测的回答和评分理由，结束后也不公开。
- 不排名，不做排行榜。
- 不让普通用户发布或出资；不做关注（O5）；不做转让。
- 不自动发奖：每一笔都要管理员确认和批准。
- 已经提现、换成 Pack、在 re0 里花掉的奖励不追回。
- 盲测不影响 Ree 的回答数、统计和排名。
- 不复活比赛、频道绑定、题目帖。

---

## 附录 A. 文案

页面上的文字（列表、详情页的 12 条规则、参加框、参赛卡的 14 种状态、后台的提示）**以设计稿第 47 版为准**（悬赏条款除外：2026-12-08 定稿成 12 条，见 §7.1 和 O1），逐字搬进 `i18n/pages/bounties.ts`，不在这里重复。设计稿里写死的数字（200 credits、3 次、6 小时、90 天、8 道题、日期）都换成这个悬赏自己的值。公开规则里不写评分门槛的数字（Q2）。

## 附录 B. 拍板记录

**2026-11-29（Q1–Q12）**：Q1 没过只显示得分和通过题数；Q2 准确度 ≥ 7、出处 ≥ 6，评两次、不一致评第三次，可按悬赏调整；Q3 系统出错退费、不算次数；Q4 见 Q16；Q5 赠送的 credits 可以付盲测费；Q6 一个 Ree 同时只参加一个，拿过奖励的不能再参加；Q7 领奖后提前转私有或删除不追回，以后不能参加；Q8 奖励到账就能提现；Q9 见 Q14；Q10 条款要确认（怎么上线见 O1）；Q11 见 Q19；Q12 每题 1–3 个改写，可以让模型起草。

**2026-11-29（Q13–Q24，第 17 版设计稿和上一版文档的 12 处出入）**：Q13 每次盲测开始时拍快照；Q14 开始时占名额，没过关放回，去掉 `passed_no_slot`；Q15 只按名额，奖励池 = 奖励 × 名额；Q16 发奖前不要求 KYC；Q17 报名时可以私有，领奖前公开并发布，之后保持 90 天；Q18 悬赏页列获奖的 Ree；Q19 盲测费 200、每人 3 次、间隔 6 小时；Q20 驳回要写理由，这个 Ree 不能再参加这个悬赏；Q21 14 天内申诉一次；Q22 7 天内审核；Q23 每次随机选说法、打乱顺序；Q24 有人报名后的锁定和只能加不能减。补充：申诉改判时名额满了，先加一个名额再改判。

**2026-11-30**：U29 管理员下架拿过奖励的 Ree，违规扣回还没提现的，其他理由不扣回；D2 规则和条款写上这条；D3 违规的账号以后不能参加，奖励在还没打款的提现申请里时先拒绝申请再扣回；D5 保留冷却结束通知（发送条件见 O15）。

**2026-12-07**：不做转让；MCP 的操作不需要主人确认；悬赏由 re0 出资。O1–O18（§0.1）全部按本文写的结果做。

**2026-12-08**：`violation` 或 `multi_account` 封禁期间账号不能申请提现，也不能批准新的提现；写封禁时只拒绝还在等审核的提现申请，credits 退回余额；已经批准的留给管理员手动登记打款或失败（转账可能已经发出），用到被扣回的奖励的除外，那种按失败处理、不能登记打款；解除后恢复（§5.4 C）。扣回的奖励回到悬赏的预算（按参赛重算 `awarded_credits`，名额不放回，§5.3）。悬赏条款定稿成 12 条（违规那条写明换成 Pack 的不追；最后一条只承诺记下参加时同意的版本、修改前公告），只剩后台确认（O1）。
