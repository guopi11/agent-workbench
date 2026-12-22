---
title: 轻加工后台 worker
type: worker
summary: Nitro 插件每 2 秒推进渲染、字幕识别、人声分离三类任务；渲染 worker 的领取、租约、心跳、重试、超时与卡死回收
files:
  - server/plugins/lightedit-worker.ts
  - server/lightedit/render/worker.ts
tables: [ExportTask, SubtitleItem, SeparationTask]
env: [DISABLE_WORKER, LIGHTEDIT_RENDER_CONCURRENCY, LIGHTEDIT_RENDER_TIMEOUT_MIN]
keywords: [worker, 渲染 worker, 后台任务, 轮询, 租约, leaseUntil, 心跳, SKIP LOCKED, 并发, 卡死, 超时, 重试, attempt, workerId, 进度, Redis 进度, DISABLE_WORKER, HighlightExportPollJob, MediaWorkflowPollJob]
related: [lightedit/render-pipeline.md, lightedit/export-tasks.md, lightedit/subtitle-recognition.md, lightedit/vocal-separation.md]
owner: S1
updated: 2026-12-22
---

# 轻加工后台 worker

## 触发方式
`server/plugins/lightedit-worker.ts` 是一个 Nitro 插件，随服务启动，`setInterval` 每 **2 秒**一轮。三个任务各自独立，各带一个 `busy` 标记防叠加：

| 名称 | tick 函数 | 所在文件 | tick 的行为 |
|---|---|---|---|
| `render` | `tickRenderWorker` | `render/worker.ts`（本篇主讲） | 领取后**立刻返回**，渲染在后台 Promise 里跑，所以下一轮仍能继续领取，直到并发上限 |
| `subtitle` | `tickSubtitleWorker` | `subtitle-service.ts`，见 [字幕识别](subtitle-recognition.md) | 领取最多 4 条并 `await` 全部处理完才返回，`busy` 期间不会开新一轮 |
| `separation` | `tickSeparationWorker` | `separation-service.ts`，见 [人声分离](vocal-separation.md) | 与渲染相同，领取后立刻返回 |

每一轮先 `await initPrisma()`，失败就打印 `[lightedit-worker] 数据库未就绪` 并跳过本轮；某个 tick 抛错只打 `[lightedit-worker] <name> tick failed`，不影响另外两个。

- `DISABLE_WORKER=true` 关闭本插件，同时也关闭 `generate-worker`、`aivideo-worker` 两个插件，是全局开关。用于多实例部署时只让一个实例跑后台任务，或测试时不想让任务被推进。
- 插件没有「启动时立即补扫」，第一轮在启动后 2 秒；崩溃前遗留的任务靠租约过期被后续轮次领走。
- 服务关闭时（Nitro `close` 钩子）只清掉定时器，**不会等正在跑的渲染结束**，也不会主动把任务放回队列，靠租约过期恢复。

## 领取与租约（渲染）
领取是一条 SQL，时间由应用传参（不用数据库 `now()`，数据库时区不是 UTC 时会差 8 小时）：

```sql
UPDATE "ExportTask" SET status = 1, "leaseUntil" = $租约, "workerId" = $id, attempt = attempt + 1,
       progress = 0, "renderStage" = 'probe', "renderStartedAt" = $now, "updatedAt" = $now
 WHERE id IN (
   SELECT id FROM "ExportTask"
    WHERE source = 'recreate' AND attempt < 3
      AND (status = 0 OR (status = 1 AND ("leaseUntil" IS NULL OR "leaseUntil" < $now)))
    ORDER BY "createdAt", id LIMIT $空闲槽位 FOR UPDATE SKIP LOCKED)
RETURNING id, attempt
```

