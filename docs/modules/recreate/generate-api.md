---
title: 生成与积分接口
type: api
summary: 模型选项、提交生成任务、查任务详情，以及积分余额与最近流水
files:
  - server/api/recreate/generate/
  - server/api/recreate/points.get.ts
apis:
  - GET /api/recreate/generate/options
  - POST /api/recreate/generate/tasks
  - GET /api/recreate/generate/tasks/:
  - GET /api/recreate/points
tables: [GenerateModel, GenerateTask, GenerateResult, PointsLedger, User]
keywords: [生成接口, options, 模型选项, 提交生成, 任务详情, 积分, 余额, 流水, 402, 429, 积分不足, 并发上限, tasks, points, 限流]
related: [recreate/generate-service.md, recreate/generate-worker.md, recreate/generate-modal.md, recreate/canvas-model.md]
owner: 集成
updated: 2026-12-22
---

# 生成与积分接口

权限：只要求登录，不要求权限码（`requireUser(event)`）；任务按 `userId` 隔离。业务规则见 [生成服务](generate-service.md)，状态推进见 [生成 worker](generate-worker.md)。路径里的 `:` 在源码里是 `[id]`，下文写作 `:id`。

## 接口一览
| 方法 | 路径 | 用途 | 调用方 |
|---|---|---|---|
| GET | `/api/recreate/generate/options` | 可用的生图 / 生视频模型 | [生成弹窗](generate-modal.md) |
| POST | `/api/recreate/generate/tasks` | 提交生成（扣积分、建任务、放结果卡） | 生成弹窗 |
| GET | `/api/recreate/generate/tasks/:id` | 任务详情与每个结果的状态 | 只有测试脚本在用；页面靠画布结果卡看状态 |
| GET | `/api/recreate/points` | 积分余额与最近 30 条流水 | 项目列表页、项目页 |

## GET /api/recreate/generate/options
- 响应：`{ image: Model[], video: Model[] }`，只含 `enabled = true` 的模型，按 `kind`、`code` 排序。`Model` 是 `GenerateModel` 整行：

| 字段 | 说明 |
|---|---|
| `code` | 模型代码，提交时的 `model`（种子：`mock-image-v1`、`mock-image-hd`、`mock-video-v1`） |
| `kind` | `image` / `video` |
| `name` | 显示名 |
| `pointsPerUnit` | 单价，图片每张、视频每秒 |
| `maxCount` | 单次最多生成个数 |
| `ratios` / `resolutions` / `durations` | 可选的比例、分辨率、时长（秒，图片为空数组） |
| `enabled` | 恒为 true |

## POST /api/recreate/generate/tasks
- 限流：同一用户 **30 次 / 分钟**（桶 `recreate-generate`），超出 429 `操作过于频繁，请稍后再试`。
- 请求：

| 字段 | 类型 | 必填 | 取值 |
|---|---|---|---|
| `projectId` | int | 是 | 本人项目 |
| `kind` | `image` / `video` | 是 | |
| `model` | string | 是 | `GenerateModel.code` |
| `prompt` | string | 是 | trim 后 1~18000 字 |
| `ratio` | string | 否 | 默认 `9:16`，须在模型的 `ratios` 里 |
| `resolution` | string | 否 | 默认 `1080p`，须在模型的 `resolutions` 里 |
| `count` | int | 否 | 默认 1，1~10 且 ≤ 模型 `maxCount` |
| `duration` | int | 视频可选 | 1~30；缺省取模型第一个时长，须在 `durations` 里；图片忽略 |
| `materialNodeId` | string | 是 | 画布上的素材组 ID；视频要求素材组里有参考素材 |
| `draftNodeId` | string | 否 | 只记录，不校验 |
| `purpose` | string | 否 | ≤ 20 字，用作结果卡标题和成品资产名 |

- 响应：`{ taskId, resultIds, cost, toVersion }`。`resultIds` 同时是画布上结果节点的 ID；`toVersion` 是放置结果卡后的画布版本，放置失败时为 `null`（稍后由 worker 补放）。
- 错误：

| 条件 | 状态码 | 文案 |
|---|---|---|
| 模型不存在 / 禁用 / 类型不符 | 400 | `模型 <code> 不可用于生图`（或 `生视频`） |
| 超过模型单次上限 | 400 | `该模型每次最多生成 N 个` |
| 比例 / 分辨率 / 时长不被支持 | 400 | `该模型支持的比例：…` / `…分辨率：…` / `…时长：… 秒` |
| 项目不存在或不是本人的 | 404 | `项目不存在或不是本人创建` |
| `materialNodeId` 不是素材组 | 404 | `素材组不存在` |
| 视频但素材组没有参考素材 | 400 | `生成视频需要素材组里至少有一张参考图` |
| 同时生成的结果达到上限 8 | 429 | `同时生成中的结果最多 8 个，请等当前任务完成` |
| 积分不足 | 402 | `积分不足，本次需要 N 积分` |
| 请求体字段不合法 | 400 | `Validation Error`；原因在响应 `message`，例如 `提示词不能为空`、`必须指定素材组` |

- 幂等：**没有幂等键**，同一请求重复提交会建两个任务、扣两次积分（页面靠按钮的 `loading` 防重复点击）。
- 副作用：`User.points` 立刻扣减；写 `PointsLedger`（`freeze`）、`GenerateTask`、`GenerateResult`；写画布（`result.place`，来源 `user`）。
- 调用示例：

```ts
await $fetch('/api/recreate/generate/tasks', { method: 'POST', body: { projectId: 1, kind: 'image', model: 'mock-image-v1', prompt: '婚礼现场，女主与总裁并肩', count: 2, materialNodeId: 'mat_seed1' } })
```

## GET /api/recreate/generate/tasks/:id
- `id` 是任务的 UUID（不是整数，没有 `intParam` 校验）。
- 响应：`GenerateTask` 整行（含 `params`、`pointsFrozen`、`status`）+ `results`（按创建时间升序，每个有 `status / url / cover / failReason / assetId / placed / startedAt / finishedAt`）。
- 不存在或不是本人的任务 → 404 `任务不存在`。
- 页面不调用这个接口，结果状态是通过画布轮询看到的；它主要给测试脚本等待任务结束用。

## GET /api/recreate/points
- 响应：`{ points, ledger }`。`points` 读 `User.points`（实时值）；`ledger` 是最近 **30** 条 `PointsLedger`，按时间倒序，`id`（BigInt）转成字符串。
- 流水字段：`change`、`type`（`grant / freeze / settle / refund`）、`taskId`、`balanceAfter`、`remark`、`createdAt`。含义见 [生成服务](generate-service.md)。
- 没有分页参数，也没有按任务过滤。页面只用 `points`，流水没有展示入口。

## 排查
- 402 `积分不足` → 看 `GET /api/recreate/points` 的 `points`；账号种子里 `designer` 5000、`designer2` 300。没有任何接口可以加积分，只能重新跑种子或直接改库。
- 429 但没有看到在生成的卡片 → 429 有两种：限流（`操作过于频繁`）和并发上限（`同时生成中的结果最多 8 个`），看文案。后者查 `GenerateResult` 里该用户 `queued / generating` 的行。
- 选项里没有模型 → `GenerateModel` 没数据（没跑种子）或 `enabled = false`。
- `tasks` 返回 `toVersion: null` → 提交成功但画布放置失败，30 秒内会补放；日志 `[generate] place failed`。
- 同一次点击出现两个任务 → 前端重复提交；服务端没有去重。
