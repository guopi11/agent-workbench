---
title: 创作助手 · LangGraph 编排与系统提示词
type: module
summary: agent ⇄ tools 两节点图：人在回路 interrupt、重复调用拦截、步数与上下文限制、PostgresSaver 检查点，以及系统提示词的内容和理由
files:
  - server/agent/recreate/graph.ts
  - server/agent/recreate/prompts.ts
tables: [RecreateProject]
env: [AGENT_ENABLED, OLLAMA_BASE_URL, OLLAMA_MODEL, OLLAMA_NUM_CTX, OLLAMA_THINK, DATABASE_URL]
keywords: [创作助手, LangGraph, StateGraph, interrupt, 人在回路, human-in-the-loop, PostgresSaver, 检查点, checkpoint, langgraph schema, 重复调用, REPEAT_LIMIT, MAX_AGENT_STEPS, 步数上限, 系统提示词, prompts, drama-agent, thread_id, Command resume, trimContext, 上下文裁剪, creative]
related: [recreate/assistant-tools.md, recreate/assistant-runner.md, recreate/assistant-interactions.md, platform/llm.md, copilot/chat-runtime.md]
owner: 集成
updated: 2026-12-22
---

# 创作助手 · LangGraph 编排与系统提示词

## 职责与边界
- 把“模型想调哪些工具”变成“按规则逐个执行，需要用户参与时暂停”。替代原版外部的 `drama-agent` 服务（原版经签名的 Open API 回调 manager，这里图、工具和画布在同一个进程里）。
- 不做：启动和取消运行、写事件流、落消息（[运行管理](assistant-runner.md)）；工具本身（[工具集](assistant-tools.md)）；LLM 的创建（`createChatModel('creative')`，见 [LLM 封装](../platform/llm.md)，温度 0.7，实测 0.2 时小模型会把同一条文案原样再写一遍）。

## 图的结构
```
START → agent ──有工具调用──► tools ──(steps < 12)──► agent …… ──无工具调用──► END
                                   └──(steps ≥ 12)──► END
```
- 状态：`messages`（LangGraph 的 `MessagesAnnotation`）、`steps`（`agent` 节点每执行一次 +1）、`repeatHits`（本次被拦下的重复调用数）。
- `thread_id` = `AssistantThread.id`。检查点用 `PostgresSaver`，放在**独立的 `langgraph` schema**，首次使用时 `CREATE SCHEMA IF NOT EXISTS langgraph` + `setup()` 建表。不放在 `public` 是为了不和 Prisma 迁移冲突。它直接用 `DATABASE_URL`（运行时配置 `databaseUrl`）开 `pg` 连接，不走 Prisma。
- 图在进程内只编译一次（缓存在 `globalThis.__recreateGraph`，热重载也保留）；初始化失败会清掉缓存，下次调用重试。
- 服务重启后仍可恢复：被 `interrupt` 暂停的运行、失败后按“重试”继续，都依赖检查点而不是内存。

## agent 节点
1. 取运行时塞进 `config.configurable.recreate` 的上下文（用户、项目、线程、`emit`、`addBlock`、`systemPrompt`）。
2. 只带**最近 40 条**消息（`CONTEXT_MESSAGES`），并且截断点必须落在用户消息上（否则工具结果找不到对应调用）。**边界情况**：如果最近 40 条里一条用户消息都没有（单次运行里工具调用特别多时可能出现），`trimContext` 返回空数组，模型只收到系统提示词，看不到用户的请求。
3. `bindTools(recreateTools)` 后调用模型；给没有 `id` 的工具调用补一个 `call_<时间>_<序号>`（本地模型偶尔不给）。
4. `repeatHits ≥ 2` 时**不绑定任何工具**，并在系统提示词末尾追加“你刚才反复发出了参数完全相同的工具调用…直接用一两句话告诉用户已完成什么、没做成什么”，让运行靠文字回复收尾。

## tools 节点
**第一步：需要用户参与的调用先统一暂停。** 本批工具调用里只要有 `ask_user`（提问）或 `CONFIRM_TOOLS`（`delete_nodes`、`unlink_node`），就在**任何一个工具执行之前**调用 `interrupt(payload)`：
- `payload.kind`：批里有提问为 `ask_user`，否则 `confirm`；`items` 里每项带 `toolCallId`；提问项带 `questions`，确认项带 `toolName`、`arguments` 和 `preview`（影响对象的名称、类型、缩略图，由 `previewConfirm` 现读画布生成）。
- 用户提交后以 `Command({ resume: decisions })` 恢复，**tools 节点从头重跑**，`interrupt()` 这次直接返回用户的决定。所以事件（`TOOL_CALL_*`）都发在 `interrupt` 之后，不会因为重跑而重复。
- 同一批里不需要确认的工具（比如读画布）也要等用户确认后才执行，因为暂停发生在执行之前。

**第二步：逐个顺序执行**（画布操作有先后依赖，不并行）。每个调用发 `TOOL_CALL_START / ARGS / END`，执行后发 `TOOL_CALL_RESULT { status, summary, durationMs }`，并通过 `addBlock` 追加一个 `tool` 块让 runner 落库。结果状态：

| status | 条件 | 返回给模型的内容 |
|---|---|---|
| `completed` | 工具返回 JSON 且不是 `ok: false` | 工具原始返回（超过 5000 字符截断） |
| `failed` | 抛异常，或返回里 `ok === false`，或工具不存在 | `{ ok: false, error }`；异常取 `statusMessage` 优先于 `message` |
| `rejected` | 确认类工具没有被明确批准（拒绝，**或决定里根本没有这一项**） | `{ ok: false, rejected: true, note }`，`note` 默认是“用户拒绝了这个操作，不要再次尝试，询问用户想怎么调整” |

