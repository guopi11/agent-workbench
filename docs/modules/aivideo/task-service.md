---
title: AI 视频任务服务与任务接口
type: module
summary: 任务创建（幂等 + 额度预占）、详情（owner 隔离）、历史（游标分页）、取消（分阶段规则）、候选 / 分片重试，以及每日额度；含 5 个任务与额度接口
files:
  - server/aivideo/task-service.ts
  - server/aivideo/api.ts
  - server/aivideo/schemas.ts
  - server/aivideo/common.ts
  - server/aivideo/mapper.ts
  - server/aivideo/types.ts
  - server/aivideo/resolve.ts
  - server/aivideo/quota.ts
  - server/api/ai-video/tasks.get.ts
  - server/api/ai-video/tasks/
  - server/api/ai-video/quota.get.ts
apis:
  - GET /api/ai-video/tasks
  - GET /api/ai-video/tasks/get
  - POST /api/ai-video/tasks/cancel
  - POST /api/ai-video/tasks/items/retry
  - GET /api/ai-video/quota
tables: [AiVideoTask, AiVideoTaskItem, AiVideoProviderAttempt, AiVideoVirtualPortraitUsage]
env: [AIVIDEO_QUOTA_ENABLED, AIVIDEO_QUOTA_DAILY, AIVIDEO_QUOTA_WHITELIST]
keywords: [任务, 创建, 幂等, requestId, requestHash, 额度, 预占, 退额度, 取消, 重试, 历史, 游标分页, 详情, AiVideoTaskServiceImpl, quota, REFUND_PENDING, canonicalJson]
related: [aivideo/overview.md, aivideo/worker.md, aivideo/capabilities.md, aivideo/portraits-assets.md]
owner: S3
updated: 2026-12-22
---

# AI 视频任务服务与任务接口

## 职责与边界
- 把六项能力的「创建 / 查询 / 取消 / 重试 / 历史 / 额度」收在一处。创建只落库，**不跑生成**；生成由 [worker](worker.md) 推进。
- 各能力的创建接口（`/pre-roll/text-tasks` 等）和它们的详情接口在 [各能力实现](capabilities.md)，它们都是 `api.ts` 里 `createTaskHandler` / `taskDetailHandler` 工厂生成的薄壳，最终都调到这里。

## 文件地图
| 文件 | 职责 |
|---|---|
| `server/aivideo/task-service.ts` | `createAiVideoTask` / `getTaskDetail` / `listHistory` / `cancelTask` / `retryItem` |
| `server/aivideo/api.ts` | 权限码常量（`AIVIDEO_PERM` 等）、创建与详情的处理器工厂；创建限流 30 次 / 分钟 / 能力 |
| `server/aivideo/schemas.ts` | 六项能力的请求校验，返回规范化 payload（进 hash，也是快照基础）；文案与原版一致 |
| `server/aivideo/common.ts` | `bad()` / `notFound()`、`canonicalJson`、`sha256`、镜头校验 `validateShots`、英文词数、mock 判定 |
| `server/aivideo/resolve.ts` | 创建时把引用解析并冻结：分镜候选 → 资产 ID（保留回链）、虚拟人像 → providerAssetId（写使用记录）、本人已验证资产 |
| `server/aivideo/mapper.ts` | 数据库行 → 对外详情（各能力专属字段，ID 全部转字符串） |
| `server/aivideo/types.ts` | 兼容扩展：`PREROLL_ANALYSIS`、能力分组（文本 / mock）、`NON_TERMINAL`、候选统计 |
| `server/aivideo/quota.ts` | 每日额度（Redis + Lua） |

## 创建流程
1. 校验登录与权限、限流，读 JSON。
2. `prepare()` 按能力调 `schemas.ts` 的 `validateXxx`，得到规范化 payload。
3. `requestHash = sha256(canonicalJson(payload))`。同 `(userId, capability, requestId)` 已存在：hash 相同返回原任务，不同 409。
4. 抢创建锁 `agent:aivideo:create:{capability}:{userId}:{requestId}`（10 秒，防同一请求并发创建）。
5. 解析引用生成快照（`resolve.ts`）。Seedance 的参考图可以是分镜候选、虚拟人像、本人资产；快照一旦写入就不再变，后面删了人像也不影响已建任务。
6. 计额度的能力先 `reserveQuota`，建任务成功后 `confirmQuota`；建任务失败 `refundQuota`。
7. 写 `AiVideoVirtualPortraitUsage`（人像删除保护），`kickAiVideoWorker()` 立即派发一轮。
8. 返回 `{ taskId, status: 'QUEUED' }`。

