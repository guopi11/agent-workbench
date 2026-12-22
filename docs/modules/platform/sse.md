---
title: SSE 工具（服务端写入器与前端读取器）
type: util
summary: 服务端 openSse 逐帧 flush 并带心跳，前端 readSse 用 fetch 读 SSE（支持 POST）；两个助手的帧约定差异
files:
  - server/utils/sse.ts
  - app/utils/sse.ts
keywords: [SSE, EventSource, 流式, 心跳, 事件流, openSse, readSse, text/event-stream, X-Accel-Buffering, 断线重连, 帧格式]
related: [copilot/chat-runtime.md, copilot/copilot-page.md, platform/platform-overview.md]
owner: 集成
updated: 2026-12-22
---

# SSE 工具

## 职责与边界
- 服务端 `openSse(event)`：把一个接口变成 SSE 流，提供 `send` / `comment` / `close` / `closed` / `onClose`。
- 前端 `readSse(resp, onFrame)`：读 `fetch` 返回的流，按帧回调 `{ id, event, data }`。
- 只管「帧」，不管事件类型的含义。数据分析助手的事件见 [对话运行与编排](../copilot/chat-runtime.md)，创作助手的事件在二创文档里。
- 为什么自己写而不用 `EventSource`：数据分析助手的对话是 `POST` 带请求体，`EventSource` 只能 `GET`；为什么服务端不用 Nitro 自带的事件流封装：这里直接写 Node 响应流，才能保证每帧立刻 flush，并且一个写入器同时满足原版两种帧格式。

## 文件地图
| 文件 | 职责 |
|---|---|
| `server/utils/sse.ts` | `openSse`，返回 `SseWriter` |
| `app/utils/sse.ts` | `readSse`、`SseFrame` 类型；Nuxt 自动导入 |

## 服务端：openSse
调用时立刻把响应头发出去：`200`、`Content-Type: text/event-stream; charset=utf-8`、`Cache-Control: no-cache, no-transform`、`Connection: keep-alive`、`X-Accel-Buffering: no`（关闭 Nginx 缓冲，否则流式内容会被攒成批）。

| 方法 | 行为 |
|---|---|
| `send(data, { event?, id? })` | 写一帧：`id:`、`event:` 行（有才写），然后**每行数据一个 `data:` 行**，空行结束。`data` 是字符串就原样发，否则 `JSON.stringify`。已关闭时静默丢弃 |
| `comment(text)` | 写 `: text` 注释帧，客户端忽略 |
| `close()` | `res.end()` 并触发关闭回调；重复调用无副作用 |
| `closed` | 只读，连接是否已关 |
| `onClose(fn)` | 注册关闭回调；已经关了就立刻执行 |

- 关闭检测：请求的 `close` 和响应的 `close` 事件都会置位 `closed`。
- 心跳：每 15 秒写 `: ping`，防止代理在 60 秒空闲后断开。关闭时清掉定时器。
- **响应头发出之后，抛出的错误不能再变成 HTTP 状态码**，只能在流里发错误事件。所以接口里认证、校验、限流都要放在 `openSse` 之前（它们抛出的是普通的 JSON 错误响应），`openSse` 之后用 `try / catch` 把异常转成 `{ type: 'error' }` 事件。`/api/ai/agent/chat` 就是这样写的。
- 浏览器断开时不会自动取消业务运行。数据分析助手设计成「浏览器断开不取消，结果照常落库」，用户刷新后能在历史里看到；要停止运行必须显式调 `cancel` 接口。

## 前端：readSse
- 用 `resp.body.getReader()` 读，按 `\n\n` 切帧（先把 `\r\n` 统一成 `\n`），忽略 `:` 开头的注释行，多个 `data:` 行用 `\n` 拼起来再 `JSON.parse`；解析失败时 `data` 是原始字符串。
- 不做自动重连，不处理 `retry:`。断线后要不要重连、从哪里继续是调用方的事。
- 流结束时没有以空行结尾的最后半帧会被丢弃。
- 调用方用 `AbortController` 取消时，`reader.read()` 会抛 `AbortError`，调用方自己捕获（`useCopilotChat` 里忽略它）。
- `resp.body` 为空时直接返回，不报错。

## 两个助手的帧约定
| | 数据分析助手 | 创作助手 |
|---|---|---|
| 请求 | `POST /api/ai/agent/chat`（带 JSON 体） | `GET /api/recreate/assistant/runs/:runId/events?after=<seq>` |
| 帧 | 只有 `data: {"type": ...}` | `id: <runId>:<seq>`、`event: <类型>`、`data: <json>` |
| 断线续传 | 没有；运行在服务端继续并落库，前端刷新后读历史 | 有；前端记住最后的 `seq`，用 `?after=` 重连 |
| 结束 | 发 `done` 或 `error` 后关闭 | `RUN_FINISHED` 后关闭；运行已结束且没有新事件时直接返回 204；单次连接最长 10 分钟 |

## 排查
- 前端一次性收到整段回答而不是逐字出现 → 中间代理缓冲了：确认 `X-Accel-Buffering: no` 没被去掉，Nginx 没开 `proxy_buffering`，也没开对 `text/event-stream` 的 gzip。
- 流在约 60 秒无事件后断开 → 心跳被代理吞了，或代理空闲超时短于 15 秒；看 `: ping` 有没有到浏览器。
- 控制台报 `Unexpected token` 之类 JSON 错误 → 服务端往 `data:` 里发了非 JSON 字符串；`send` 对字符串不做编码。
- 对话请求返回 429 或 401 而不是流 → 正常，这些错误发生在 `openSse` 之前，前端要先看 `resp.ok`（`useCopilotChat` 已处理）。
- 流中途报错但前端没提示 → 看服务端日志里 `[copilot] chat failed`；`openSse` 之后的异常只会作为 `error` 事件发出。
- 调用 `send` 没有任何效果 → `closed` 已经是 `true`（客户端已断开）。
