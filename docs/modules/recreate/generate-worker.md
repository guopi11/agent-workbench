---
title: 生成任务后台 worker
type: worker
summary: Nitro 插件每 2 秒推进一轮：领取排队结果、按模拟耗时判成功 / 失败并结算或退款、补偿放置失败的结果卡
files:
  - server/plugins/generate-worker.ts
tables: [GenerateResult, GenerateTask, PointsLedger, PersonalAsset, CanvasChange, RecreateProject, User]
env: [DISABLE_WORKER]
keywords: [生成 worker, 后台任务, tickGenerateWorker, finishResult, 补偿放置, placed, 超时, 退款, 结算, 模拟耗时, 失败测试, SKIP LOCKED, 排队中, 生成中, RecreateGenerateWorker, RecreateAgentPlacementTask, DISABLE_WORKER, 卡片状态不更新]
related: [recreate/generate-service.md, recreate/canvas-model.md, lightedit/render-worker.md, platform/ffmpeg-synth.md]
owner: 集成
updated: 2026-12-22
---

# 生成任务后台 worker

> 文件分工：`server/plugins/generate-worker.ts`（本篇主讲）只有定时器。每一轮干的活 `tickGenerateWorker`、`finishResult`、`produceMockMedia` 都在 `server/recreate/generate.ts` 里，那个文件归 [生成服务](generate-service.md) 主讲，本篇讲它们的运行行为。

## 触发方式
- Nitro 插件随服务启动，`setInterval` 每 **2 秒**调一次 `tickGenerateWorker()`；`running` 标记防叠加（上一轮没结束，这一轮直接跳过）。
- 每轮先 `await initPrisma()`；任何异常只打 `[generate-worker] tick failed`，不影响下一轮。
- `DISABLE_WORKER=true` 时插件直接返回，**生成、轻加工、AI 视频三个 worker 都会一起关闭**（三个插件各自读这个开关）。
- 没有启动时补扫：第一轮在启动后 2 秒。服务重启前遗留的 `generating` 结果由下一轮接着判（见“超时”）。
- 服务关闭（`close` 钩子）只清定时器，不等当前一轮结束。

## 领取与推进
一轮 `tick` 依次做三步，**串行**：

**1. 领取（queued → generating）**
```sql
UPDATE "GenerateResult" SET status = 'generating', "startedAt" = $now, attempts = attempts + 1
 WHERE id IN (SELECT id FROM "GenerateResult" WHERE status = 'queued' AND placed = true
              ORDER BY "createdAt" LIMIT 10 FOR UPDATE SKIP LOCKED)
RETURNING id
```
- 只领 `placed = true` 的结果：画布上还没有卡片的不开工。每轮最多 10 个，先进先出。
- 时间由应用传入，不用数据库 `now()`：列是不带时区的 `timestamp`，Prisma 按 UTC 读写，数据库时区不是 UTC（如 Asia/Shanghai）时 `now()` 会差 8 小时，任务永远判不到完成。
- 领到后对每个结果发 `result.update { status: 'generating' }`，画布卡片从“排队中”变“生成中”。
- **没有租约和心跳**：`generating` 的行不会被“重新领取”，只会走下面的第 2 步结束。

**2. 判定完成（generating → succeeded / failed）**
- 取最多 50 个 `generating`（无排序、无锁）逐个处理：
  - 已运行时间 > 超时（图片 **10 分钟**、视频 **60 分钟**，从 `startedAt` 算）→ 失败，原因 `生成超时，积分已退回`；
  - 否则按结果 ID 算一个固定的“模拟耗时”（ID 的哈希落在区间内）：图片 3~7 秒，视频 8~15 秒。没到就留给下一轮；
  - 到了：提示词包含「失败测试」→ 失败，原因 `模拟失败：提示词包含「失败测试」，积分已退回`；否则成功。
- 用哈希而不是随机数，是为了同一个结果每一轮判断结果一致、不会“先到时间又没到”。
- **实际完成时间 ≈ 模拟耗时 + 0~2 秒（tick 间隔）+ FFmpeg 合成 1~3 秒**。多个结果在同一轮完成时是逐个 `await`，一个视频合成几秒，后面的要排队；这期间不会领取新的任务（第 1 步在同一轮的开头）。

**3. 补偿放置（原版 `RecreateAgentPlacementTask`）**
- 取 `placed = false` 且创建超过 **30 秒**的结果（最多 20 个），重新 `result.place`（来源 `system`），成功置 `placed = true`。
- 放置抛**任何**异常 → 先置 `placed = true`，再按失败收尾：原因 `画布上的素材组已不存在，无法放置结果，积分已退回`，退款。设计意图是素材组被删后不要让这批结果永远占着“同时生成 8 个”的名额；代价是**瞬时的数据库错误也会被当成素材组不存在而退款失败**。

## 结果收尾（`finishResult`）
- 成功：合成成品 → 再确认该结果仍是 `generating`（合成要几秒，期间可能已被别处处理）→ 新建 `PersonalAsset` → 事务内把结果置 `succeeded`（`url / cover / assetId / finishedAt`）并写一条 `settle` 流水 → 发 `result.update` 更新画布卡片。
- 失败：事务内把结果置 `failed`（`failReason / finishedAt`）、给用户加回单价、写 `refund` 流水 → 发 `result.update`。
- 最后：任务下已没有 `queued` / `generating` 的结果，则 `GenerateTask.status = finished`。
- 已经是 `succeeded` / `failed` 的结果进来直接返回。

