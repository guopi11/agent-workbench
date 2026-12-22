---
title: LLM 封装（本地 Ollama / Qwen）
type: module
summary: createChatModel 按用途给出 ChatOllama 配置；think 参数、format:json 的取舍、JSON 提取与 think 标签清理
files:
  - server/utils/llm.ts
env: [OLLAMA_BASE_URL, OLLAMA_MODEL, OLLAMA_FAST_MODEL, OLLAMA_THINK, OLLAMA_NUM_CTX]
keywords: [LLM, Ollama, Qwen, ChatOllama, think, 思考模式, format json, extractJson, stripThink, temperature, numCtx, 模型路由, ai-llm.usages, 编造数字]
related: [platform/platform-overview.md, copilot/chat-runtime.md, platform/health-check.md]
owner: 集成
updated: 2026-12-22
---

# LLM 封装（本地 Ollama / Qwen）

## 职责与边界
- 唯一创建模型实例的地方：`createChatModel(usage, opts)` 返回一个配好的 `ChatOllama`。数据分析助手、创作助手、AI 视频的前贴文案 / 解说文案都用它。
- 还提供三个小工具：`modelName(usage)`（写审计、`meta` 事件时取模型名）、`extractJson`、`stripThink`。
- 不做：重试、超时、流式拼装。这些在调用方（各功能的图和服务）里处理，`createChatModel` 本身不设超时。
- 替代原版 `ai-llm.usages`（intent / analysis / agent 三类用途经 UURoute、边缘云网关走 deepseek 和 claude）。这里全部走本地 Qwen，只保留「按用途区分参数」这一层。

## 用途与参数
| usage | temperature | 思考 | 输出长度上限 | 模型 | 用在哪 |
|---|---|---|---|---|---|
| `intent` | 0 | **永远关闭** | 默认 400 token | `OLLAMA_FAST_MODEL`，没配用主模型 | 追问建议、会话记忆压缩 |
| `agent` | 0.2 | 随 `OLLAMA_THINK` | 不限 | 主模型 | 数据分析助手的规划节点 |
| `analysis` | 0.2 | 随 `OLLAMA_THINK` | 不限 | 主模型 | 数据分析助手预算用完后的收尾作答 |
| `creative` | 0.7 | 随 `OLLAMA_THINK` | 调用方传 `maxTokens` | 主模型 | 创作助手；AI 视频前贴文案、解说文案 |

固定项：`numCtx` 取 `OLLAMA_NUM_CTX`（默认 16384），`keepAlive` 固定 `30m`（模型常驻显存，避免每次冷加载）。

为什么 `creative` 是 0.7：Qwen 非思考模式的推荐值；写文案和提示词需要多样性，实测 0.2 时模型会把同一条文案原样再写一遍。`agent` / `analysis` 取 0.2 是为了压住编造数字的倾向。

## think 参数
- `think: usage !== 'intent' && OLLAMA_THINK`。默认关闭。开启后回答更准但明显更慢（README 记录的数据分析助手单轮 5~18 秒是关闭思考时的数字）。
- 开启时 Ollama 把思考内容单独返回，`chat-service.ts` 从流式块的 `additional_kwargs.reasoning_content` 读出来，作为 `reasoning` 事件推给前端。
- 关闭时 Qwen 偶尔仍会把思考写进正文的 `<think>…</think>`，所以 `chat-service.ts` 在流里用 `splitThink` 分流，落库前再用 `stripThink` 清一遍。
- 源码里的注释写的是「仅 agent / analysis 开启」，实际代码里 `creative` 也会跟着 `OLLAMA_THINK` 开启。

## 为什么大多数地方不用 format: json
`createChatModel(usage, { json: true })` 会给 Ollama 传 `format: 'json'`，让输出受 JSON 约束。本项目的本地模型服务是 `verify/llama-ollama.mjs`（用 node-llama-cpp 跑 GGUF，对外模拟 Ollama 接口），它用 JSON 语法约束实现 `format`。对 Qwen3.5 实测 **3 次里 3 次输出不是合法 JSON**（`{"` 后面跟一长串空白，或缺键名）；不加 `format` 时 3 次都合法，而且更快（探测脚本 `verify/docker-setup/llm-probe.mjs`）。

