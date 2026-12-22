---
title: 数据分析助手 · 接口组（/api/ai）
type: api
summary: 对话（SSE）、取消、会话列表与详情、删除、赞踩、埋点、追问换一换、附件解析、预览与 CSV 下载共 12 个接口
files:
  - server/api/ai/
apis:
  - POST /api/ai/agent/chat
  - POST /api/ai/agent/chat/:runId/cancel
  - GET /api/ai/agent/conversations
  - GET /api/ai/agent/conversation/:id
  - DELETE /api/ai/agent/conversation/:id
  - POST /api/ai/agent/feedback
  - POST /api/ai/agent/track
  - POST /api/ai/agent/followup/refresh
  - POST /api/ai/agent/file/parse
  - POST /api/ai/preview/data
  - POST /api/ai/preview/by-message
  - POST /api/ai/preview/export/sync
tables: [AiConversation, AiMessage, AiFeedback, AiTrackEvent, AiRunAudit]
keywords: [接口, API, 对话, chat, SSE, 取消, cancel, 会话, conversation, 反馈, feedback, 埋点, track, 追问, followup, 文件解析, 预览, preview, 导出, export, 迁移说明, putin/ai]
related: [copilot/chat-runtime.md, copilot/preview-and-export.md, copilot/copilot-page.md, copilot/tools-and-report-query.md]
owner: 集成
updated: 2026-12-22
---

# 数据分析助手 · 接口组（/api/ai）

权限：全部要求 `putin:ai:chat`（未登录 401「未登录或登录已过期」，缺权限 403「缺少权限：putin:ai:chat」）。所有接口只能访问**本人**的会话和消息。实现见 [对话运行与编排](chat-runtime.md) 和 [预览与导出](preview-and-export.md)，页面见 [前端](copilot-page.md)。

## 接口一览
| 方法 | 路径 | 用途 | 限流（次 / 分钟 / 用户） |
|---|---|---|---|
| POST | `/api/ai/agent/chat` | 对话，SSE 流式返回 | 10 |
| POST | `/api/ai/agent/chat/:runId/cancel` | 停止运行 | 无 |
| GET | `/api/ai/agent/conversations` | 会话列表 | 无 |
| GET | `/api/ai/agent/conversation/:id` | 单会话消息 | 无 |
| DELETE | `/api/ai/agent/conversation/:id` | 删除会话（软删除） | 无 |
| POST | `/api/ai/agent/feedback` | 赞踩与行为流水 | 100 |
| POST | `/api/ai/agent/track` | 前端埋点 | 300 |
| POST | `/api/ai/agent/followup/refresh` | 追问建议换一换 | 30 |
| POST | `/api/ai/agent/file/parse` | 附件转文本 | 20 |
| POST | `/api/ai/preview/data` | 凭令牌取完整数据 | 30（与 `by-message` 共用） |
| POST | `/api/ai/preview/by-message` | 历史卡片重新签发令牌 | 30 |
| POST | `/api/ai/preview/export/sync` | 下载 CSV | 10 |

超限一律 429「操作过于频繁，请稍后再试」。

## POST /api/ai/agent/chat
- 请求（JSON）：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `message` | string | 是 | 去首尾空白后 1~8000 字 |
| `conversationId` | int | 否 | 不传（或 `null`）新建会话；传了必须属于本人 |
| `clientRequestId` | string ≤ 64 | 否 | 幂等键，同一用户 600 秒内重复提交被拒；前端每次发送带新的 uuid |
| `imageUrls` | string[] ≤ 6，每个 ≤ 1000 字 | 否 | **只存到用户消息里，不参与模型输入**（图片提问未迁移） |

- 响应：`text/event-stream`，每帧 `data: {"type": ...}`。

| type | 字段 | 何时发 |
|---|---|---|
| `meta` | `conversationId`、`runId`、`model` | 运行开始 |
| `progressPlan` | `answerMode: 'auto'`、`steps`（固定三步） | 紧接 `meta` |
| `reasoning` | `content` | 思考内容流式增量 |
| `token` | `content` | 回答正文流式增量 |
| `retract` | `content`、`reason?` | 撤回刚流出的文字；`reason: 'ungrounded'` 表示未取数就给了数据 |
| `step` | `tool`、`message`、`args` | 工具开始执行（`tool: 'guard'` 表示防编造纠正） |
| `toolResult` | `tool`、`ok`、`message`、`durationMs` | 工具结束 |
| `dataCard` | `step`、`dataCard` | 一张数据卡片，字段见 [预览与导出](preview-and-export.md) |
| `followUp` | `followUps[]`（`category`、`text`、`prompt`、`reuseContext`） | 成功后，在 `done` 之前 |
| `done` | `messageId`、`conversationId`、`status`（`success` / `cancelled` / `error` / `timeout`） | 助手消息已落库 |
| `error` | `message`，可能有 `code`（`duplicate`、`busy`）、`conversationId` | 出错；文案见 [对话运行与编排](chat-runtime.md) 的「错误与文案」 |

