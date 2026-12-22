---
title: 平台总览
type: overview
summary: 目录结构、runtimeConfig 与 NUXT_ 变量约定、Redis key 前缀、限流、参数校验工具、Docker 启动流程
files:
  - nuxt.config.ts
  - Dockerfile
  - docker-entrypoint.sh
  - server/utils/redis.ts
  - server/utils/rate-limit.ts
  - server/utils/params.ts
env: [DATABASE_URL, REDIS_URL, OLLAMA_BASE_URL, OLLAMA_MODEL, OLLAMA_FAST_MODEL, OLLAMA_THINK, OLLAMA_NUM_CTX, AGENT_ENABLED, GENERATE_PROVIDER, MEDIA_DIR, SEED_ON_START]
keywords: [目录结构, runtimeConfig, NUXT_, 环境变量, Redis, key 前缀, 限流, rateLimit, intParam, Docker, entrypoint, 自动导入, 总览]
related: [platform/auth-and-permissions.md, platform/prisma-client.md, platform/llm.md, platform/media-storage.md, data/database-overview.md]
owner: 集成
updated: 2026-12-22
---

# 平台总览

这篇讲「所有功能共用的底座」：代码放在哪、配置怎么进来、Redis 里有什么、限流怎么做。具体功能看各自的文档，入口见 [INDEX](../INDEX.md)。

## 职责与边界
- 提供运行环境约定：Nuxt 4（SPA，`ssr: false`）+ Nitro 服务端 + PostgreSQL（Prisma 7）+ Redis + 本地 Ollama。
- 不含业务。登录与权限见 [登录与权限](auth-and-permissions.md)，Prisma 初始化见 [Prisma 客户端](prisma-client.md)，模型调用见 [LLM 封装](llm.md)。

## 目录结构
```
web/
  app/               前端。app.vue、layouts/、middleware/、pages/、components/、composables/、utils/
  server/
    api/             接口，文件名即路由：foo/bar.post.ts → POST /api/foo/bar，[id] → :id
    routes/          不带 /api 前缀的路由：/media/*、/mock-media/:file
    middleware/      每个请求前执行（00.prisma.ts）
    plugins/         Nitro 插件：00.prisma.ts，以及 aivideo / generate / lightedit 三个后台 worker
    utils/           服务端工具，自动导入（接口文件里不写 import 就能用 prisma、useRedis、requireUser）
    agent/           LangGraph 编排：copilot/（数据分析助手）、recreate/（创作助手）
    lightedit/ aivideo/ recreate/   各功能的服务层
    generated/prisma Prisma 生成的客户端，已加入 .gitignore，由 prisma generate 产出
  shared/            前后端共用的类型与常量（lightedit.ts、aivideo.ts、canvas.ts）
  prisma/            schema、迁移、种子
  scripts/           冒烟与评测脚本、docs-index.mjs、dev-env.mjs
```
`prisma/` 的详细说明见 [数据库总览](../data/database-overview.md)。
- `app/utils/*`、`app/composables/*`（顶层文件）由 Nuxt 自动导入；**子目录里的 composables 不会自动导入**（`app/composables/aivideo/`、`light-edit/`），要显式 `import ... from '~/composables/...'`。
- `server/utils/` 里的文件靠自动导入互相引用，所以文件之间几乎没有 import。种子脚本（tsx，不在 Nitro 里）要用其中的 `ffmpeg.ts`、`media.ts`、`media-synth.ts`，它们因此被写成不依赖 Nitro 运行时，见 [FFmpeg 与媒体合成](ffmpeg-synth.md)。

## runtimeConfig 与 NUXT_ 变量约定
`nuxt.config.ts` 的 `runtimeConfig` 默认值写成 `process.env.X || 默认值`。这个表达式在 **构建（`nuxt build`）时求值并写进产物**，开发模式下则在启动时求值。后果：

- 生产环境（Docker）里，只设 `DATABASE_URL` 不会改变应用连接的库，应用会照旧连构建时的 `localhost`。要覆盖必须设 **`NUXT_` + 键名转大写下划线**，Nitro 在启动时用它覆盖 `runtimeConfig`。
- 所以 compose 里同一个值设两遍：`DATABASE_URL`（给 `prisma migrate`、种子脚本、入口脚本，它们直接读 `process.env`）和 `NUXT_DATABASE_URL`（给应用）。
- 媒体和 FFmpeg 相关的几项例外：`server/utils/ffmpeg.ts` 的 `readMediaConfig()` 先读 `process.env`，读不到再读 `runtimeConfig`。所以 `MEDIA_DIR`、`FFMPEG_PATH` 等在运行时直接设就生效，`NUXT_` 版本只是兜底。

