---
title: 数据分析助手 · 页面与前端
type: page
summary: /copilot 对话页：会话列表、SSE 流式回答、步骤与思考过程、数据卡片、预览抽屉与 CSV 下载、赞踩、追问
files:
  - app/pages/copilot/index.vue
  - app/components/copilot/
  - app/composables/useCopilotChat.ts
  - app/utils/markdown.ts
routes: [/copilot]
tables: []
keywords: [数据分析助手, Copilot, AI 分析师, ai-analyst, 对话页, 数据卡片, DataCard, PreviewDrawer, 预览, 追问, 赞踩, 停止生成, 思考过程, Markdown, useCopilotChat, ai-session-runtime]
related: [copilot/copilot-api.md, copilot/chat-runtime.md, copilot/preview-and-export.md, platform/sse.md, platform/auth-and-permissions.md]
owner: 集成
updated: 2026-12-22
---

# 数据分析助手 · 页面与前端

## 一句话
投放人员（优化师、观察者、管理员）用自然语言查数据、做对比归因、诊断计划、预测新剧、查操作手册。权限码 `putin:ai:chat`，从顶栏菜单「数据分析助手」进入，也是有该权限的账号登录后的默认首页。整体概览见 [对话运行与编排](chat-runtime.md)。

## 页面结构
| 区域 | 组件 / 位置 | 文件 |
|---|---|---|
| 左栏（240px） | 「+ 新对话」、最近 50 个会话，悬停出现 × 删除（带确认） | `pages/copilot/index.vue` |
| 欢迎页 | 空会话时显示 7 条示例问题，点击即发送 | 同上 |
| 消息流 | 用户气泡、助手气泡（步骤、思考过程、正文、数据卡片、操作栏、追问） | 同上 |
| 数据卡片 | 标题、总行数、表格级赞踩、「查看全部 / 下载」，对话内只显示前 10 行 | `components/copilot/DataCard.vue` |
| 预览抽屉 | 右侧 70% 宽，完整数据（虚拟滚动、列排序）、「下载 CSV」 | `components/copilot/PreviewDrawer.vue` |
| 输入区 | 2~6 行自适应文本框，Enter 发送、Shift+Enter 换行，运行中显示「停止」 | `pages/copilot/index.vue` |
| 状态与 SSE 处理 | `useCopilotChat()` | `composables/useCopilotChat.ts` |
| Markdown 渲染 | `renderMarkdown()`，自动导入 | `utils/markdown.ts` |

## 数据与状态
- 所有状态在 `useCopilotChat()` 里，组件卸载即丢弃，**没有 localStorage 或草稿**；刷新页面后只能从服务端读历史会话。
- `UiMessage` 是前端消息模型：`content`、`reasoning`、`steps`、`dataCards`、`followUps`，加上 `pending`、`error`、`status`、`helpful`、`tableVotes`。`id` 是服务端的 `AiMessage.id`，要等到收到 `done` 事件才有，**赞踩、追问「换一换」都依赖它**，所以流没结束前这些按钮不显示。
- 同一时间只允许一个运行：`running` 为 true 时发送、新建、切换会话、打开历史都被忽略。
- 每 500 毫秒更新一次 `elapsedMs`，用来显示「正在理解问题… N 秒」和回答用时。

### 事件到界面
`POST /api/ai/agent/chat` 返回 SSE，每帧是 `data: {"type": ...}`（帧读取见 [SSE 工具](../platform/sse.md)）。`handleChunk` 的处理：

| type | 界面效果 |
|---|---|
| `meta` | 记下 `conversationId`（新会话）和 `runId`（停止要用） |
| `reasoning` | 追加到「思考过程」折叠面板 |
| `token` | 追加到正文 |
| `retract` | 把刚才流出的那段文字从正文撤回。`reason` 为 `ungrounded`（未经取数就给了数据）：直接丢弃；否则（规划说明）挪进「思考过程」。只在正文**以该段文字结尾**时才撤回 |
| `step` / `toolResult` | 步骤行：先转圈显示「正在查询报表…」，收到 `toolResult` 后按「同名工具、最近一个未完成」配对，改成 ✅ 或 ⚠️ 加耗时 |
| `dataCard` | 追加一张数据卡片 |
| `followUp` | 显示追问标签 |
| `done` | 记 `messageId`、`status`，操作栏出现 |
| `error` | 在气泡里显示红色错误；带 `conversationId` 时记下（`busy` 的情况），不是新会话也能继续用 |
| `progressPlan` | **前端没处理**（服务端发了，界面不用） |

流结束（含出错、取消）时：`pending` 置 false，所有步骤标记完成，刷新会话列表（新会话和更新时间）。

### 停止
点「停止」：先 `POST /api/ai/agent/chat/:runId/cancel`，再 3 秒后兜底 `abort()` fetch。服务端收到取消后会发完当前已生成的内容并落库，状态为 `cancelled`，界面显示「已停止生成」。`runId` 来自 `meta` 事件，所以在 `meta` 之前点停止只会等 3 秒后断开连接，服务端那一轮**不会被取消**。

