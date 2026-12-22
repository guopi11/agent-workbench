---
title: 生成服务与积分（createGenerateTask / mock provider）
type: module
summary: 提交生图 / 生视频：参数校验、积分扣减与流水、任务与结果入库、结果卡放到画布；mock 成品用 FFmpeg 合成并存入个人资产
files:
  - server/recreate/generate.ts
tables: [GenerateModel, GenerateTask, GenerateResult, PointsLedger, PersonalAsset, RecreateProject, User]
env: [DISABLE_WORKER]
keywords: [生成, 生图, 生视频, 积分, 冻结, 结算, 退回, 退还, PointsLedger, freeze, settle, refund, grant, mock provider, 模拟生成, 失败测试, USER_MAX_RUNNING, 并发上限, createGenerateTask, RecreateGenerateService, Seedance, 个人资产, 余额不足, 402, 429, GENERATE_PROVIDER]
related: [recreate/generate-worker.md, recreate/generate-api.md, recreate/generate-modal.md, recreate/canvas-model.md, recreate/assistant-tools.md, platform/ffmpeg-synth.md, platform/media-storage.md]
owner: 集成
updated: 2026-12-22
---

# 生成服务与积分

## 职责与边界
- 对外一个函数：`createGenerateTask(userId, input, source)`。页面弹窗（`POST /api/recreate/generate/tasks`，`source = 1`）和助手工具（`submit_generation` / `retry_generation`，`source = 2`）都调它，规则完全一致。
- 提交时同步完成：校验、扣积分、建任务和结果、把“排队中”的结果卡放到画布。**生成本身不在这里做**，由后台 worker 推进，见 [生成 worker](generate-worker.md)（同一个文件里的 `tickGenerateWorker`、`finishResult`、`produceMockMedia` 由那篇讲解，本篇只讲提交和积分规则）。
- 不做：支付 / 充值（没有任何接口给用户加积分，`grant` 流水只来自种子）、真实的图像 / 视频供应商、生成历史页面。

## 核心流程（`createGenerateTask`）
按顺序校验，**第一个不满足就返回**：

1. 模型存在、启用、`kind` 与请求一致；
2. `count ≤ model.maxCount`；`ratio` / `resolution` 在模型的列表里；
3. 视频：`duration` 缺省取 `model.durations[0]`（再缺省 5），必须在 `model.durations` 里；图片忽略 `duration`；
4. 项目存在且属于本人；
5. `materialNodeId` 在画布里存在且是**素材组**；视频要求素材组里至少有一个参考素材；
6. 该用户当前 `queued` + `generating` 的结果数 + 本次 `count` 不超过 **8**（`USER_MAX_RUNNING`，跨项目合计）；
7. 事务：
   - `UPDATE "User" SET points = points - cost WHERE id = ? AND points >= cost`（**条件更新**，并发提交不会透支）；`count = 0` 即 402 `积分不足，本次需要 N 积分`；
   - 写 `PointsLedger`（`type = freeze`、`change = -cost`、`taskId`、`balanceAfter`、备注 `<模型名> × <数量>`）；
   - 写 `GenerateTask`（`pointsFrozen = cost`、`params = { ratio, resolution, count, duration }`、`status = running`）和 `count` 条 `GenerateResult`（`status = queued`、`placed = false`，`id` 与 `nodeId` 都是新 UUID）；
8. 事务外：调用 `applyCanvasOp(result.place)` 把结果卡放到素材组，成功后 `GenerateResult.placed = true`。**放置失败不回滚任务**，只打 warn，由 worker 的补偿步骤重试；此时接口返回的 `toVersion` 为 `null`。

返回 `{ taskId, resultIds, kind, model, cost, params, canvas }`；接口层只给前端 `{ taskId, resultIds, cost, toVersion }`。

积分公式：`cost = pointsPerUnit × count × (视频 ? duration : 1)`。图片按张计价，视频按秒计价（种子数据：通用生图 10 / 张、高清生图 20 / 张、图生视频 30 / 秒；见 [种子数据](../data/database-overview.md)）。

