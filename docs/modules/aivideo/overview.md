---
title: 素材二创（AI 视频编排）总览
type: overview
summary: 六项 AI 视频能力、任务状态机、每日额度、requestId 幂等、轮询与 mock 约定，以及前后端共用的契约文件和种子数据
files:
  - shared/aivideo.ts
  - prisma/seed-aivideo.ts
tables: [AiVideoTask, AiVideoTaskItem, AiVideoProviderAttempt]
env: [AIVIDEO_QUOTA_ENABLED, AIVIDEO_QUOTA_DAILY, AIVIDEO_QUOTA_WHITELIST, AIVIDEO_MOCK_CONCURRENCY, AIVIDEO_LLM_TIMEOUT_MS, DISABLE_WORKER]
keywords: [素材二创, AI 视频, 前贴, 前贴文案, 分镜图, Seedance, 火山解说, 腾讯解说, 擦字幕, 虚拟人像, 额度, requestId, 幂等, 任务状态, 轮询, mock, 失败测试, 失败一次, aivideo, AiVideoTask, 契约, shared/aivideo]
related: [aivideo/task-service.md, aivideo/worker.md, aivideo/capabilities.md, aivideo/portraits-assets.md, aivideo/ui-material-recreation.md, patch-library/patch-library-backend.md]
owner: S3
updated: 2026-12-22
---

# 素材二创（AI 视频编排）总览

「素材二创」页（`/material-recreation`）把原版 media-workflow 里的 AI 视频能力搬进本项目。权限码 `putin:aivideo:use`，管理员绕过。

## 六项能力
| 能力 `CapabilityType` | 做什么 | 实现 |
|---|---|---|
| `PRE_ROLL_TEXT` | 按剧目信息 + 参考前贴生成 5~8 个创意候选（镜头表 + 英文旁白） | **本地 Qwen**，不是 mock |
| `STORYBOARD_IMAGE` | 把镜头表画成分镜图（contact sheet PNG），多个候选 | mock，FFmpeg 画图 |
| `SEEDANCE_VIDEO` | 用分镜图 / 人像 / 参考视频生成前贴视频，2.0 系列最长 15 秒、2.5 最长 30 秒，计额度 | mock，真实 mp4 |
| `VOLCANO_NARRATION` | 单个视频分片解说（20~1800 秒，≤285 秒一片，最多 7 片），计额度 | mock |
| `TENCENT_NARRATION` | 多个视频有序输入，自动剪辑 + 解说，计额度 | mock |
| `VOLCANO_SUBTITLE_ERASE` | 擦底部字幕 | mock，boxblur 覆盖 |

另有内部能力 `PREROLL_ANALYSIS`（前贴库的「前贴分析」），复用 `AiVideoTask` 表，不对外暴露在 AI 视频历史和通用详情里，见 [前贴库后端](../patch-library/patch-library-backend.md)。

mock 能力产出的是**真实可播放的媒体**（FFmpeg 合成，登记为 `MediaFile` / `AiVideoAsset`），所以后面的链路（保存到前贴库、导入剪辑器）都能真跑。

## 任务状态机
```
QUEUED → PREPARING → SUBMITTING → PROVIDER_PROCESSING → TRANSFERRING → ASSEMBLING → SUCCEEDED
                                                                                   → PARTIAL_FAILED（分镜候选 / 解说分片部分失败）
                                                                                   → FAILED / TIMEOUT / SUBMIT_UNKNOWN / CANCELED
```
- 终态集合 `TERMINAL_STATUSES`；非终态 `NON_TERMINAL`（`server/aivideo/types.ts`）。
- 所有状态变更都是「id + 期望状态」的条件更新（CAS）。被取消的任务 CAS 失败，handler 直接停手。
- 创建接口只落库并返回 `{ taskId, status: 'QUEUED' }`，真正推进由 worker 做，见 [任务服务](task-service.md) 和 [worker](worker.md)。