典型顺序：`meta` → `progressPlan` → （`step` → `toolResult` → `dataCard`）× N → `token` … → `followUp` → `done`。

- 校验与错误：**以下错误发生在 SSE 打开之前，返回普通 JSON 错误响应**，不是流：

| 条件 | 状态码 | 文案 |
|---|---|---|
| 未登录 / 无权限 | 401 / 403 | 见页首 |
| 1 分钟内超过 10 次 | 429 | 操作过于频繁，请稍后再试 |
| `message` 为空 | 400 | 问题不能为空 |
| `message` 超过 8000 字 | 400 | 问题太长，请精简到 8000 字以内 |
| 其他字段不合法 | 400 | zod 校验错误 |

- 流开始以后的所有错误（开关关闭「AI 助手暂未开启」、会话无权访问、重复提交、会话忙、模型服务不可用、超时）都只作为 `error` 事件发出，HTTP 状态仍是 200。
- 副作用：写 `AiMessage`（用户、助手各一条）、必要时新建 `AiConversation`、更新其 `updatedAt`、写 `AiRunAudit`；Redis 里的幂等标记、会话锁、取消标记、记忆摘要。浏览器断开不会取消运行。
- 示例：`curl -N -b <cookie 文件> -H "Content-Type: application/json" -d '{"message":"昨天消耗前 5 的短剧"}' http://localhost:3000/api/ai/agent/chat`

## POST /api/ai/agent/chat/:runId/cancel
- 请求：路径里的 `runId` 取自 `meta` 事件，必须是 36 位十六进制加连字符的 uuid 形式。
- 响应：`{ cancelled: true }`。无论这个运行是否存在、是否已结束，都返回它；只是写一个 600 秒后过期的取消标记。
- 错误：`runId` 格式不对 400「runId 不合法」；运行在本进程且属于别人 403「只能停止自己的运行」。
- 效果：服务端中止模型调用，把已生成的内容落库，`done.status = cancelled`。

## GET /api/ai/agent/conversations
- 查询参数：`pageNum`（默认 1，最小 1）、`pageSize`（默认 20，最大 100）。
- 响应：`{ rows, total }`。`rows` 是 `AiConversation` 原样（`id`、`userId`、`title`、`createdAt`、`updatedAt`、`deletedAt`），按 `updatedAt` 倒序，不含已删除的。
- 前端传 `pageSize=50`，所以左栏最多显示最近 50 个会话，没有翻页。

## GET /api/ai/agent/conversation/:id
- 响应：`{ conversation, messages }`，`messages` 按 `id` 升序，每条含：`id`、`role`、`content`、`reasoning`、`imageUrls`、`toolTrace`、`dataCards`、`status`、`createTime`、`helpful`（整条回答的赞踩，没投为 `null`）、`tableVotes`（`cardId` → 赞踩）。
- **不返回** `followUps`、`querySpecs`、`tokenUsage`。数据卡片里没有 `previewToken`，看数据走 `by-message`。
- 错误：`id` 不是正整数 400「参数 id 不合法」；会话不存在、已删除或不是本人的 404「会话不存在或无权访问」。

## DELETE /api/ai/agent/conversation/:id
- 软删除：把 `deletedAt` 写成当前时间。消息、反馈、Redis 里的记忆摘要都保留。
- 响应：`{ ok: true }`；404「会话不存在或无权访问」（包括已经删过的）。

## POST /api/ai/agent/feedback
- 请求：

| 字段 | 类型 | 说明 |
|---|---|---|
| `messageId` | int | 必填，必须属于本人会话（用户消息也能投，不检查角色） |
| `helpful` | `0` / `1` / `null` | 1 赞，0 踩，`null` 或不传表示清除 |
| `reason` | string ≤ 200 | 不满意原因 |
| `cardId` | string ≤ 32 | 表格级反馈的卡片 ID；整条回答的反馈不传（存成空串） |
| `action` | string ≤ 32 | 传了就当**行为流水**（如 `copy`、`export`、`regenerate`、`followup`），写 `AiTrackEvent`，事件名 `feedback_<action>`，不计入赞踩 |

