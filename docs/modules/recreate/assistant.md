---
title: 创作助手（LangGraph 智能体）
type: module
summary: 二创画布上的对话助手：LangGraph 图 + 18 个工具、人在回路的问题卡 / 确认卡、Redis Stream 事件流（断线续传）、运行取消 / 重试、会话与技能；含 14 个接口
files:
  - server/agent/recreate/
  - server/api/recreate/assistant/
  - app/components/recreate/AssistantPanel.vue
  - app/composables/useAssistant.ts
apis:
  - GET /api/recreate/assistant/threads/current
  - GET /api/recreate/assistant/threads
  - POST /api/recreate/assistant/threads/new
  - POST /api/recreate/assistant/threads/:/activate
  - GET /api/recreate/assistant/threads/:/messages
  - POST /api/recreate/assistant/threads/:/runs
  - GET /api/recreate/assistant/runs/:
  - GET /api/recreate/assistant/runs/:/events
  - POST /api/recreate/assistant/runs/:/cancel
  - POST /api/recreate/assistant/runs/:/retry
  - GET /api/recreate/assistant/skills
  - PUT /api/recreate/assistant/interactions/:/draft
  - POST /api/recreate/assistant/interactions/:/submit
  - POST /api/recreate/assistant/interactions/:/cancel
tables: [AssistantThread, AssistantMessage, AssistantRun, AssistantInteraction, AssistantSkill]
env: [AGENT_ENABLED, OLLAMA_BASE_URL, OLLAMA_MODEL, OLLAMA_THINK, OLLAMA_NUM_CTX]
keywords: [创作助手, 助手, drama-agent, LangGraph, 工具, interrupt, 人在回路, 问题卡, 确认卡, ask_user, 技能, skill, SSE, 事件流, Redis Stream, 断线续传, 运行, run, 线程, thread, PostgresSaver, 检查点, mentions]
related: [recreate/overview.md, recreate/canvas.md, recreate/generation.md, recreate/project-page.md, platform/sse.md, platform/llm.md, platform/auth-and-permissions.md]
owner: 集成
updated: 2026-12-23
---

# 创作助手

原版是外部 drama-agent 服务，通过 Agent OpenAPI 调 manager。这里合进同一个进程：LangGraph 编排，工具直接调用画布操作和生成服务。权限 `putin:recreate:assistant`，且只能在**本人创建的项目**里用（否则 403 `project_forbidden`）。`AGENT_ENABLED=false` 时创建运行返回 503「创作助手服务暂不可用」。

## 图与工具（`server/agent/recreate/`）
```
START → agent ──有工具调用──→ tools ──→ agent … ──无工具调用──→ END
```
- `graph.ts`：最多 `MAX_AGENT_STEPS = 12` 步；状态由 `PostgresSaver` 按 `thread_id`（= 会话 ID）持久化，重启后可恢复。
- **重复调用拦截**：本次运行里，同名同参数的写操作调用出现第 2 次就不再执行，并追加一条提示让模型直接总结（本地小模型偶尔会无视错误、原样重发）。只读工具（`get_canvas_overview`、`get_node_details`、`list_*`、`search_*`）不拦。
- **人在回路**：`tools` 节点发现本批工具里有 `ask_user` 或删除 / 断开类（`delete_nodes`、`unlink_node`，即 `CONFIRM_TOOLS`）时，先 `interrupt()` 暂停整个运行（此时一个工具都没执行），前端展示问题卡 / 确认卡；用户提交后以 `Command({ resume })` 恢复，工具节点重跑并拿到用户决定。
- 工具（`tools.ts`）：读 `get_canvas_overview`、`get_node_details`；写 `create_copy`（带重复文案检测）、`update_copy`、`create_material_group`、`add_resources`、`link_material`、`create_draft`、`set_draft_prompt`、`delete_nodes`、`unlink_node`；查 `list_personal_assets`、`search_person_assets`、`list_models`；生成 `submit_generation`（扣积分，只在用户明确要求时调用）、`retry_generation`；流程 `update_task_plan`、`ask_user`（一次最多 4 个问题）。所有画布写操作经 `applyCanvasOp`，之后发 `CUSTOM canvas.applied` 事件让前端立即补拉。
- 系统提示词（`prompts.ts`）每次运行现拼：项目名、关联短剧（含梗概）、画布计数和版本、用户正打开的生成面板、当前选中的节点，再加所选技能的 `instruction`。
- 与前贴文案能力的关系：助手自己用同一个本地模型写文案并 `create_copy`，**没有**调用素材二创的 `PRE_ROLL_TEXT` 任务；界面上另有 [「AI 写前贴」抽屉](../aivideo/canvas-preroll-drawer.md) 走后者。