## 幂等与冲突
- 每次创建带 `requestId`（前端 `前缀-uuid`，≤ 64）。唯一键 `(userId, capabilityType, requestId)`。
- 服务端对规范化请求体算 `requestHash`（`canonicalJson` 去 null、键排序）。同 `requestId` + 同 hash 返回原任务；hash 不同返回 409「请求 ID 已被不同参数使用」。
- 前端 `useRequestId`：只有「结果不确定」（无 HTTP 状态、408、≥ 500）才保留 id，下次参数没变就复用同一个 id 重放；参数变了换新 id。

## 额度
Seedance、火山解说、腾讯解说各自按天计数，共用同一个每日上限（默认 20，北京时间日切，Redis 计数）。**任务失败 / 超时 / 提交未确认时由 worker 立即退回**；原版要等用户查询详情才退，这是有意的差异。细节见 [任务服务](task-service.md#额度)。

## 轮询
创建后页面按 `POLL_INTERVAL_MS[能力]` 轮询详情到终态；失败按 `interval × 2^min(n,2)` 退避，404 直接停。换任务或卸载组件自动停止。

## mock 约定（测试用触发词）
- 名称 / 输入文案含 **`失败测试`**（`MOCK_FAIL_KEYWORD`）：任务（或虚拟人像）必定失败，用来测失败与退额度。
- 含 **`失败一次`**（`MOCK_FAIL_ONCE_KEYWORD`）：第一次失败，重试后成功，用来测重试。
- 各能力 mock 耗时范围在 `MOCK_DURATION_MS`，按任务 id 取稳定随机值（同一任务重放时间一致）。

## 契约与种子
- `shared/aivideo.ts` 是前后端共用的唯一契约：能力与状态枚举、请求 DTO、响应类型、校验限额（镜头数、词数、时长）、错误文案 `AI_VIDEO_MESSAGES`、阶段文案 `STAGE_TEXT`、额度默认值、轮询间隔、前贴库常量。前端校验和后端校验引用同一份限额，改限额只改这里。
- `prisma/seed-aivideo.ts`：预留的种子入口 `seedAivideo(prisma, ctx)`，**目前是空函数**。前贴库的 3 条示例（带一组 AI 视频）和正片 `DramaEpisode` 由 `prisma/seed-media.ts` 种，AI 视频任务、虚拟人像没有预置数据，靠页面或测试脚本创建。要加示例数据写在这里（媒体用 `ctx.media.video / image`，有缓存）。数据总览见 [数据库总览](../data/database-overview.md)。

## 与原版的主要差异
1. 没有 COS 和腾讯云 / 火山云：上传落本地 `MediaFile`，供应商调用全部 mock。
2. 前贴文案用本地 Qwen，**不加 Ollama `format: 'json'`**（本机模型服务的语法约束实现不稳定，实测 3 次全部输出非法 JSON），靠提示词 + 严格校验 + 修复重试，见 [各能力实现](capabilities.md)。
3. 失败立即退额度（见上）。
4. 分镜候选重试时，上游分镜 → Seedance 的引用保留回链（`sourceImageTaskId` / `sourceImageItemId`）。

## 排查
- 创建返回 409「请求 ID 已被不同参数使用」：前端复用了旧 `requestId` 但参数变了，检查 `useRequestId.ensure` 的 payload 是否稳定（别把时间戳放进去）。
- 任务一直 `QUEUED`：看 `server/plugins/aivideo-worker.ts` 有没有启动（`DISABLE_WORKER=true` 会关掉）；本地 Qwen 任务同时只跑 1 个，前面有长任务会排队。
- 额度对不上：Redis key `agent:aivideo:quota:{userId}:{yyyyMMdd}:{route}`；请求索引在 `agent:aivideo:quota-req:*`，状态 RESERVED / CONFIRMED / REFUNDED / UNCERTAIN。
- 想复现失败路径：提示词或名称里写 `失败测试`。