## 额度
- 只有 `SEEDANCE_VIDEO`、`VOLCANO_NARRATION`、`TENCENT_NARRATION` 计额度（`QUOTA_ROUTE_OF`），共用每日上限，各自计数。
- 配置走进程环境变量：`AIVIDEO_QUOTA_ENABLED`（默认 true）、`AIVIDEO_QUOTA_DAILY`（默认 20）、`AIVIDEO_QUOTA_WHITELIST`（逗号分隔 userId，白名单不限额）。
- Redis：计数 `agent:aivideo:quota:{userId}:{yyyyMMdd(UTC+8)}:{route}`，TTL 3 天；请求索引 `agent:aivideo:quota-req:{userId}:{route}:{requestId}`，值 `STATE|指纹|日期|时间`，TTL 90 天。预占和状态切换都是 Lua 脚本，保证原子。
- 状态：`RESERVED` → `CONFIRMED`；失败 `REFUNDED`（计数减 1，只退一次）；预占超过 10 分钟没确认视为 `UNCERTAIN`，放行但不再计数。
- 失败任务**由 worker 立即退**；`getTaskDetail` 里的 `ensureQuotaRefund` 是兜底，退回失败记 `REFUND_PENDING`，worker 每 30 秒补偿一次。
- `GET /api/ai-video/quota` 返回 `{ quotaDate, enabled, whitelisted, seedance, volcanoNarration, tencentNarration }`，每项 `{ limit, used, remaining, unlimited }`；白名单或关闭额度时 `remaining = null`。

## 取消规则
| 取消时状态 | `quotaConsumed` | 退额度 | 远端取消 |
|---|---|---|---|
| `QUEUED` / `PREPARING` | false | 立即退 | `NOT_APPLICABLE` |
| `SUBMITTING` 及之后 | true | 不退 | Seedance：已有 providerTaskId → `SCHEDULED`，否则 `DEFERRED_UNTIL_SUBMIT_RETURNS`；其余能力 `NOT_SUPPORTED`；处理后期 `TOO_LATE` |
| 终态（含 `SUBMIT_UNKNOWN`） | 409「任务已结束」 | | |
| 已取消 | 幂等返回第一次的结果，`alreadyCanceled: true` | | |

- 用「id + 期望状态」CAS 更新，最多重试 5 次，仍冲突报 409。
- 退额度失败（Redis 暂时不可用）返回 503「任务已取消，但额度退回暂未完成，请使用同一任务 ID 重试取消」，重试会走幂等分支补退。
- mock 没有真实远端：`SCHEDULED` 在 0.5 秒后把 Attempt 的 `providerCancelStatus` 改成 `SUCCEEDED`，只是为了让界面能看到「远端已撤回」。

## 重试
- 只允许两类：`IMAGE_CANDIDATE`（任务 `FAILED` / `PARTIAL_FAILED` 且该候选 `FAILED`）、`VIDEO_SEGMENT`（解说分片 `FAILED` / `TIMEOUT`，任务不能是 `CANCELED`）。其余 409「当前任务或候选不可重试」。
- 幂等键 `retry:{taskId}:{itemId}:{requestId}` 落在 Attempt 的 `submitIntentKey`（唯一）上，重复请求返回当前 item 状态。
- 分镜候选重试：父任务保持终态，worker 的 `claim` 额外扫描「终态分镜任务里有待重试候选」。解说分片重试：父任务重新打开成 `PROVIDER_PROCESSING`。

## 历史
`GET /api/ai-video/tasks`：按 id 倒序的游标分页（`id < cursor`，多查一条判断 `hasMore`，不返回总数）。过滤 `capabilityType`、`status`、`startTime`、`endTime`（本地 ISO 按 UTC+8 解析）；不传开始时间默认最近 3 个月；`pageSize` 1~100，默认 20。`PREROLL_ANALYSIS` 不出现在历史里。

## 接口
全部需要 `putin:aivideo:use`，只能访问自己的任务（别人的和不存在的一律 404「任务不存在」）。
| 接口 | 请求 | 响应 |
|---|---|---|
| `GET /api/ai-video/tasks` | query：`capabilityType` `status` `startTime` `endTime` `cursor` `pageSize` | `{ items, hasMore, nextCursor }` |
| `GET /api/ai-video/tasks/get` | query：`taskId` | 通用详情（按能力返回不同专属字段） |
| `POST /api/ai-video/tasks/cancel` | `{ taskId }` | `CancelTaskResult` |
| `POST /api/ai-video/tasks/items/retry` | `{ requestId, taskId, itemId }` | `{ taskId, itemId, itemStatus }` |
| `GET /api/ai-video/quota` | - | 见上 |

## 排查
- 返回 409「请求 ID 已被不同参数使用」：`requestHash` 不一致，见 [总览](overview.md)。
- 创建返回 409「任务正在创建」：创建锁被占，300 毫秒后重查仍没有任务，前端稍后重试同一个 `requestId` 即可。
- 创建成功但额度没扣：看用户是否在白名单，或 `AIVIDEO_QUOTA_ENABLED=false`。
- 失败任务额度没退：查任务的 `quotaRefundStatus`；`REFUND_PENDING` 说明 Redis 当时不可用，worker 会补；`REFUNDED` 是已退。
- 详情接口 404：任务属于别的用户，或是 `PREROLL_ANALYSIS`（走前贴库的分析接口，不走这里）。
