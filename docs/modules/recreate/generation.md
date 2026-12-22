---
title: 生成任务与积分
type: module
summary: 画布上的生图 / 生视频：校验、积分冻结与结算 / 退回、结果卡放置与补偿、mock provider 产出真实 PNG / mp4、后台 worker；含生成面板与 4 个接口
files:
  - server/recreate/generate.ts
  - server/plugins/generate-worker.ts
  - server/api/recreate/generate/
  - server/api/recreate/points.get.ts
  - app/components/recreate/GenerateModal.vue
apis:
  - POST /api/recreate/generate/tasks
  - GET /api/recreate/generate/tasks/:
  - GET /api/recreate/generate/options
  - GET /api/recreate/points
tables: [GenerateModel, GenerateTask, GenerateResult, PointsLedger, PersonalAsset, User]
env: [GENERATE_PROVIDER, DISABLE_WORKER]
keywords: [生成, 生图, 生视频, 积分, 冻结, 结算, 退回, 失败测试, mock, 生成模型, GenerateModel, 补偿放置, placed, worker, RecreateGenerateService, Seedance]
related: [recreate/overview.md, recreate/canvas.md, recreate/assistant.md, platform/ffmpeg-synth.md, platform/media-storage.md, aivideo/overview.md]
owner: 集成
updated: 2026-12-22
---

# 生成任务与积分

画布上的「生成」。和素材二创页的 AI 视频编排是**两套不同的东西**：这里是画布里的图 / 视频生成，按积分计费；那边是前贴三步和解说，按每日额度计费，见 [AI 视频总览](../aivideo/overview.md)。

## 流程
```
提交（GenerateModal 或助手 submit_generation）
  → 校验模型 / 比例 / 分辨率 / 时长 / 素材组
  → 事务：条件扣积分 + PointsLedger(freeze) + GenerateTask + N 个 GenerateResult
  → result.place：把 N 张「生成中」卡放到素材组下（失败不回滚任务，交给补偿）
  → worker：queued → generating → succeeded / failed
       成功：生成真实 PNG / mp4 → 写个人资产 → PointsLedger(settle) → 结果节点更新
       失败 / 超时：按单价退回该结果的积分 → PointsLedger(refund) → 结果节点标失败
```

## 提交校验（`createGenerateTask`）
- 模型存在、启用、类型与 `kind` 匹配；`count ≤ maxCount`；`ratio`、`resolution` 在模型支持列表内；视频的 `duration` 必须在模型的 `durations` 里（缺省取第一个）。
- 项目属于本人、素材组存在；**生成视频要求素材组里至少一张参考图**。
- 同时在生成中的结果最多 `USER_MAX_RUNNING = 8` 个，超了 429「同时生成中的结果最多 8 个，请等当前任务完成」。
- 积分 = 单价 × 数量 ×（视频再乘时长秒数）。图片单价按张、视频按秒（`GenerateModel.pointsPerUnit`）。不够 402「积分不足，本次需要 N 积分」。

## 积分
- 扣减用条件更新 `where points >= cost`，不会并发透支；每次变化写一条 `PointsLedger`（`freeze` 负数、`settle` 0、`refund` 正数、`grant` 发放），带 `balanceAfter`。
- 结算 / 退回**按结果**进行：一个任务提交 3 张，1 张失败只退 1 张的积分。`change` 为 0 的 `settle` 只是记账，扣款发生在 `freeze`。
- 任务提交时间用应用传参，不用数据库 `now()`。

## worker（`generate-worker` 插件，每 2 秒）
1. `queued` 且 `placed = true` 的结果用 `FOR UPDATE SKIP LOCKED` 领取，置 `generating`，更新结果节点。
2. `generating` 到达模拟耗时（图 3~7 秒、视频 8~15 秒，按结果 ID 取稳定值）后完成；超过超时（图 10 分钟、视频 60 分钟）判失败并退积分。
3. **补偿放置**：提交 30 秒后仍 `placed = false` 的结果重新放置；素材组已被删除等无法放置时判失败并退积分，避免一直占着批次。

## mock provider
默认 `GENERATE_PROVIDER=mock`：不依赖任何外部服务，用本机 FFmpeg 合成**真实**成品。
- 图片 PNG；视频 mp4（时长 = 参数 `duration`，带可分离的人声 / 音乐和台词字幕，台词从提示词里切句）+ 第 1 秒封面。尺寸由比例和分辨率算（短边 = 分辨率，偶数像素；9:16 + 720p = 720×1280）。
- **提示词包含「失败测试」模拟失败**（积分退回）。
- FFmpeg 不可用时退回旧的 SVG 占位图（`/mock-media/…`），保证链路不断，但剪辑器不能把它当视频。
- 成品登记为 `PersonalAsset`（`source = generated`），所以能再次被素材组引用，也能在轻加工里使用。

## 接口
均需登录；`POST /generate/tasks` 限流 30 次 / 分钟。
| 接口 | 要点 |
|---|---|
| `POST /api/recreate/generate/tasks` | `{ projectId, kind, model, prompt, ratio, resolution, count, duration?, materialNodeId, draftNodeId?, purpose? }` → `{ taskId, resultIds, cost, toVersion }`。提示词必填 ≤ 18000 |
| `GET /api/recreate/generate/tasks/:` | 任务详情 + 每个结果的状态；只能看自己的，404「任务不存在」 |
| `GET /api/recreate/generate/options` | 启用的模型，按 `image` / `video` 分组，含比例、分辨率、时长、单价、单次上限 |
| `GET /api/recreate/points` | `{ points, ledger }`，最近 30 条流水 |

## 生成面板（`GenerateModal`）
从草稿或素材组打开：类型、模型、提示词、比例、分辨率、数量、时长（视频）、用途。模型下拉按 `kind` 过滤，选项来自 `generate/options`。提交成功后页面补拉画布并刷新积分。

## 排查
- 提交 400「模型 xxx 不可用于生图」：模型被禁用或 `kind` 不匹配，看 `GenerateModel`。
- 提交 400「生成视频需要素材组里至少有一张参考图」：素材组还没加图片。
- 结果卡一直「生成中」：worker 没跑（`DISABLE_WORKER=true`），或数据库时区问题导致时间判断偏差（所有时间必须由应用传参）。
- 结果卡一直「排队中」：`placed` 为 false，等 30 秒补偿放置；素材组被删了会判失败。
- 积分对不上：按 `PointsLedger` 逐条对 `taskId`，`freeze` 之后每个结果应有一条 `settle` 或 `refund`。
