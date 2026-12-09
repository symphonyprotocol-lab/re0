import type { Shape } from '@/i18n/format';
export const zh = {
  title: '生成调用', lede: '每次调用模型的记录：用途、花费、耗时。',
  note: '统计包含每次供应商请求与重试。费用为供应商成本，不是用户扣除的积分。历史费用可按当前单价补算并标注估算，缺少的身份、状态或费用仍显示为未知。',
  search: '搜用户或请求 ID', allModels: '全部', model: '模型', audience: '人群', purpose: '用途',
  audiences: { all: '全部', free: '免费用户', plan: 'Plan 用户', unknown: '未知 / 后台测试' },
  purposes: { all: '全部', answer: '回答', retrieval: '检索', verify: '核对', synthesis: '圆桌综合', suggestions: '示例问题', video_answer: '视频示例回答', video_script: '视频脚本', probe: '连通测试', moderation: '公开问答审核', post_answer: '帖子回答', ai_answer: 'AI 通用回答', image_text: '帖子图片识别', bounty_answer: '悬赏盲测 · 作答', bounty_grade: '悬赏盲测 · 评分', bounty_variant: '悬赏 · 生成改写', self_test_questions: '发布自测 · 出题', self_test_answer: '发布自测 · 作答', self_test_grade: '发布自测 · 评分', other: '其他' },
  statuses: { all: '全部', succeeded: '成功', failed: '失败', aborted: '中止', unknown: '未知（历史记录）' },
  basis: { provider_reported: '供应商返回', configured_rate: '配置单价', gateway_catalog: 'AI Gateway 报价', historical_estimate: '历史估算', estimated: '估算', unresolved: '未知' },
  cards: { calls: '调用', succeeded: '成功', failed: '失败 / 中止', tokens: '输入 / 输出 token', cost: '已知成本', estimated: '估算成本', unpriced: '没定价的调用', latency: '平均耗时' },
  groupTitle: '按模型和人群', records: '调用明细', config: '配置', user: '用户', status: '状态', time: '开始', duration: '耗时', input: '输入 token', output: '输出 token', inOut: '输入 / 输出', cost: '本次费用（USD）', costColumn: '成本', basisLabel: '计价依据', details: '详情',
  costHigh: '成本从高到低', costLow: '成本从低到高',
  priceUnknown: '费用未知', historicalPriceMissing: '历史记录未保存费用', priceMissing: '缺少价格或完整用量',
  detail: { title: '生成调用详情', back: '返回调用列表', record: '调用信息', usage: '用量与费用', id: '记录 ID', time: '开始时间', endpoint: '服务地址', requestId: '供应商请求 ID', error: '错误类别', inputPrice: '每个输入 token（USD）', outputPrice: '每个输出 token（USD）', source: '单价来源 · 版本', unknown: '未知', noUsage: '此记录没有完整的用量信息，无法确认全部 Token 消耗。', backfillNote: '本条费用按已记录的 Token 用量及补算时的模型当前单价估算，并非历史实际扣费；用户积分不受影响。', snapshot: '单价按请求时保存，之后修改价格不会重算历史费用。供应商实际费用可能包含缓存等折扣。', private: '这里没有问题和回答的内容，系统不在调用记录里保存。' },
};
export const en: Shape<typeof zh> = {
  title: 'Generation calls', lede: 'Every model call: purpose, cost, duration.',
  note: 'Counts include individual provider attempts and retries. Costs are supplier costs, separate from customer credits. Historical costs backfilled at current prices are labelled as estimates; missing identity, status or costs remain unknown.',
  search: 'Search user or request ID', allModels: 'All', model: 'Model', audience: 'Audience', purpose: 'Purpose',
  audiences: { all: 'All', free: 'Free users', plan: 'Plan users', unknown: 'Unknown / admin tests' },
  purposes: { all: 'All', answer: 'Answer', retrieval: 'Retrieval', verify: 'Check', synthesis: 'Round-table synthesis', suggestions: 'Example questions', video_answer: 'Video example answer', video_script: 'Video script', probe: 'Connection test', moderation: 'Public answer review', post_answer: 'Post answer', ai_answer: 'AI general answer', image_text: 'Post image reading', bounty_answer: 'Bounty run · answer', bounty_grade: 'Bounty run · grading', bounty_variant: 'Bounty · rewordings', self_test_questions: 'Self-test · questions', self_test_answer: 'Self-test · answers', self_test_grade: 'Self-test · grading', other: 'Other' },
  statuses: { all: 'All', succeeded: 'Succeeded', failed: 'Failed', aborted: 'Aborted', unknown: 'Unknown (historical)' },
  basis: { provider_reported: 'Provider reported', configured_rate: 'Configured rate', gateway_catalog: 'AI Gateway quote', historical_estimate: 'Historical estimate', estimated: 'Estimate', unresolved: 'Unknown' },
  cards: { calls: 'Calls', succeeded: 'Succeeded', failed: 'Failed / aborted', tokens: 'Input / output tokens', cost: 'Known cost', estimated: 'Estimated cost', unpriced: 'Unpriced calls', latency: 'Average duration' },
  groupTitle: 'By model and audience', records: 'Call records', config: 'Configuration', user: 'User', status: 'Status', time: 'Started', duration: 'Duration', input: 'Input tokens', output: 'Output tokens', inOut: 'Input / output', cost: 'Cost (USD)', costColumn: 'Cost', basisLabel: 'Basis', details: 'Details',
  costHigh: 'Cost, high to low', costLow: 'Cost, low to high',
  priceUnknown: 'Cost unknown', historicalPriceMissing: 'No historical cost recorded', priceMissing: 'Price or complete usage missing',
  detail: { title: 'Generation call details', back: 'Back to calls', record: 'Request', usage: 'Usage and cost', id: 'Record ID', time: 'Started', endpoint: 'Endpoint', requestId: 'Provider request ID', error: 'Error category', inputPrice: 'USD per input token', outputPrice: 'USD per output token', source: 'Price source · revision', unknown: 'Unknown', noUsage: 'This record has incomplete usage; total token consumption is unknown.', backfillNote: 'This cost is estimated from recorded tokens and the model prices at backfill time, not the historical bill. Customer credits are unchanged.', snapshot: 'Unit prices are saved per attempt. Later changes do not recalculate historical costs. Provider-reported costs may include cache discounts.', private: 'There’s no question or answer text here. Call records don’t store it.' },
};
