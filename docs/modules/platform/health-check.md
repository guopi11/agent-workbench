---
title: 健康检查接口
type: api
summary: GET /api/health 并行检查数据库、Redis、本地模型（含模型是否已下载），总是返回 200
files:
  - server/api/health.get.ts
apis:
  - GET /api/health
tables: []
env: [OLLAMA_BASE_URL, OLLAMA_MODEL, OLLAMA_FAST_MODEL]
keywords: [健康检查, health, HEALTHCHECK, 数据库, Redis, Ollama, 模型未下载, 存活探针, 就绪探针]
related: [platform/llm.md, platform/platform-overview.md]
owner: 集成
updated: 2026-12-22
---

# 健康检查接口

权限：无需登录，不限流。运维脚本、Docker 的 `HEALTHCHECK`、冒烟测试都在用。

## 接口一览
| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/api/health` | 三个依赖是否可用 |

## GET /api/health
- 请求：无参数。
- 响应（HTTP 状态码**永远是 200**，好坏看 `ok` 字段）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `ok` | boolean | `db.ok && redis.ok && llm.ok` |
| `db` | `{ ok, detail }` | 执行 `SELECT 1`；失败时 `detail` 是错误信息 |
| `redis` | `{ ok, detail }` | `PING`；成功时 `detail` 是 `PONG` |
| `llm` | `{ ok, detail, model }` | 见下；`model` 是配置的主模型名，不管成不成功都有 |

- 三项并行检查，互不影响。
- 模型检查：请求 `<OLLAMA_BASE_URL>/api/tags`，超时 3 秒；取返回的模型名列表，要求 `OLLAMA_MODEL` 以及（配了的话）`OLLAMA_FAST_MODEL` 都在里面（名字相等，或等于 `名字:latest`）。缺任何一个就失败，`detail` 是「模型未下载：xxx」。成功时 `detail` 是 `{ models: [...] }`。
- 没有检查「模型是否已加载进显存」，也不会触发一次推理，所以通过只说明服务在、模型文件在。
- 不读 Prisma 的表，不碰业务数据。

| 失败场景 | `ok` | `detail` |
|---|---|---|
| 数据库连不上 | `db.ok = false` | 驱动的错误信息 |
| Redis 连不上 | `redis.ok = false` | 错误信息 |
| Ollama 没启动、超时 | `llm.ok = false` | `fetch failed` 等 |
| 模型没下载 | `llm.ok = false` | 模型未下载：qwen3.5:9b |

## 约束与注意
- **总是 200**：Dockerfile 里 `HEALTHCHECK` 用 `curl -fs`，只在连接失败或 4xx / 5xx 时才算不健康。数据库、Redis、模型全挂了容器也仍然是 healthy，它只能说明 Node 进程在响应。要做就绪探针，必须解析响应体里的 `ok`。
- `detail` 里是原始错误信息，匿名可读，可能带出主机名和端口。对公网开放时要在反向代理上限制来源。
- Redis 的 `ping` 用的是共享连接，`maxRetriesPerRequest: 3`，Redis 宕机时请求会等重试结束才失败，响应可能要几秒。
- 任何请求都会先经过 `server/middleware/00.prisma.ts` 等待 Prisma 初始化，见 [Prisma 客户端](prisma-client.md)；初始化失败时连这个接口也会 500。

## 使用方
| 谁 | 怎么用 |
|---|---|
| `Dockerfile` 的 `HEALTHCHECK` | 每 30 秒 `curl -fs http://localhost:3000/api/health`，启动宽限 30 秒 |
| `scripts/smoke-test.ts` | 断言 `db.ok`、`redis.ok`，以及（没设 `SKIP_LLM` 时）`llm.ok` |
| `verify/docker-setup/up-windows-gpu.ps1`、`run-tests.ps1` | 启动后在容器里 `curl` 一次，把结果写日志 |

## 排查
- `llm.ok` 为 false，`detail` 是 `fetch failed` → 容器访问不到 `OLLAMA_BASE_URL`；Windows GPU 方案里宿主机地址每次启动会变，用 `up-windows-gpu.ps1` 重新探测，见 [平台总览](platform-overview.md)。
- `llm.detail` 是「模型未下载」→ `ollama list` 对照 `OLLAMA_MODEL` 与 `OLLAMA_FAST_MODEL`；只配了 `OLLAMA_FAST_MODEL` 但没下载也会失败。
- 本机模型服务不是真 Ollama（`verify/llama-ollama.mjs`）时，`/api/tags` 里的名字要与 `OLLAMA_MODEL` 一致，否则会误报未下载。
- `db.ok` 为 false → 先确认 `NUXT_DATABASE_URL`（生产）或 `DATABASE_URL`（开发）；其次看 PostgreSQL 容器是否健康。
- 容器显示 healthy 但页面打不开接口 → 见上面「总是 200」；直接 `curl` 看响应体。