- 响应：`{ ok: true }`。
- 幂等：赞踩按 `(messageId, userId, cardId)` upsert，每人每条消息每张卡片只有一票，重复提交覆盖。
- 错误：404「消息不存在或无权访问」。

## POST /api/ai/agent/track
- 请求：`{ event: string(1~64), props?: object }`。`props` 序列化后超过 4000 字符时只存 `{ truncated: true }`。
- 响应：`{ ok: true }`。写 `AiTrackEvent`。事件名不做白名单校验。
- 页面目前没有调用它。

## POST /api/ai/agent/followup/refresh
- 请求：`{ messageId: int }`，必须是本人会话里的**助手**消息。
- 过程：取这条回答之前最近的一条用户消息作问题，调用 `generateFollowUps`（`intent` 用途，几秒），失败回固定的三条兜底追问。
- 响应：`{ followUps }`。**不会写回数据库**，`AiMessage.followUps` 仍是第一次生成的。
- 错误：404「消息不存在或无权访问」。

## POST /api/ai/agent/file/parse
- 请求：`multipart/form-data`，字段名 `file`。
- 响应：`{ fileName, text, truncated }`。文本按 UTF-8 解码并去掉 BOM，超过 2 万字截断并标 `truncated`。由前端把文本拼进消息，**GBK 编码的 CSV 会乱码**。
- 错误：

| 条件 | 状态码 | 文案 |
|---|---|---|
| 没有文件字段 | 400 | 请上传文件 |
| 超过 1MB | 413 | 文件不能超过 1MB |
| 扩展名不是 csv / txt / md | 415 | 只支持 csv / txt / md 文件 |

- 原版还支持 Excel，这里没有引入 xlsx 依赖。页面目前没有调用它。

## POST /api/ai/preview/data
- 请求：`{ previewToken: string(10~100) }`。
- 响应：`{ title, columns, rows, total, truncated, summary }`。最多 5000 行。可重放卡片实时重查（`summary` 有值），快照卡片返回保存的行（`summary` 为 `{}`）。
- 错误：令牌过期或不存在 410（`statusMessage: PREVIEW_TOKEN_EXPIRED`，`data.code: 4101`）；令牌属于别人 403「无权访问该数据」。

## POST /api/ai/preview/by-message
- 请求：`{ messageId: int, idx: int ≥ 0（默认 0） }`，`idx` 是该消息里第几张卡片（与 `querySpecs` 同序）。
- 响应：`{ previewToken, title }`。
- 错误：

| 条件 | 状态码 | 文案 |
|---|---|---|
| 消息不属于本人 | 404 | 消息不存在或无权访问 |
| `idx` 超出卡片数 | 404 | 该卡片没有可预览的数据 |
| 加工结果卡片（没有可重放的规格） | 422 | 该卡片为加工结果，历史会话中不支持重新预览 |

## POST /api/ai/preview/export/sync
- 请求：`{ previewToken }`。
- 响应：`text/csv; charset=utf-8`，`Content-Disposition: attachment; filename*=UTF-8''<名字>.csv`。内容规则见 [预览与导出](preview-and-export.md)。
- 错误：同 `preview/data`。

## 原版对照
原接口 `/putin/ai/*`，新接口 `/api/ai/*`，路径与事件类型基本保持一致，新增 `retract` 事件。未迁移：`agent/image/upload`、`agent/reject`、`preview/export`（异步导出中心）。详见 `web/docs/迁移说明.md` 的 2.1。

## 排查
- 对话返回 401 / 403 → 登录是否过期；账号是否有 `putin:ai:chat`（设计师账号没有，会 403）。
- 对话返回 JSON 而不是流 → 看状态码：429 限流，400 是消息为空或超长；这些发生在流打开之前。
- 流里直接 `error`「该消息已提交，请勿重复发送」→ 同一 `clientRequestId` 600 秒内重复；换一个新的。
- 流里 `error`「上一个问题还在回答中」→ 会话锁，见 [对话运行与编排](chat-runtime.md) 的排查。
- 取消后前端还在转圈 → 取消是协作式的，模型正在输出时通常 1 秒内生效；超过 3 秒前端自己会断开连接，服务端仍会落库。
- 历史会话里没有追问 → 读会话接口本来就不返回 `followUps`；要追问点「换一换」（但历史消息界面没有这个入口）。
- `by-message` 一直 422 → 该卡片来自 `compareByPeriod` 或 `diagnoseByRules`，见 [预览与导出](preview-and-export.md)。
- 反馈报 404 → `messageId` 不是本人会话里的消息；流没结束前前端拿不到 `messageId`。
