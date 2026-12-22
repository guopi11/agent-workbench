---
title: AI 视频后台 worker
type: worker
summary: 每 2 秒一轮的任务推进器：SKIP LOCKED 领取 + 5 分钟租约，mock 能力并行 4 个、本地 Qwen 全局 1 个，失败立即退额度，创建后即时派发
files:
  - server/aivideo/worker.ts
  - server/aivideo/worker-kick.ts
  - server/aivideo/handlers/common.ts
  - server/plugins/aivideo-worker.ts
tables: [AiVideoTask, AiVideoTaskItem, AiVideoProviderAttempt]
env: [DISABLE_WORKER, AIVIDEO_MOCK_CONCURRENCY]
keywords: [worker, 后台任务, 租约, SKIP LOCKED, nextPollTime, processingUntil, 并发, 文本槽, 即时派发, kick, 补偿, REFUND_PENDING, AiVideoTaskOrchestrator, XXL-Job]
related: [aivideo/task-service.md, aivideo/capabilities.md, aivideo/portraits-assets.md]
owner: S3
updated: 2026-12-22
---

# AI 视频后台 worker

## 职责与边界
- 把 `QUEUED` 的任务推进到终态：领取、调用对应 handler、清租约、约定下次轮询时间。
- 顺带推进虚拟人像状态（`tickPortraits`）和补偿退额度。
- 不做：创建、取消（在 [任务服务](task-service.md)），具体能力的步骤（在 [各能力实现](capabilities.md)）。
- 原版用 XXL-Job 周期扫描 + 事件即时派发；这里是 Nitro 插件的 `setInterval` + `kickAiVideoWorker()`。

## 触发
| 触发 | 说明 |
|---|---|
| 定时 | `server/plugins/aivideo-worker.ts` 每 2 秒 `tickAiVideoWorker()`，先 `initPrisma()`；`DISABLE_WORKER=true` 整体关闭（测试脚本里用来单独验证接口） |
| 即时 | 创建 / 重试成功后 `kickAiVideoWorker()`，50 毫秒后跑一轮。`worker.ts` 启动时注册 tick 函数，避免 `task-service ↔ worker` 循环依赖 |

`tick` 自带 `running` 标志，上一轮没结束不会叠加。

## 领取
一条 SQL 完成（`worker.ts` 的 `claim`）：
```sql
UPDATE "AiVideoTask" SET "processingUntil" = now+5min, "pollCount" = "pollCount"+1
 WHERE id IN (SELECT ... WHERE capabilityType = ANY(...) AND nextPollTime <= now
              AND (processingUntil IS NULL OR processingUntil < now)
              AND (status 非终态 OR 分镜任务终态但有待重试候选)
              ORDER BY nextPollTime LIMIT n FOR UPDATE SKIP LOCKED)
```
- 时间全部由应用传参（数据库列是不带时区的 `timestamp`，用 `now()` 会和应用时间差 8 小时，见一期 `generate.ts` 的注释）。
- 租约 5 分钟：进程崩溃后租约自然过期，下一轮会被重新领取，handler 必须能从任意中间状态继续（见各能力文档的「重启恢复」）。

## 并发
- mock 能力（分镜图、Seedance、两种解说、擦字幕）最多同时 4 个任务，`AIVIDEO_MOCK_CONCURRENCY` 可改。
- 本地 Qwen 能力（`PRE_ROLL_TEXT`、`PREROLL_ANALYSIS`）全局 1 个。互斥用进程内「文本槽」（`providers/qwen-text.ts` 的 `withTextSlot`），**创作助手和解说词生成也排同一个槽**，所以前贴文案跑着的时候解说 mock 拿不到槽就改用模板解说词。
- 多个 web 进程并行时，文本槽只在进程内有效；本项目按单进程部署设计。

## handler 公共约定（`handlers/common.ts`）
- `moveTo(task, from, to, data)`：`updateMany where id + 期望状态`，返回是否成功。**所有状态变更都用它**，被取消的任务这里会返回 false，handler 立刻 return。
- `release(taskId, delayMs)`：清租约并设 `nextPollTime = now + delay`。mock 任务每一步之间靠它「睡」一会儿，模拟供应商处理时间。
- `finish(task, status, ...)`：写终态与 `finishTime`；**失败 / 超时 / 提交未确认时立即退额度**。
- `createAttempt` / `saveOutput`：登记供应商调用（`AiVideoProviderAttempt`）和产物（`MediaFile` + `AiVideoAsset`）。

## 补偿
每 30 秒 `sweepRefunds()`：把 `quotaRefundStatus = 'REFUND_PENDING'` 的任务再退一次（Redis 暂时不可用时留下的），成功改 `REFUNDED`。

## 排查
- 任务长时间 `QUEUED`：文本槽被占（前贴文案一个候选约 30~60 秒，5~8 个候选要几分钟）；或者 worker 没启动，看日志有没有 `[aivideo-worker]`。
- 任务卡在 `PROVIDER_PROCESSING`：看 `nextPollTime` 和 `processingUntil`。`processingUntil` 在未来说明有进程正在处理，过了 5 分钟才会被重新领取。
- 日志里 `处理失败：...` + 错误码 `PROCESS_FAILED`：handler 抛了未预期的异常，任务被标 `FAILED` 并退额度；堆栈在 `[aivideo-worker] 处理任务失败`。
- 想关掉后台推进只测接口：`DISABLE_WORKER=true`。
