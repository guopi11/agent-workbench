---
title: 数据分析助手 · 对话运行与编排
type: module
summary: 一轮对话的全流程（幂等、会话锁、LangGraph 规划循环、防编造、落库、追问、审计）、系统提示词和用户画像
files:
  - server/agent/copilot/chat-service.ts
  - server/agent/copilot/graph.ts
  - server/agent/copilot/prompts.ts
  - server/agent/copilot/profile.ts
tables: [AiConversation, AiMessage, AiRunAudit, AdDailyReport, User, OptimizerGroup]
env: [OLLAMA_BASE_URL, OLLAMA_MODEL, OLLAMA_FAST_MODEL, OLLAMA_THINK, OLLAMA_NUM_CTX, AGENT_ENABLED]
keywords: [数据分析助手, Copilot, LangGraph, StateGraph, AiAgentOrchestrator, 规划循环, 防编造, grounding, retract, 运行锁, 取消, 幂等, clientRequestId, 记忆压缩, 追问建议, 系统提示词, 用户画像, 预算, 超时, 审计]
related: [copilot/tools-and-report-query.md, copilot/preview-and-export.md, copilot/copilot-api.md, copilot/copilot-page.md, platform/llm.md, data/tables-copilot-conversations.md]
owner: 集成
updated: 2026-12-22
---

# 数据分析助手 · 对话运行与编排

## 职责与边界
- 把一次用户提问变成：校验与互斥 → 取上下文 → LangGraph 流式执行 → 事件转 SSE → 落库 → 追问建议 → 审计。
- 对应原版 `AiAgentController#chat` 加 `AiAgentOrchestrator` 的外围（原版约 8000 行手写循环，这里是一张三节点的图）。
- 不做：具体取数（见 [工具与报表查询](tools-and-report-query.md)）、数据卡片与预览令牌（见 [预览与导出](preview-and-export.md)）、模型参数（见 [LLM 封装](../platform/llm.md)）。
- 上游：`POST /api/ai/agent/chat` 调 `runCopilotChat`；`cancel` 接口调 `requestCancel`；`followup/refresh` 调 `generateFollowUps`。见 [接口组](copilot-api.md)。

## 文件地图
| 文件 | 职责 |
|---|---|
| `server/agent/copilot/chat-service.ts` | `runCopilotChat`（一轮对话全流程）、`requestCancel`、`generateFollowUps`、历史装载与记忆压缩、grounding 审计 |
| `server/agent/copilot/graph.ts` | `copilotGraph`（agent → tools → agent … → finalize）、预算常量、防编造节点逻辑 |
| `server/agent/copilot/prompts.ts` | `buildSystemPrompt(profile)`、追问提示词、记忆压缩提示词、`TITLE_MAX` |
| `server/agent/copilot/profile.ts` | `loadUserProfile`：区分投放者与观察者，投放者带近 7 天个人与同组基准，Redis 缓存 12 小时 |

## 核心流程（`runCopilotChat`）
1. **幂等**：带了 `clientRequestId` 时 `SET agent:copilot:req:<用户>:<id> NX EX 600`。已存在发 `error`（`code: 'duplicate'`）并结束。
2. **会话**：传了 `conversationId` 就必须属于本人且未删除，否则 `error`「会话不存在或无权访问」；没传就新建，标题取消息前 30 个字。
3. **会话互斥**：`SET agent:copilot:run-guard:<会话> <runId> NX EX 600`。抢不到发 `error`（`code: 'busy'`）。
4. 起一个 `AbortController`；每秒查一次 Redis 取消标记；再叠加 5 分钟总预算 `AbortSignal.timeout`（`AbortSignal.any` 合并）。
5. 先写用户消息（`AiMessage`），再取画像、生成系统提示词、装载历史，发 `meta`（`conversationId`、`runId`、模型名）和 `progressPlan`（固定三步：理解问题、查询数据、分析并作答）。
6. **流式执行**：`copilotGraph.streamEvents`（`recursionLimit: 30`），只处理 `agent` 和 `finalize` 两个节点的模型输出：
   - 思考内容：块里的 `additional_kwargs.reasoning_content`，以及正文里的 `<think>…</think>`，都发 `reasoning`。
   - 正文：发 `token`，同时按模型调用累计这一轮的文字。
   - 一次模型调用结束时：如果这一轮**带了工具调用**，先前流出去的文字其实是「规划说明」，发 `retract` 让前端撤回，文字并入 `reasoning`；如果没有工具调用，这一轮的文字就是最终回答。