## 状态迁移
| 对象 | 从 | 到 | 条件 | 写入 |
|---|---|---|---|---|
| `GenerateResult` | `queued` | `generating` | 已放置且被领取 | `startedAt`、`attempts + 1` |
| | `generating` | `succeeded` | 到模拟耗时、提示词不含「失败测试」 | `url / cover / assetId / finishedAt`；`settle` 流水；`PersonalAsset` |
| | `generating` | `failed` | 超时，或提示词含「失败测试」 | `failReason / finishedAt`；`refund` 流水；用户积分 + 单价 |
| | `queued`（未放置） | `failed` | 补偿放置抛异常 | 同上，`placed = true` |
| `GenerateTask` | `running` | `finished` | 所有结果结束 | |

## 重试、超时与清理
- **没有重试**。`attempts` 只在领取时加 1，没有任何逻辑读它；结果失败就是最终失败，用户要重试得重新提交（助手的 `retry_generation` 或页面再点一次生成），重新扣费。
- 超时：图片 10 分钟、视频 60 分钟，常量写在 `generate.ts`（`IMAGE_TIMEOUT_MINUTES`、`VIDEO_TIMEOUT_MINUTES`），**不是环境变量**。mock 几秒就完成，实际只会在“服务停了很久再启动”时触发：停机时间超过超时的 `generating` 结果，重启后会被判失败并退款，而不是补完成。
- 画布卡片更新失败（`updateResultNode` 抛错）只打 `[generate] update node failed` 警告，**不重试**：数据库里的结果已是终态，但画布卡片可能停在“生成中”。
- 没有清理：`GenerateTask / GenerateResult` 永久保留；成品文件保存在 `MEDIA_DIR`，没有回收。

## 并发与资源
- 单进程同一时刻只有一轮在跑，每轮最多领取 10 个。成品合成在轮内逐个 `await`，所以同一时刻最多一个 FFmpeg 合成，没有单独的并发参数。
- 与轻加工渲染 worker 共用同一个 Node 进程和 CPU；合成视频是 CPU 密集的短任务。
- **多实例**：第 1 步靠 `SKIP LOCKED` 是安全的；第 2、3 步没有锁，两个实例可能同时处理同一个 `generating` 结果，失败分支没有“仍是 generating”的条件，**可能重复退款**；成功分支虽然有一次确认，但确认和写入之间不是原子的。部署多实例时用 `DISABLE_WORKER=true` 只留一个实例跑后台任务（与 [轻加工 worker](../lightedit/render-worker.md) 同样的建议）。

## 配置
| 环境变量 / 常量 | 默认值 | 作用 |
|---|---|---|
| `DISABLE_WORKER` | 空 | `true` 时不启动本插件（同时关闭另两个 worker 插件） |
| `USER_MAX_RUNNING`（常量） | 8 | 提交时的同时生成上限，见 [生成服务](generate-service.md) |
| `IMAGE_TIMEOUT_MINUTES` / `VIDEO_TIMEOUT_MINUTES`（常量） | 10 / 60 | 单个结果的超时 |
| `MOCK_IMAGE_MS` / `MOCK_VIDEO_MS`（常量） | 3~7 秒 / 8~15 秒 | mock 的模拟耗时区间 |

## 观测
- 日志前缀：`[generate-worker]`（插件）、`[generate]`（`place failed, will be compensated`、`compensation failed`、`update node failed`、`生成 mock 媒体失败，退回 SVG 占位图`）。
- 数据库：`GenerateResult.status / startedAt / placed / failReason`，`GenerateTask.status`，`PointsLedger`（按 `taskId`）。
- 画布：`CanvasChange` 里 `source = 'system'` 的行，`opType` 为 `result.place` / `result.update`。

## 排查
- 结果一直“排队中” → ① `DISABLE_WORKER=true`，或服务日志里反复出现 `[generate-worker] tick failed`；② 结果的 `placed = false`：看日志 `place failed`，30 秒后补偿；③ 该用户之前的结果还在合成，一轮被占满。
- 结果一直“生成中” → 看 `startedAt` 距现在多久：几秒内属正常；超过 1 分钟说明 worker 停了（进程重启 / 被关）。图片 10 分钟、视频 60 分钟后会自动失败退款。
- 数据库里是 `succeeded`，画布卡片仍是“生成中” → `updateResultNode` 失败了（日志 `update node failed`）或卡片已被用户删除；成品在个人资产里能找到（名称 `<用途>-<结果ID前6位>`）。
- 退款了两次（`refund` 流水出现重复）→ 多实例同时跑了 worker，见上。
- 失败原因是“画布上的素材组已不存在” → 素材组确实被删了，或放置时遇到数据库瞬时错误（两者无法区分）。
- 积分被扣但结果既没成功也没失败 → 看 `GenerateResult.status`；`generating` 超时后才会退款。