## 积分流水怎么读
没有“冻结余额”这个概念：**提交时就从 `User.points` 里扣掉全部费用**，所以 `/api/recreate/points` 里的 `points` 立刻变小。`PointsLedger` 记账：

| `type` | `change` | 何时写 | 备注 |
|---|---|---|---|
| `grant` | + | 只有种子（`初始积分`） | 没有充值接口 |
| `freeze` | `-cost` | 提交时，一个任务一条 | `<模型名> × <数量>` |
| `settle` | `0` | 每个**成功**的结果一条 | `结算 N 积分`（N 是单个结果的价格），余额不变，只是记录 |
| `refund` | `+单价` | 每个**失败**的结果一条 | 备注是失败原因 |

- 单个结果的价格 `unitCost = round(pointsFrozen / count)`。因为 `cost = 单价 × count × …`，除法一定整除，没有舍入误差。
- 一个任务的净消耗 = `freeze` + 所有 `refund`。对账：`balanceAfter` 逐行应该能接上；`taskId` 把同一任务的流水串起来（`PointsLedger.taskId` 没有外键）。
- 助手重试失败结果（`retry_generation`）是**新建一个 `count = 1` 的任务**，重新扣费，原来的失败结果保持失败。

## mock provider
- 提示里说的“可替换的 provider”在代码中**没有抽象层**：成品由同文件里的 `produceMockMedia` 直接生成，没有按配置切换的逻辑。`nuxt.config.ts` 里有 `generateProvider`（环境变量 `GENERATE_PROVIDER`，默认 `mock`），但**没有任何代码读取它**。要接真实供应商，需要同时替换三处：`produceMockMedia`（出成品）、`tickGenerateWorker` 里“按耗时判定完成”的逻辑（改成查询供应商任务状态）、失败原因的来源。
- 成品尺寸：短边 = 分辨率（`720p` → 720，`1080p` → 1080，`2k` → 1440，未知值按 1080），长边按比例算并取偶数。`9:16 + 720p` → 720×1280，`16:9 + 1080p` → 1920×1080。
- 图片：`synthImage` 生成带用途文字和提示词前 40 字的 PNG；视频：`synthVideo`，时长 = 任务的 `duration`，带可分离的人声（台词从提示词里按标点切出的短句，每句 ≤ 16 字，句数约为 `duration / 2.5`，至少 2 句）和音乐，再用 `extractCover` 抽第 1 秒做封面。台词是为了后面的字幕识别 mock 有内容可用，见 [FFmpeg 与媒体合成](../platform/ffmpeg-synth.md)。
- FFmpeg 不可用或合成失败：退回旧的 SVG 占位（`/mock-media/<resultId>.svg?kind=…`），链路不断，但**剪辑器不能把 SVG 当视频**。日志里会出现 `[generate] 生成 mock 媒体失败，退回 SVG 占位图`。
- 成功后写一条 `PersonalAsset`（`source = generated`，名称 `<用途或“AI生成”>-<结果ID前 6 位>`，视频带封面和时长），并把 `assetId` 写回结果；所以生成成功的图片和视频会出现在“从个人资产添加”的选择器里，可以当下一轮的参考素材。

## 数据
| 表 | 读 / 写 | 说明 |
|---|---|---|
| `GenerateModel` | 读 | 模型目录：`code`（主键）、`kind`、`pointsPerUnit`、`maxCount`、`ratios`、`resolutions`、`durations`、`enabled`。**没有管理接口**，改单价只能改库 / 种子 |
| `GenerateTask` | 写 | 一次提交一行；`source` 1 手动 / 2 助手；`status` 只有 `running` → `finished`；`draftNodeId` 不校验是否存在 |
| `GenerateResult` | 写 | 每个结果一行；`status` `queued / generating / succeeded / failed`；`placed` 标记画布放置是否完成；`attempts` 在领取时 +1（没有重试逻辑用它） |
| `PointsLedger` | 写 | 见上表 |
| `PersonalAsset` | 写 | 成功结果入库 |
| `User` | 写 | `points` 扣减 / 退还 |
| `RecreateProject` | 读 | 校验归属，读画布找素材组 |