- `FOR UPDATE SKIP LOCKED` 让多个实例同时领取不会拿到同一行；先进先出（`createdAt, id`）。
- 租约 2 分钟，渲染期间每 **15 秒**续约一次（同一条 `UPDATE` 顺带写进度）。所以进程被杀后，任务最多 2 分钟后可被重新领取。
- `attempt` 在**领取时**加 1，所以「第 N 次渲染」指第 N 次被领取，包括崩溃后被抢走的那些。
- `WORKER_ID = 主机名:进程号:随机 6 位十六进制`，进程内唯一。进入 `runTask` 后先确认库里的 `status = 1` 且 `workerId` 是自己，否则放弃。
- 之后**每一次**写库的条件都带 `{ id, status: 1, workerId }`。条件不满足（行已被别人接手、被改了状态）就是「租约丢失」：设置 `abortReason = 'lost'`，中止本地 ffmpeg，**不写任何结果**。

## 处理步骤（渲染）
1. 读任务，校验归属。
2. `withTempDir('le-render-<id>')` 里调 [渲染管线](render-pipeline.md) 的 `renderExport`，传入 `AbortSignal`、`deadline`（开始时间 + 超时）和进度回调。
3. 管线返回后设阶段 `finalize`、进度 96，立刻写库一次。
4. `saveFile(out.mp4, { source: 'render', move: true })` 移进 `MEDIA_DIR` 并写 `MediaFile`（`meta` 带 `exportTaskId / taskNo / warnings / renderVersion`）。
5. `extractCover` 抽封面，**失败不影响成功**（`resultCoverUrl` 为空）。
6. 带条件地写 `status = 2`、`progress = 100`、`renderStage = 'done'`、`resultVideoUrl / resultCoverUrl / resultMediaId / resultMeta`，清空 `errorMessage` 和 `leaseUntil`。写不进去（`count = 0`）只打一条 warn：成片文件已经落盘但任务不归本进程，会留下一个没人引用的 `MediaFile`。
7. `finally`：清定时器、停心跳、删 Redis 进度 key。

进度写入频率：回调里 Redis 最多每秒一次，数据库最多每 3 秒一次，加上 15 秒一次的心跳强制写。

## 状态迁移
| 从 | 到 | 条件 | 写入 |
|---|---|---|---|
| 0 | 1 | 领取（`attempt < 3`） | `leaseUntil / workerId / attempt + 1 / progress = 0 / renderStage = probe / renderStartedAt` |
| 1 | 1 | 租约过期、`attempt < 3`，被任意 worker 重新领取 | 同上 |
| 1 | 2 | 渲染成功 | 见上 |
| 1 | 0 | 失败，错误可重试且 `attempt < 3` | `renderStage = queued`、`progress = 0`、`workerId = null`、`leaseUntil = null`、`errorMessage = 第 N 次渲染失败，等待重试：…` |
| 1 | 3 | 失败，错误不可重试，或 `attempt ≥ 3` | `renderStage = failed`、`errorMessage`（≤ 4000 字符，取尾部）、`renderFinishedAt` |
| 1 | 3 | 超时 | `errorMessage = 渲染超时（N 分钟）已终止`，**不重试** |
| 1 | 3 | 租约过期且 `attempt ≥ 3`（`sweepExhausted`，每个 tick 开头执行） | `errorMessage = 渲染进程中断（已尝试 3 次），请重新提交导出` |
| 1 | — | 租约丢失 | 不写，只打 `[lightedit-render] 租约丢失，已中止` |

## 重试、超时与清理
- **最多 3 次领取**（首次 + 重试 2 次），常量 `RENDER_MAX_ATTEMPTS`。重试没有退避，回到队列后下一轮（2 秒内）就可能被领走。
- 可重试判定：不是 `RenderError`，或 `RenderError.retryable = true`。**阶段 B 的 ffmpeg 失败、数据库写失败、`saveFile` 失败都算可重试**，所以确定性错误会重试满 3 次。
- 超时：`LIGHTEDIT_RENDER_TIMEOUT_MIN`（默认 40，1~1440）。两处同时生效：worker 的 `setTimeout` 触发 `AbortController`；管线里每条 ffmpeg 的超时 = 距 `deadline` 的剩余时间（至少 5 秒）。
- 中间文件：全部在临时目录里，`withTempDir` 结束时删除。进程被硬杀时临时目录会残留在系统临时目录（`le-render-<id>` 前缀），没有人清理。
- 阶段 A 缓存 `MEDIA_DIR/.render-cache` 不属于任务，不随任务清理，且目前没有自动清理（见 [渲染管线](render-pipeline.md)）。