### 历史会话
`openConversation` 读 `GET /api/ai/agent/conversation/:id`：
- 步骤用保存的 `toolTrace` 还原（`summary` 当文案）。
- 数据卡片是保存的版本：**没有 `previewToken`**，`dataCardFromHistory = true`，点开时走 `by-message` 重新签发令牌。
- **追问不还原**：服务端虽然把追问存在 `AiMessage.followUps` 里，但读会话接口没有返回它，前端也固定设为空数组。「换一换」按钮只在有追问时才出现，所以历史消息没有追问入口。

## 调用的接口
| 动作 | 接口 | 说明 |
|---|---|---|
| 打开页面 | `GET /api/ai/agent/conversations?pageSize=50` | 左栏会话 |
| 点会话 | `GET /api/ai/agent/conversation/:id` | 消息、赞踩回显 |
| 删除会话 | `DELETE /api/ai/agent/conversation/:id` | 软删除；删除当前会话后回到空会话 |
| 发送 | `POST /api/ai/agent/chat` | SSE；每次发送带一个新的 `crypto.randomUUID()` 作 `clientRequestId` |
| 停止 | `POST /api/ai/agent/chat/:runId/cancel` | |
| 赞踩 | `POST /api/ai/agent/feedback` | 👍 `helpful: 1`；👎 `helpful: 0` 且 `reason` 固定为「数据不准」；表格卡片的赞踩带 `cardId` |
| 换一换 | `POST /api/ai/agent/followup/refresh` | |
| 看全部 | `POST /api/ai/preview/by-message`（历史卡片）→ `POST /api/ai/preview/data` | |
| 下载 | `POST /api/ai/preview/export/sync` | 用 `fetch` 取 blob，再用 `<a download>` 触发下载 |

接口细节见 [接口组](copilot-api.md)。`/api/ai/agent/track`、`/api/ai/agent/file/parse` 和 `feedback` 的 `action` 行为流水，以及 `chat` 的 `imageUrls`，**页面都没有使用**（后端已实现，前端没接）。

## 交互与规则
- 空输入或运行中不能发送；发送后清空输入框。
- 输入法组词时（`isComposing`）Enter 不发送。
- 赞踩点了就写入，没有「取消赞」；再点另一个会覆盖（服务端 upsert）。
- 数据卡片：对话内只显示前 10 行（`INLINE = 10`），服务端实际内联最多 50 行；`total` 是分组后的总行数。表格最大高度 320px，横向滚动。
- 预览抽屉：令牌过期（410）提示「预览已过期，请重新提问」。**实时卡片的令牌 30 分钟过期，之后不会自动改走 `by-message`**，要刷新页面从历史里打开才能重新签发。
- 预览最多 5000 行，超出显示「（预览最多 5000 行）」。下载的 CSV 文件名在客户端用卡片标题拼，与服务端 `Content-Disposition` 里的名字不同。
- 正文用 `markdown-it` 渲染，**`html: false`**（模型输出里的 HTML 不会被原样插入，防 XSS），开启 `linkify` 和 `breaks`。用 `v-html` 插入，所以这个设置不能关。

## 与其他页面和模块的关系
- 路由守卫、权限码见 [登录与权限](../platform/auth-and-permissions.md)；`/` 默认跳到这里。
- 后端：[对话运行与编排](chat-runtime.md)、[工具与报表查询](tools-and-report-query.md)、[预览与导出](preview-and-export.md)。
- `app/utils/sse.ts` 的 `readSse` 同时被创作助手使用，主讲见 [SSE 工具](../platform/sse.md)。`app/utils/markdown.ts` 也被创作助手的面板引用，**归本文档主讲**。

## 与原版的差异
- 原版是 Vue + Naive UI 的 `ai-analyst` 页面和全局悬浮助手（`global-ai-assistant`），运行态在 `ai-session-runtime.ts`；这里只做了独立页面，没有全局悬浮入口。
- 没有图片提问、Excel 附件、异步导出中心、「拒绝建议」（`/reject`）。
- 新增 `retract` 事件的处理，替代原项目对规划文字泄漏的正则过滤。

## 排查
- 回答一直转圈、没有步骤 → 看浏览器网络面板里 `chat` 请求：返回 JSON 错误（401 / 403 / 429）说明没进 SSE；返回 200 但没有帧，多半是代理缓冲，见 [SSE 工具](../platform/sse.md)。
- 提示「上一个问题还在回答中，请等待或先停止」→ 同一会话服务端的运行锁（600 秒）还没释放，关掉页面前没点停止，等锁到期或在另一个标签页停止。
- 提示「该消息已提交，请勿重复发送」→ 同一个 `clientRequestId` 600 秒内只处理一次；正常点发送每次都会换新 ID，出现多半是被网关重放了。
- 正文里有一段规划文字闪了一下又消失 → 正常，是 `retract`；消失的文字在「思考过程」里。
- 点「查看全部」提示「预览已过期」→ 令牌 30 分钟有效，刷新页面后从历史会话里点开。
- 历史里对比、诊断类卡片点「查看全部」提示「该卡片为加工结果，历史会话中不支持重新预览」→ 这类卡片的数据只存在于令牌里，不能重放查询，见 [预览与导出](preview-and-export.md)。
- 赞踩按钮不出现 → 消息还没收到 `done`（`id` 为空），或这一轮出错了。
- 在 http 的局域网地址访问时点发送无反应、控制台报 `crypto.randomUUID is not a function` → 该 API 只在 https 或 `localhost` 下可用；用 `localhost` 访问，或者改用 https。