7. 流结束后 `stripThink` 清理；回答为空时用兜底文案（有数据卡片：「数据已整理在下方卡片中。模型没有生成文字结论，建议把问题拆细后重问。」；没有：「抱歉，这次没有得到有效回答，请换个问法再试。」）。
8. 异常分类：用户停止 → `cancelled`；超过 5 分钟 → `timeout`；其他 → `error`。非取消的情况发 `error` 事件。`finally` 里清定时器、从 `activeRuns` 移除、**释放会话锁**。
9. **落库**（停止和失败也存，便于回看）：`AiMessage`（助手）含 `content`、`reasoning`、`toolTrace`、`dataCards`（去掉 `previewToken`）、`querySpecs`、`followUps`、`status`；更新会话 `updatedAt`；成功时才生成追问。依次发 `followUp`（有的话）和 `done`（`messageId`、`status`）。
10. **审计**：写 `AiRunAudit`（`runId` 唯一）；成功时做 grounding 检查，把疑似编造的数字记入 `groundingIssues`，**只记录，不改写回答**。审计写失败只打日志。
11. 异步触发记忆压缩（不等待）。

### 取消
`requestCancel(runId, userId)`：
- 本进程有这个运行且属于别人 → 403「只能停止自己的运行」。
- 写 `agent:copilot:cancel:<runId>`（600 秒），并立刻 `abort` 本进程里的运行。多实例时，持有该运行的实例每秒轮询到标记后中止。
- 运行不在本进程时**不做归属校验**，标记里只存了 userId 但轮询方不比对。`runId` 是随机 uuid，只通过发起者自己的 `meta` 事件泄露，实际风险很低。

### 历史与记忆
- 每次只带最近 12 条 `status = 'success'` 的消息（`HISTORY_MESSAGES`），助手消息截断到 2000 字。失败、停止的助手回答不进上下文，但**对应的用户提问仍在**，下一轮上下文里可能连着两条用户消息。
- 会话消息超过 12 条后，运行结束时异步压缩更早的消息（跳过最近 12 条，取更早的 30 条，每条截 400 字）：用 `intent` 用途的模型写不超过 200 字的摘要，截到 600 字，存 `agent:copilot:ctx:<会话>` 7 天，下一轮作为系统消息「更早的对话要点：…」放在历史最前。失败只打 warn。

### 追问建议 `generateFollowUps`
用 `intent` 用途 + `json: true` 让模型输出 3 条（`deep_dive` / `action` / `pivot`，`text` ≤ 16 字，`prompt` 是点击后直接发送的完整问题）。解析容忍多种形状（数组、`items`、`followUps`、单个对象、被包成字符串的 JSON），文字截断到 24 / 200 字。解析后不足 2 条或抛异常，返回固定的三条兜底追问（按国家拆开、规则诊断、和上周同期对比）。为什么 `json: true` 在这里有风险，见 [LLM 封装](../platform/llm.md)。

## 编排图（`graph.ts`）
```
START → agent ──有工具调用──→ tools ──未超预算──→ agent
          │                     └──超预算──→ finalize → END
          ├──无工具调用（最终回答）──→ END
          └──刚插入「防编造」提示──→ agent
```
| 预算 | 值 | 来源 |
|---|---|---|
| 规划步数 `MAX_STEPS` | 5 | 沿用原项目 |
| 工具调用次数 `MAX_TOOL_CALLS` | 6 | 沿用原项目 |
| 单个工具超时 | 60 秒（`TOOL_TIMEOUT_MS`） | 沿用原项目 |
| 整轮运行 | 5 分钟（`RUN_TIME_BUDGET_MS`） | 沿用原项目 |
| 单条工具结果喂给模型的字符数 | 6000，超出截断并标注「已截断」 | 本地模型上下文有限 |

- `tools` 节点并行执行同一轮的所有工具调用。超出剩余次数的调用不执行，返回「工具调用次数已达上限（这不代表数据不存在）…」让模型据实回答；找不到的工具名返回「没有名为 xxx 的工具」。
- 工具抛错时把 `{ "error": ... }` 作为工具结果回给模型，让它改参数重试或如实告知；同时发 `toolResult`（`ok: false`）。
- 工具执行后若 `toolCalls ≥ 6` 或 `steps ≥ 5`，进 `finalize`：不绑定工具、追加一条系统消息「取数预算已用完，不要再调用工具…」，只基于已有结果作答。
- 数据不进入模型上下文：工具只给模型前 15 行加 `summary`，完整数据以数据卡片展示给用户。合计一律以 `summary` 为准，提示词里也这样要求。
- 工具上下文通过 `config.configurable.copilot` 传入（用户、`emit`、卡片列表等），所以工具函数本身是无状态的。