| runtimeConfig 键 | 开发 / 构建时读的变量 | 生产覆盖变量 | 默认值 | 谁在读 |
|---|---|---|---|---|
| `databaseUrl` | `DATABASE_URL` | `NUXT_DATABASE_URL` | 本地 5432 的 agent 库 | Prisma、创作助手的 PostgresSaver |
| `redisUrl` | `REDIS_URL` | `NUXT_REDIS_URL` | `redis://localhost:6379/0` | `useRedis()` |
| `ollamaBaseUrl` | `OLLAMA_BASE_URL` | `NUXT_OLLAMA_BASE_URL` | `http://localhost:11434` | LLM 封装、健康检查 |
| `ollamaModel` | `OLLAMA_MODEL` | `NUXT_OLLAMA_MODEL` | `qwen3.5:9b` | 同上 |
| `ollamaFastModel` | `OLLAMA_FAST_MODEL` | `NUXT_OLLAMA_FAST_MODEL` | 空（用主模型） | 轻量用途 |
| `ollamaThink` | `OLLAMA_THINK`（仅 `'true'` 为真） | `NUXT_OLLAMA_THINK` | false | 思考模式 |
| `ollamaNumCtx` | `OLLAMA_NUM_CTX` | `NUXT_OLLAMA_NUM_CTX` | 16384 | 上下文长度 |
| `agentEnabled` | `AGENT_ENABLED`（仅 `'false'` 为假） | `NUXT_AGENT_ENABLED` | true | 两个助手的总开关 |
| `generateProvider` | `GENERATE_PROVIDER` | `NUXT_GENERATE_PROVIDER` | `mock` | **目前没有任何代码读取它**，生成一律走 mock，见 README 的「生成服务说明」 |
| `mediaDir` / `mediaUploadMaxMb` / `ffmpegPath` / `ffprobePath` / `mediaFontFile` | `MEDIA_DIR`、`MEDIA_UPLOAD_MAX_MB`、`FFMPEG_PATH`、`FFPROBE_PATH`、`MEDIA_FONT_FILE` | 对应的 `NUXT_*` | 见 [媒体存储](media-storage.md) | 媒体与 FFmpeg 工具 |

注意类型：环境变量都是字符串，Nitro 覆盖时会按 JSON 解析（`'true'`、`'16384'` 变成布尔和数字），但 `nuxt.config.ts` 里 `OLLAMA_THINK` 是 `=== 'true'` 才为真，`AGENT_ENABLED` 是 `!== 'false'` 才为真，写成 `1` / `0` 不会按预期生效。

其余服务端配置：`nitro.externals.external` 把 `pg`、`@prisma/client`、`@prisma/adapter-pg` 排除在打包之外，运行时从 `node_modules` 加载；`nitro.experimental.tasks: false`。

## Docker 启动流程
1. 构建阶段：`npx prisma generate && npx nuxt build`。
2. 运行镜像里额外带上 `prisma/`、`prisma.config.ts`、`server/generated`、`shared`、`server/utils`、`node_modules`，原因是入口脚本要跑 `prisma migrate deploy` 和种子脚本 `tsx prisma/seed.ts`，而种子会 import 这些目录。**种子脚本新增对其他 `server/` 子目录的 import，要同步改 Dockerfile 的 COPY。**
3. `docker-entrypoint.sh`：`migrate deploy` → 按 `SEED_ON_START` 决定是否种子 → 启动 `node .output/server/index.mjs`。
   - `always`：每次启动都清空并重写调试数据（会清掉用户数据）。
   - `if-empty`（compose 默认）：`"User"` 表为 0 行时才种子。查询失败时按 0 处理，也就是连不上库时也会走种子，随后种子自己会报连接错误。
   - 其他值：不种子。
4. 镜像安装 `ffmpeg` 和 `fonts-wqy-microhei`，见 [FFmpeg 与媒体合成](ffmpeg-synth.md)。
5. `HEALTHCHECK` 请求 `/api/health`，见 [健康检查](health-check.md)。

## Redis
一个进程一个共享连接（`globalThis.__redis`，`maxRetriesPerRequest: 3`，创建时立即连接）。阻塞读（`XREAD BLOCK`）必须用 `createBlockingRedis()` 拿独立连接，用完调用方自己 `disconnect()` / `quit()`，否则会卡住共享连接上的其他命令。

### key 前缀
所有 key 以 `agent:` 开头，方便与别的应用共用一个 Redis。开发环境用库号隔离（`.env.s1` 用 `/1`）。

| key | 内容 / TTL | 写入方 |
|---|---|---|
| `agent:session:<token>` | 会话 JSON，7 天 | 登录 |
| `agent:rate:<bucket>:<u用户id 或 IP>` | 计数，窗口秒数 | `rateLimit` |
| `agent:copilot:run-guard:<会话id>` | 当前运行的 runId，600 秒，`NX` | 数据分析助手 |
| `agent:copilot:cancel:<runId>` | 取消标记，600 秒 | 同上 |
| `agent:copilot:ctx:<会话id>` | 更早对话的摘要，7 天 | 同上 |
| `agent:copilot:profile:<用户id>` | 用户画像，12 小时 | 同上 |
| `agent:copilot:preview:<令牌>` | 预览令牌载荷，30 分钟 | 同上 |
| `agent:copilot:req:<用户id>:<clientRequestId>` | 幂等标记，600 秒，`NX` | 同上 |
| `agent:recreate:run:<runId>:events` | Stream，条目 ID 形如 `0-<seq>` | 创作助手 |
| `agent:recreate:run:<runId>:cancel` | 取消标记，1 小时 | 创作助手 |
| `agent:recreate:thread-lock:<threadId>` | 会话互斥锁 | 创作助手 |
| `agent:lightedit:subtitle:cache:*`、`agent:lightedit:export:progress:*` | 字幕缓存、导出进度 | 轻加工，**不经过 `rk`，直接拼字符串** |
| `agent:aivideo:create:*`、`agent:aivideo:quota:*`、`agent:aivideo:quota-req:*`、`agent:aivideo:preroll:save:*` | 创建锁、额度、保存锁 | AI 视频，同样不经过 `rk` |