## 并发与资源
- `LIGHTEDIT_RENDER_CONCURRENCY` 默认 **1**（1~16），是**单进程**上限：`running` 是模块级变量。多实例时总并发 = 实例数 × 该值。
- 一个渲染任务同时跑最多 `LIGHTEDIT_SEGMENT_CONCURRENCY`（默认 2）个片段编码进程，之后一个合成进程；x264 本身吃满多核。并发调高前先看机器核数。
- 字幕识别每轮最多 4 条，人声分离并发写死 2（常量 `CONCURRENCY`）。这三类任务共用一个 Node 进程和同一批 CPU。

## 配置
| 环境变量 | 默认值 | 作用 |
|---|---|---|
| `DISABLE_WORKER` | 空 | `true` 时本插件及另两个 worker 插件都不启动 |
| `LIGHTEDIT_RENDER_CONCURRENCY` | 1 | 单进程同时渲染的任务数，1~16 |
| `LIGHTEDIT_RENDER_TIMEOUT_MIN` | 40 | 单任务超时（分钟），1~1440 |
| `LIGHTEDIT_SEGMENT_CONCURRENCY` | 2 | 阶段 A 并行片段数，见 [渲染管线](render-pipeline.md) |

## 观测
- 日志前缀：`[lightedit-worker]`（插件）、`[lightedit-render]`（渲染）、`[subtitle-worker]`、`[separation-worker]`。渲染失败打一行 `[lightedit-render] 失败 <id> attempt=N <首行错误>`。
- 数据库：`ExportTask.status / progress / renderStage / attempt / workerId / leaseUntil / errorMessage`。`renderStage` 取值 `queued → probe → segments → compose → finalize → done`，失败为 `failed`。看卡在哪个阶段先看它，再看 `leaseUntil` 是否还在往后走（心跳正常每 15 秒刷新一次）。
- Redis：`agent:lightedit:export:progress:<id>`（hash：`pct / stage / at`，1 小时过期，任务结束删除）。**目前没有任何接口读它**，接口返回的进度来自数据库（最多滞后 3 秒），它只用来人工看实时进度。
- 渲染报告在 `resultMeta`：`renderMs`、`timings`（探测 / 阶段 A / 阶段 B 毫秒）、`cacheHits`、`attempt`、`warnings`。

## 排查
- 任务一直停在 0 → ① `DISABLE_WORKER=true`；② 服务日志里有 `数据库未就绪`；③ 并发槽被占满（`running` 已达上限，前面的任务还在渲染，默认一次只渲一个）；④ `attempt` 已经是 3 但状态还是 0（只会出现在人工改过库的情况，领取条件要求 `attempt < 3`）。
- 任务一直停在 1、`leaseUntil` 不再变化 → 进程已死。2 分钟后会被领走；`attempt` 已满 3 则被 `sweepExhausted` 置 3。
- 任务在 0 和 1 之间反复 → 在重试，看 `errorMessage`（「第 N 次渲染失败，等待重试：…」）和服务日志。
- 失败文案「渲染进程中断（已尝试 3 次），请重新提交导出」→ 前几次都是进程被杀或租约丢失，不是 ffmpeg 报错。
- 失败文案「渲染超时（40 分钟）已终止」→ 素材太长或机器太慢；调大 `LIGHTEDIT_RENDER_TIMEOUT_MIN`，或降并发。
- 日志「租约丢失，已中止」→ 数据库写慢到心跳没按时落库（租约 2 分钟被别的 worker 抢走），或有人手工改了任务状态。
- 日志「任务已不归本 worker，结果未写回」→ 同上，且成片已经落盘，会多出一个无人引用的渲染产物。
- 进度在 95~96 停一会儿再到 100 → 正常，这段是落盘、探测成片、抽封面，管线本身已经结束。
- 开发环境热重载后任务卡住 → 旧进程被替换，旧租约要等过期（最多 2 分钟）。