### 防编造（本地 9B 模型的已知倾向）
第一次回答时，模型有时不取数就直接写数字。`agent` 节点里检查：本轮没有工具调用、此前没有任何业务数据类工具的结果（`queryReportData`、`getSummary`、`getTrend`、`compareByPeriod`、`compareByDimensions`、`diagnoseByRules`、`predictDramaPerformance`、`analyzeMaterialReference`、`referenceSameIpHighlights`；解析名称、查知识库不算）、还没纠正过，并且回答里有 **2 个以上「数据样」的数字**（金额、百分比、三位以上的数、两位小数；日期不算；系统提示词和已有工具结果里出现过的数字不算），就：

1. 发 `retract`（`reason: 'ungrounded'`，前端直接丢弃这段文字）、`step`（`tool: 'guard'`）、`toolResult`；
2. 丢掉这条回答，追加一条用户消息「（系统提示）你刚才没有调用任何工具就给出了数据，这些数据不可信。请先调用合适的工具查询…」；
3. 回到 `agent`。**每轮最多纠正一次**，第二次仍然这样就放行，事后靠审计的 `groundingIssues` 发现。

grounding 审计（事后）：抽取回答里的数字（≥100，或带 `%`，或带小数点），到「工具输出 + 系统提示词」里找近似值（绝对值比较，误差 ≤ 0.5% 或 0.011；百分比同时试 `v` 与 `v/100`），找不到的记录前 20 个。

## 系统提示词（`prompts.ts`）
- 本地 9B 模型指令遵循能力有限，所以规则写短写死。**日期由服务端算好直接写进提示词**（今天、昨天、前天、近 7 天、再往前 7 天、本周、上周、近 30 天），不让模型自己推算。一周从周一开始；周一当天「本周」还没有完整数据，提示词让模型改用上周并在回答里说明。时间用服务器本地时区的 `dayjs()`。
- 规则（节选）：涉及数据必须调工具；名称先 `lookupDictionary` 解析；合计以 `summary` 为准；`rowCount = 0` 如实说没有数据；**一次最多调用 3 个工具**（这是对模型的软约束，硬预算是整轮 6 次）；与数据无关的问题直接回答；明细在卡片里，正文只写结论和关键数字。
- 格式：先一句话结论，再分点依据，最后 1~2 条建议；金额美元 2 位小数；Markdown，表格 ≤ 10 行。
- 术语表：消耗、收入、ROI、CPI、CTR 的口径，以及渠道代码（tt / fb / gg / snap）。
- 报表数据截至昨天，用户没说时间默认「昨天」。

## 用户画像（`profile.ts`）
| 角色 | 画像 |
|---|---|
| `optimizer` 且有 `optimizerCode` | 昵称、缩写、分组名；近 7 天（到昨天）个人消耗与 ROI；同组「人均消耗」和同组 ROI（SQL 聚合 `AdDailyReport`）；提示词里写明「问我的时按缩写过滤」「只能看本组数据」，并要求评价表现时给同组对比 |
| 其他（观察者、管理员、设计师） | 只有昵称，提示词写「可查看全部数据，不要按个人名字过滤」 |

- Redis 缓存 `agent:copilot:profile:<用户>` 12 小时。**缓存不随数据变化失效**：重新 seed 之后，提示词里的个人数字最多滞后 12 小时。
- 同组人均 = 同组总消耗 ÷ 近 7 天有数据的优化师数；没有分组的用户同组数据为 0。

## 数据
| 表 | 读 / 写 | 说明 |
|---|---|---|
| `AiConversation` | 读写 | 新建、更新 `updatedAt` |
| `AiMessage` | 读写 | 用户消息（运行开始即写）、助手消息（运行结束写） |
| `AiRunAudit` | 写 | 每轮一条，`runId` 唯一 |
| `AdDailyReport`、`User`、`OptimizerGroup` | 读 | 画像聚合 |

详见 [会话与审计表](../data/tables-copilot-conversations.md)。

## 配置
| 环境变量 | 默认值 | 作用 |
|---|---|---|
| `AGENT_ENABLED` | `true` | 设为 `false` 时 `chat` 接口直接发 `error`「AI 助手暂未开启」 |
| `OLLAMA_*` | 见 [LLM 封装](../platform/llm.md) | 模型、思考、上下文长度 |

代码里的常量（不可配置）：历史条数 12、运行锁 600 秒、幂等标记 600 秒、取消标记 600 秒、记忆 7 天、画像 12 小时、总预算 5 分钟。