## 规则与约束
- 提示词 1~18000 字（trim 后），`count` 1~10（再受模型 `maxCount` 限制），`purpose` ≤ 20 字，`materialNodeId` 必填。
- 并发上限的统计和扣费不在同一个事务里，两个同时到达的请求可能一起通过检查，实际同时生成数略超 8。接口另有 30 次 / 分钟的限流。
- 提示词包含「失败测试」会让对应任务模拟失败并退款（mock 的测试开关，见 worker 文档），`retry_generation` 重试时会把这四个字从提示词里去掉。生产环境换真实供应商时这个后门要一起去掉。
- 结果卡里的 `prompt` 只存前 500 字，完整提示词在 `GenerateTask.prompt`。

## 错误与文案
| 状态码 | 文案 | 触发条件 |
|---|---|---|
| 400 | `模型 <code> 不可用于生图` / `…生视频` | 不存在、已禁用或类型不符 |
| 400 | `该模型每次最多生成 N 个` | `count > maxCount` |
| 400 | `该模型支持的比例：9:16 / 1:1 / …` | |
| 400 | `该模型支持的分辨率：…` | |
| 400 | `该模型支持的时长：5 / 10 秒` | 仅视频 |
| 400 | `生成视频需要素材组里至少有一张参考图` | 素材组里没有任何参考素材（实际只检查数量，参考素材是视频也算通过；占位图取第一张图片） |
| 404 | `项目不存在或不是本人创建` | |
| 404 | `素材组不存在` | `materialNodeId` 找不到，或它是文案 / 草稿 / 结果的 ID |
| 429 | `同时生成中的结果最多 8 个，请等当前任务完成` | |
| 402 | `积分不足，本次需要 N 积分` | |
| 400 | `Validation Error` | zod 校验失败（空提示词、`count` 超范围等）；中文原因在响应的 `message` 里，如 `提示词不能为空`、`必须指定素材组` |

## 与原版的差异
- 原版调用真实的图像网关与 Seedance（`RecreateImageGatewayClient`），带参考图放大（`RecreateReferenceImageUpscaler`）、图片尺寸探测、提示词拼装（`RecreateGeneratePromptComposer`）和监控接口；这里全部用 mock。
- 原版积分是账户（account）、冻结单（hold）、流水（flow）、发放（grant）多表，按组织和月份做额度、豁免和回收；这里只有 `User.points` + `PointsLedger`，没有发放 / 回收 / 额度视图。
- 原版结果任务有阶段（`RecreateGenerateStage`）和扫描任务 `RecreateGenerateScanJob`；这里是 worker 里的三步 tick。

## 测试
- `scripts/smoke-test.ts`：提交生成并冻结积分、「失败测试」退款、积分不足。
- `scripts/e2e-extra.ts`：助手提交生成同样扣积分。
- `scripts/foundation-check.ts`：真实 FFmpeg 的成品检查。

## 排查
- 扣了积分但画布上没有卡片 → 看 `GenerateResult.placed`：`false` 表示放置失败，30 秒后补偿；日志 `[generate] place failed, will be compensated`。
- 积分对不上 → 按 `taskId` 查 `PointsLedger`：一个任务应有 1 条 `freeze`，之后每个结果 1 条 `settle` 或 `refund`；缺 `settle` / `refund` 说明结果还没结束（或 worker 没在跑）。
- 一直 429 → 有结果卡在 `queued` / `generating`（统计包含全部项目）；查 `GenerateResult` 里该用户的未结束行，多半是 worker 没启动（`DISABLE_WORKER=true`）。
- 视频提交 400 `生成视频需要素材组里至少有一张参考图` → 素材组还没加素材。
- 成品是 SVG → FFmpeg 路径配置问题，见 [FFmpeg 与媒体合成](../platform/ffmpeg-synth.md)。