所以需要结构化输出的地方这样做：提示词里写清格式 → 严格校验 → 校验失败时带错误信息重试修复 → 用能容忍围栏和废话的提取函数。前贴文案、前贴分析、解说文案都不传 `json`。

现状里仍有一处传了 `json: true`：数据分析助手的追问建议（`chat-service.ts` 的 `generateFollowUps`）。它解析失败或不足 2 条时返回固定的三条兜底追问，所以出问题不会报错，只会表现为「每次追问都是同样那三条」。上面的实测针对的是 node-llama-cpp 的语法约束实现；换成原生 Ollama 服务后 `format` 的表现没有在本项目里验证过。

## 提取函数的差异
| 函数 | 做法 | 局限 |
|---|---|---|
| `llm.ts` 的 `extractJson` | 先取 ``` 围栏里的内容；再从第一个 `{` 或 `[` 取到**最后一个**对应的 `}` / `]`，`JSON.parse` | 文本里在 JSON 后面还有别的花括号时会多取，解析失败返回 `null`；一次只能取一个 JSON |
| `aivideo/providers/qwen-text.ts` 的 `extractBalancedJson` | 括号配对，取第一个完整的 JSON 对象，同时去 `<think>` 和围栏 | 更稳，前贴相关逻辑用它；不在本文档范围内 |
| `stripThink` | 删掉所有 `<think>…</think>` | 只处理成对的标签；模型被截断时留下孤立的 `<think>` 不会被清掉 |

## 配置
| 环境变量 | 默认值 | 作用 |
|---|---|---|
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Ollama 地址。Docker + Windows 显卡方案里指向宿主机，见 [平台总览](platform-overview.md) |
| `OLLAMA_MODEL` | `qwen3.5:9b` | 主模型。16GB 显存放得下，更大的模型见 README |
| `OLLAMA_FAST_MODEL` | 空 | 轻量用途（`intent`）用的小模型 |
| `OLLAMA_THINK` | `false` | 是否开启思考 |
| `OLLAMA_NUM_CTX` | `16384` | 上下文长度，调大会占更多显存 |

生产环境用 `NUXT_` 前缀的同名变量覆盖，见 [平台总览](platform-overview.md)。

## 规则与约束
- 9B 模型有两个已知倾向：第一次回答时不取数就编数字；偶尔一字不差重复同一个写操作。前者由数据分析助手图里的「防编造」节点处理（见 [对话运行与编排](../copilot/chat-runtime.md)），后者由创作助手的图处理。LLM 封装本身不做这些。
- 工具调用靠 `bindTools`，Qwen 经 Ollama 返回的 `tool_calls` 有时没有 `id`，图里会补上，否则 `ToolMessage` 对不上。
- `intent` 用途加了 400 token 上限：小模型输出失控时不会拖慢整轮。

## 与原版的差异
| 原版 | 现在 |
|---|---|
| 三类用途走商业网关，按用途选不同供应商 | 全部本地 Qwen，用途只影响温度、思考、长度、是否用小模型 |
| 无 `creative` | 新增，创作助手用 |
| 原版靠正则过滤规划文字泄漏 | 改为 `retract` 事件，见 [对话运行与编排](../copilot/chat-runtime.md) |

## 排查
- 所有对话都返回「AI 服务暂时不可用：本地模型服务未启动」→ `OLLAMA_BASE_URL` 连不上；先看 `GET /api/health` 的 `llm` 字段，再 `curl <地址>/api/tags`。
- 返回「模型尚未下载完成」→ `OLLAMA_MODEL` 在 Ollama 里不存在；`ollama list` 对照，或 `ollama pull`。
- 追问建议永远是同样三条 → 走了兜底：很可能是 `json: true` 在 node-llama-cpp 上输出了非法 JSON，见上文；在本地临时去掉 `json: true` 对比一下即可确认。
- 回答里夹着 `<think>` 原文 → 流里靠 `splitThink` 按块分流，标签文字本身被拆在两个块里（如 `<thi` + `nk>`）时识别不出，会当正文发给前端；落库前的 `stripThink` 能清掉成对的标签，所以刷新后历史里是干净的。
- 开了 `OLLAMA_THINK` 后创作助手变慢 → `creative` 也会思考，目前没有按用途单独开关。
- 上下文被截断、模型「忘了」前面的内容 → 调大 `OLLAMA_NUM_CTX`，并确认显存够；`keepAlive` 过期后第一次请求会慢。