## 错误与文案
| 场景 | 事件 | 文案 |
|---|---|---|
| 开关关闭 | `error` | AI 助手暂未开启 |
| 重复提交 | `error`，`code: duplicate` | 该消息已提交，请勿重复发送 |
| 会话不属于你 | `error` | 会话不存在或无权访问 |
| 同会话已有运行 | `error`，`code: busy` | 上一个问题还在回答中，请等待或先停止 |
| 超过 5 分钟 | `error` | 本轮分析超时，已停止。请缩小时间范围或拆分问题后重试 |
| 模型服务连不上 | `error` | AI 服务暂时不可用：本地模型服务未启动（请检查 Ollama 容器） |
| 模型没下载 | `error` | AI 服务暂时不可用：模型尚未下载完成，请稍后重试 |
| 其他异常 | `error` | AI 服务暂时不可用：<原始信息前 200 字>；`chat.post.ts` 兜底为「服务异常，请稍后重试」 |
| 工具超过 60 秒 | `toolResult`（`ok: false`） | <工具名> 执行超过 60 秒，已放弃；请缩小时间范围或筛选条件后重试 |
| 用户停止 | 不发 `error`，`done.status = cancelled` | 前端显示「已停止生成」 |

## 规则与约束
- 同一会话同一时间只有一个运行，**锁在流结束时就释放，早于追问生成和助手消息落库**。多标签页同时操作同一会话时，后一个运行可能读不到前一个还没落库的回答。
- 浏览器断开**不取消**运行，结果照常落库。要停止必须调 `cancel`。
- 用户消息先于运行写入，所以失败的一轮在历史里会只剩一条没有回答的用户消息和一条 `status = error` 的助手消息。
- `AiRunAudit.toolCalls` 与 `steps` 目前都等于工具轨迹条数，是同一个值。
- 极端情况：纠正后模型第二次的最终回答为空时，`answer` 变量还保留着被撤回的那段文字，会被落库。

## 与原版的差异
- 手写循环改成 LangGraph `StateGraph`（agent → tools → agent）；预算常量沿用。
- 语义路由与 `fastPlanner` **未迁移**：原版工具 19 个、网关有延迟才需要；这里 12 个工具全量下发，一次规划够用。
- 规划文字泄漏：原版用正则过滤，这里用 `retract` 事件。
- 日期：直接写进提示词。
- grounding：保持原来的 audit 模式，只记录不改写。
- 取消：原版进程内；这里加了 Redis 标记，多实例也生效。
- 模型：原版经商业网关，这里本地 Qwen。

## 测试
- `npm run smoke`（`scripts/smoke-test.ts`）：对话 SSE、数据卡片、预览、导出、预览令牌归属、反馈、历史。`SKIP_LLM=1` 跳过要模型的用例。
- `npx tsx scripts/real-eval.ts`：真实模型评测，检查调用了哪些工具、参数、回答与库一致、grounding 疑点（README 记录 Qwen3.5-9B 29/29）。
- `npx tsx scripts/e2e-extra.ts`：对比归因、知识库、保存的回答不含规划文字。
- `scripts/verify-db.ts`：不依赖 Redis / Ollama，直接验证 `runReportQuery`（只执行了 init 迁移，见 [数据库总览](../data/database-overview.md) 的说明）。

## 排查
- 一直提示「上一个问题还在回答中」→ 上次运行没正常结束（进程被杀），锁要 600 秒才过期；确认没有在跑的请求后删 `agent:copilot:run-guard:<会话id>`。
- 回答里的数字和卡片对不上 → 先看 `AiRunAudit.groundingIssues`；合计数以 `summary` 为准，模型自己加总会错。
- 回答里没有任何工具步骤、直接给了数字 → 模型两次都没取数，防编造只纠正一次；看审计里的 `groundingIssues`，并检查系统提示词里的规则有没有被改动。
- 每轮都超时 → 看 `toolResult` 里哪个工具慢（60 秒上限）；`AiRunAudit.durationMs` 和 `status` 可以统计。
- 回答卡在「思考过程」很长 → 开了 `OLLAMA_THINK`，见 [LLM 封装](../platform/llm.md)。
- 重新 seed 之后新会话里出现莫名其妙的「更早的对话要点」或个人数字不对 → 种子重置自增 ID，Redis 里旧的 `agent:copilot:ctx:<会话id>`（7 天）和 `agent:copilot:profile:<用户id>`（12 小时）还在；清掉 `agent:copilot:*`，见 [种子数据](../data/seed-data.md)。
- 对话报「本地模型服务未启动」→ `GET /api/health` 的 `llm` 字段，见 [健康检查](../platform/health-check.md)。