`rk.generateQueue` 和 `rk.userEvents` 在 `redis.ts` 里有定义，但全仓库没有引用，是遗留的占位。

清空限流计数用 `node verify/clear-rate.mjs <库号>`（PROGRESS 里记录的做法），不要 `FLUSHDB`，会话也在同一个库里。

## 限流
`rateLimit(event, bucket, limit, windowSeconds)`：Redis 固定窗口，`INCR`，第一次计数时 `EXPIRE`。超过上限抛 429「操作过于频繁，请稍后再试」。

- 按用户限流（`u<id>`）。要先调用 `requireUser`（它会把用户放进 `event.context.user`）再调用 `rateLimit`，否则取不到用户，退回按 IP 计数。未登录接口（如登录）按 `getRequestIP(event, { xForwardedFor: true })`，取不到 IP 时所有人共用 `unknown` 桶。
- 同一个 `bucket` 名字的接口共用计数，例如数据分析助手的 `data` 与 `by-message` 共用 `copilot-preview`。
- 本范围内的阈值：

| bucket | 次数 / 窗口 | 接口 |
|---|---|---|
| `login` | 10 / 60 秒（按 IP） | `POST /api/auth/login` |
| `copilot-chat` | 10 / 60 秒 | 对话 |
| `copilot-feedback` | 100 / 60 秒 | 反馈 |
| `copilot-track` | 300 / 60 秒 | 埋点 |
| `copilot-file` | 20 / 60 秒 | 附件解析 |
| `copilot-followup` | 30 / 60 秒 | 追问换一换 |
| `copilot-preview` | 30 / 60 秒 | 预览、历史卡片重新签发 |
| `copilot-export` | 10 / 60 秒 | CSV 下载 |
| `media-upload` | 60 / 60 秒 | `POST /api/media/upload` |

其余功能（轻加工、AI 视频、前贴库、二创）的桶在各自文档里。

已知局限：
- `INCR` 与 `EXPIRE` 是两条命令。进程恰好在两者之间退出，这个 key 没有过期时间，之后该用户在该桶里会一直被限流，需手动删 key。
- 信任 `X-Forwarded-For`。没有可信反向代理时，客户端可以伪造该头绕过登录限流。

## 参数校验：intParam
`intParam(event, name, from = 'route' | 'query')` 读正整数 ID。不是安全正整数就返回 400「参数 xxx 不合法」，避免把 `NaN` 传给 Prisma 变成 500。数字 ID 的路径参数和查询参数用它（uuid 型 ID 各接口自己校验）。请求体多数接口用 zod（`readValidatedBody`），校验失败返回 400。

## 与原版的差异
| 原版 | 现在 |
|---|---|
| Spring Boot + Sa-Token | Nitro + Redis 会话，见 [登录与权限](auth-and-permissions.md) |
| `@RateLimiter` 注解 | `rateLimit()` 函数，阈值沿用 |
| MySQL + MyBatis | PostgreSQL + Prisma，见 [数据库总览](../data/database-overview.md) |
| 外部 drama-agent、Redisson 锁 | 进程内 LangGraph；锁用 `SET NX EX` |

## 排查
- 容器里应用连不上数据库或 Redis（健康检查全红，连接串是 `localhost`）→ 只设了 `DATABASE_URL` / `REDIS_URL`，没设 `NUXT_` 版本；看 `docker compose exec web env | grep NUXT_`。
- 改了 `.env` 里的 `OLLAMA_MODEL` 但生产不生效 → 构建时已写死，设 `NUXT_OLLAMA_MODEL` 后重启容器，不需要重新构建。
- 连续报 429 且换账号也一样 → 登录桶按 IP 计数，所有人经同一个反向代理时共用一个桶；看 `agent:rate:login:*`。
- 一直 429 且没有登录窗口了 → 上面说的 `INCR` 后没设过期，`TTL agent:rate:<bucket>:<id>` 返回 -1，删掉这个 key。
- 容器里种子报找不到模块 → 种子 import 了运行镜像没有复制的目录，改 Dockerfile 的 COPY。
- 同一 Redis 里看不到会话 → 开发环境按库号隔离，确认 `REDIS_URL` 末尾的库号。