- `ask_user` 的结果是 `{ answers, note }`，answers 按问题 ID 组织；没有答案给 `{}`。

**重复调用拦截。** 本地小模型有时无视错误，一字不差地重发同一个调用：
- 签名 = 工具名 + 参数（键名排序后序列化）。本次运行（最近一条用户消息之后）里已经发出过的写操作，再次出现就**不执行**，返回 `{ ok: false, skipped: true, error: '这个调用与本轮之前的一次完全相同…' }`，状态 `failed`，摘要 `<标签>（重复调用，已跳过）`，`repeatHits + 1`。
- 只读工具（`get_canvas_overview`、`get_node_details`、`list_personal_assets`、`search_person_assets`、`list_models`）**不拦**，因为画布改动后重新读取是正常的。`ask_user` 和确认类工具也不参与。**`update_task_plan` 和 `submit_generation` 都在被拦之列**：同样的参数重复提交生成不会二次扣费。
- `repeatHits` 到 2 后，下一次 agent 节点进入“只输出文字”模式（见上），运行随之结束。
- 判断“同一批里的重复”也生效：签名在执行过程中就加入集合。

**步数限制。** `MAX_AGENT_STEPS = 12`（agent 节点调用次数）。tools 之后若 `steps ≥ 12` 直接 `END`；runner 看到后给用户加一条提示“已达到单次 12 步的上限，可以发「继续」让我接着做”。LangGraph 自身的 `recursionLimit` 在 runner 里设为 60，是兜底。

## 系统提示词（`prompts.ts`）
每次运行开始时由 runner 构造**一次**，之后不更新。内容分块：
- 角色与语气（中文、简洁）；
- 当前项目：项目名、短剧（名称、编码、题材、剧情简介）、画布版本和各类节点数量、用户正打开的生成面板、用户选中的节点。**这些是运行开始时的快照**，工具改了画布以后数字不会变，所以规则 1 要求操作具体节点前先 `get_canvas_overview`；
- 画布概念（文案 / 素材组 / 草稿 / 结果）；
- 9 条工作规则，其中几条是针对本地小模型的实测问题定下的：
  - **规则 1**：不要编造 nodeId，用户 @ 引用的节点 ID 已经写在用户消息里；
  - **规则 3.1**：要多条文案时每条换角度，且“写 N 条就新建 N 条，已有的不算，也不要改它们”——否则模型会去改旧文案凑数；
  - **规则 4**：只有用户明确要求生成才 `submit_generation`，因为它扣积分；
  - **规则 5**：删除、断开会弹确认卡，被拒绝后不要再试；
  - **规则 9**：总结只能写工具真正返回 `ok = true` 的节点，用户要 N 条就必须看到 N 次成功创建，否则如实说“只完成了 X 条”——针对模型少建了还声称完成的问题；
- 技能：用户选了技能时追加 `# 本次使用的技能` + 该技能的 `instruction`（来自 `AssistantSkill`，见 [工具集](assistant-tools.md)）。

`uiContext.openComposer`（用户打开着的生成面板）提示词里支持，但**当前前端只发 `selectedNodeIds`，从不发 `openComposer`**。用户在消息里 @ 引用的节点不在系统提示词里，而是 runner 追加在用户消息后面（`[用户引用的画布节点]`）。

## 与原版的差异
- 原版助手是独立服务 `drama-agent`，manager 通过 HMAC 签名的 Open API 与它互相调用，工具效果记录在 `RecreateAgentEffect`（幂等、可重放）；这里图和工具同进程，幂等靠“重复调用拦截”和 `clientMessageId`。
- 原版的消息块、卡片、计划卡由外部服务的事件定义；这里自行投影，见 [运行管理](assistant-runner.md)。

## 测试
- `scripts/real-eval.ts`：真实模型评测（29 项），覆盖写文案、数量、重复、确认卡、拒绝等；需要本地模型。
- `scripts/e2e-extra.ts`：需要假模型（`node verify/swap-llm.mjs fake`），验证确认卡、重复提交、取消、断线续传。
- `scripts/smoke-test.ts`：`SKIP_LLM=1` 跳过模型部分。

## 排查
- 助手“不动手”只回复文字 → 看 `AssistantMessage.blocks` 里有没有 `tool` 块；没有说明模型没调用工具（或上下文被裁成了空，见上）。
- 助手说完成了但画布没变 → 看 `tool` 块的 `status`：`failed` / `rejected` 的摘要里有原因；`CanvasChange` 里 `source = 'agent'` 才是真正执行了的。
- 工具块显示“（重复调用，已跳过）” → 触发了重复拦截；让用户换个说法或把需求拆小。
- 运行停在“已达到单次 12 步的上限” → 一次想做的事太多，让用户发「继续」。
- 卡片提交后没反应 → 看 `AssistantRun` 里恢复运行（`parentRunId` 指向暂停的那次）的状态和日志 `[recreate] run failed`。
- 日志 `ECONNREFUSED` / `fetch failed` → 本地模型没起，runner 会把它翻译成“本地模型服务暂不可用，请检查 Ollama 后重试”。
- 首次使用助手很慢或报错 → `getRecreateGraph` 在建 `langgraph` schema 和检查点表；账号需要建表权限。