## 运行（`runner.ts`）
- 发消息 `POST threads/:id/runs`：同一个 `clientMessageId` 重复提交返回同一个运行（幂等）；同一会话同时只能有一个运行，用 Redis 锁（15 分钟），冲突 409 `run_in_progress`「助手正在回复，请等待或先停止」。限流 20 次 / 分钟。
- 运行在**后台异步执行**，与 SSE 连接解耦：关页面不会中断。结果落在 `AssistantMessage.blocks`（text / thinking / tool / plan / task / interaction / notice / error，由事件投影）。
- 用户在有未处理卡片时直接发了新消息：卡片标 `superseded`，并给挂起的工具调用补一条「用户没有处理这张卡片」的结果，保证对话历史完整。
- 运行状态：`queued → running → completed / failed / cancelled / interrupted / awaiting_input / awaiting_confirm`。取消：`POST runs/:/cancel` 在 Redis 写取消标记，运行每秒轮询并 abort。重试：只有 `failed` / `interrupted` 能重试（409 `not_retryable`），从最后一个检查点继续。

## 事件流（`events.ts` + `runs/:/events`）
- AG-UI 风格事件：`RUN_STARTED / RUN_FINISHED / RUN_ERROR`、`TEXT_MESSAGE_*`、`THINKING_CONTENT`、`TOOL_CALL_START / ARGS / END / RESULT`、`CUSTOM`（`canvas.applied`、`generation.submitted`、`task_plan`）。
- 每个运行一条 Redis Stream，条目 ID 固定为 `0-{seq}`，保留 7 天。前端带 `?after=<seq>` 精确续传；帧格式 `id: {runId}:{seq}` / `event` / `data`。
- 运行已结束且没有新事件返回 **204**，前端不再重连；单次连接最长 10 分钟，到时由前端按游标重连；进程重启丢了终态帧时，流会兜底查数据库状态后结束。

## 卡片（`AssistantInteraction`）
- 类型 `ask_user`（问题）/ `confirm`（删除确认）。`revision` 做乐观并发：保存草稿（`PUT …/draft`）和提交（`POST …/submit`）都必须带 `expectedRevision`，不一致 409 `revision_conflict`「卡片已更新或已处理，请刷新」。
- 提交用条件更新保证只提交一次，然后以 `resume` 开启后续运行，把 `resumeRunId` 回写卡片。草稿保存用于换页、刷新后恢复未提交的答案。
- 状态：`pending / submitted / cancelled / superseded / invalidated`。

## 会话与技能
- 每个项目每个用户一个「当前会话」（`status = active`）；`threads/new` 把当前会话归档并新建（运行中 409）；`threads/:/activate` 切换历史会话；`threads` 列出本项目里有消息的会话（标题取第一条用户消息前 60 字）。
- 技能（`AssistantSkill`，种子 3 个：前贴创意、分镜出图、图生视频）：用户选一个技能发消息，对应 `instruction` 追加到系统提示词，消息上记录技能 slug / 版本。

## 前端
- `useAssistant`：取当前会话快照 → 发消息 → 订阅事件流并把事件投影成消息块；断线且运行未结束时按最后的 `seq` 退避重连；画布变化事件（`canvas.applied`）触发 `onCanvasChanged`，页面据此立即补拉画布。
- `AssistantPanel`：消息列表、`@` 引用的节点标签、技能选择、问题卡 / 确认卡（单选 / 多选 / 文字，可分页）、任务计划、工具调用轨迹（`TOOL_NAMES` 里是中文名）。外观是深色停靠栏（底 `#13232c`，宽 400px，由 [AI 制作页签](project-page.md) 摆放）：头部 44px，标题「创作助手」点击展开历史会话下拉，右侧图标按钮「新对话」和「收起」（`collapse` 事件，页签收起后右下角出现「创作助手」按钮）。只读项目（别人的项目）和没有助手权限的账号不渲染它。

## 排查
- 发消息 409「助手正在回复」：上一个运行还没结束，或进程崩溃留下的 Redis 锁（15 分钟后自动过期）。
- 助手回复到一半停了：本机模型服务不可用或超时，运行会变 `failed`，面板里有「重试」。
- 助手改了画布但页面没变：看事件流里有没有 `canvas.applied`；页面本身每 2 秒按版本号补拉，最迟 2 秒后出现。
- 卡片点提交没反应：`revision_conflict`，多半在另一个标签页已经处理过。
- 真实模型评测：`node verify/swap-llm.mjs` 之外的评测脚本见 `verify/` 目录，29 项通过是基线；改提示词或工具集后要重跑。
