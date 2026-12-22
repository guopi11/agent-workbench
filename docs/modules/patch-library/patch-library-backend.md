---
title: 前贴库后端（贴片、标签、AI 视频组、前贴分析、保存到前贴库）
type: module
summary: 前贴库 CRUD 与同视频覆盖更新、标签、AI 视频组、前贴分析（复用 AiVideoTask 的 PREROLL_ANALYSIS）、从 AI 视频任务保存到前贴库；含 20 个接口
files:
  - server/aivideo/preroll-library.ts
  - server/aivideo/preroll-analysis.ts
  - server/api/patch-library/
  - server/api/ai-video/pre-roll/save-to-library.post.ts
apis:
  - GET /api/patch-library/list
  - GET /api/patch-library/list-by-product-line
  - GET /api/patch-library/:/detail
  - POST /api/patch-library/create
  - PUT /api/patch-library/edit
  - DELETE /api/patch-library/:
  - POST /api/patch-library/upload
  - GET /api/patch-library/uploader/search
  - GET /api/patch-library/tag/list
  - POST /api/patch-library/tag/add
  - DELETE /api/patch-library/tag/:
  - POST /api/patch-library/ai-video/group
  - GET /api/patch-library/ai-video/groups
  - PUT /api/patch-library/ai-video/group
  - DELETE /api/patch-library/ai-video/group/:
  - DELETE /api/patch-library/ai-video/:
  - POST /api/patch-library/:/analysis
  - GET /api/patch-library/:/analysis/latest
  - GET /api/patch-library/analysis/task/:
  - POST /api/ai-video/pre-roll/save-to-library
tables: [MaterialPreroll, MaterialPrerollAiVideo, MaterialPrerollAiVideoGroup, MaterialPrerollTag, PatchTag, AiVideoTask, MediaFile]
env: []
keywords: [前贴库, 贴片, patchCode, 标签, AI 视频组, 前贴分析, PREROLL_ANALYSIS, 保存到前贴库, 覆盖更新, md5, 产品线, 使用须知, usageLevel, MaterialPrerollController, 上传人, 越权]
related: [aivideo/overview.md, aivideo/task-service.md, aivideo/worker.md, aivideo/ui-material-recreation.md, patch-library/patch-library-page.md, platform/media-storage.md]
owner: S3
updated: 2026-12-22
---

# 前贴库后端

原版 `MaterialPrerollController / Service`（`/campaign/material/preroll`）的迁移，路径改为 `/api/patch-library/**`。

## 权限与归属
- 查看（列表、详情、标签列表、上传人搜索、分析读取）：`content:patchLibrary:view`。
- 增删改（创建、编辑、删除、上传、标签增删、AI 视频组、保存到前贴库）：`content:patchLibrary:edit`。
- **保存到前贴库**（`POST /api/ai-video/pre-roll/save-to-library`）要**同时**有 `putin:aivideo:use` 与 `content:patchLibrary:edit`。
- 归属：编辑 / 删除贴片限上传人或管理员（403「只能编辑或删除本人上传的贴片」）；AI 视频组与视频限上传人或管理员（403「只能编辑或删除本人上传的 AI 视频」）；删除标签限创建人或管理员（403「只能删除本人创建的标签」）。管理员判断：`role === 'admin'` 或权限含 `*`。

## 贴片
| 接口 | 要点 |
|---|---|
| `GET /list` | 筛选 `prerollName` `patchCode` `tagIds`（命中任一）`durationLevel` `patchContentType` 等；`pageNum ≥ 1`、`pageSize ≤ 100`。贴片 ID 形如 `patch_yyyyMMdd_NNN` |
| `GET /list-by-product-line` | 按产品线取简表，给下游选择用 |
| `GET /:id/detail` | 详情：文案、标签、AI 视频组、关联剧目、分析入口 |
| `POST /upload` | multipart 单文件，**站内落盘**，返回 `{ url, videoDuration, videoSize, fileMd5, coverUrl }`，替代原版 COS 直传 |
| `POST /create` | 见下「覆盖更新」 |
| `PUT /edit` | 修改文案、标签、产品线、起止时间、使用须知等；限本人或管理员 |
| `DELETE /:id` | 软删，限本人或管理员 |

### 校验
- 名称 ≤ 100、文案 ≤ 1000、使用须知 ≤ 500；标签 1~6 个、每个名称 ≤ 7 字；产品线 `shortmax / dramarush / vibeshort / storyreel / blinkdrama / dramaticreel`。
- 起止时间：结束必须大于开始。使用须知级别：`ok`（无需修改）/ `suggest`（建议修改）/ `must`（必须修改），后两种**必须填使用须知**。
- 视频地址必须是 `/media/…`（站内上传的视频，要能查到有宽高的 `MediaFile`），**不接受外部地址**；原因是没有 COS，且需要 md5 判重。
- 关联剧目不存在报「关联的剧目不存在」。

### 同视频覆盖更新
`create` 按 `md5 + patchType + productLine` 判断是否已存在：
- 已存在且是本人（或管理员）→ **覆盖更新**该条（保留 ID 与 `patchCode`）。
- 已存在但是别人上传的、当前用户非管理员 → 409「该视频已在前贴库中（patch_…），不能重复上传」。原版会直接覆盖他人数据，这里改成报错。
- 视频地址不是 `/media/…` 报「视频地址必须是站内上传的视频（/media/...）」；文件不存在或没有宽高报「视频不存在或不是有效的视频文件」。
- 用 Redis 锁（15 秒）防并发重复保存，拿不到锁报 409「相同视频正在保存中，请稍后重试」。

## 标签
`PatchTag` 是标签字典，`MaterialPrerollTag` 是贴片与标签的关联。`tag/add` 同名返回已有标签；删除标签限创建人或管理员，并解除关联。

## AI 视频组
一条前贴下可挂若干「组」，每组多条 AI 视频（对应用该前贴做二创产出的视频）。
- `POST /ai-video/group`：每次上传 ≤ 50 条（`aiVideosPerUpload`，超出报「每次最多上传 50 条 AI 视频」）；每条前贴最多 5 组（`groupsPerPreroll`，「每个贴片最多 5 组 AI 视频」）；组名可空，自动生成；可附本批次 AI 提示词。重复视频报 409「该视频已在前贴库中」。
- `PUT /ai-video/group` 改组名 / 提示词，`DELETE /ai-video/group/:id` 删组，`DELETE /ai-video/:videoId` 删单条；都限上传人或管理员。

## 前贴分析（`PREROLL_ANALYSIS`）
- 复用 `AiVideoTask`（设计待办 T3 的落地方案）：`capabilityType = 'PREROLL_ANALYSIS'`，请求参数在 `requestParams`，结果在 `resultSummary.analysisResult`。**它不出现在 AI 视频历史和通用任务详情里**（`loadOwnTask` 等都排除了它）。
- `POST /:id/analysis`：body `{ outputMode: 'segments' | 'merged', startMs?, endMs?, force? }`。分析区间默认取贴片的起止时间，**最长 60 秒**（超出截断并标 `truncated`），**至少 4 秒**，否则 400「可分析的区间不足 4 秒」。
- 同一前贴、同区间、同模式默认**复用**已有的成功 / 进行中任务（`reused: true`），`force: true` 才重新分析。结果对所有有查看权限的人共享，不按创建人隔离。
- 返回的 `status` 是对外简化状态：`PENDING`（排队，带 `queuePosition`）/ `RUNNING` / `SUCCEEDED` / `FAILED`。
- 执行：worker 用本地 Qwen（与前贴文案共用文本槽，串行），校验失败带错误交回模型修复，最多 2 次。输出钩子 / 冲突 / 情绪 / 受众 / 卖点 / 风险、剪辑节奏、可直接喂给 Seedance 的分段提示词（每段 4~15 秒）与共享设定，类型见 `server/aivideo/types.ts` 的 `PrerollAnalysisResult`。
- `GET /:id/analysis/latest`：返回 `{ analyzable, task }`，前端据此决定是否显示「开始分析」；`GET /analysis/task/:taskId` 供轮询。

## 保存到前贴库（来自 AI 视频任务）
`POST /api/ai-video/pre-roll/save-to-library`：body `{ taskId, prerollName, languageCode?, productLine?, dramaCode? }`。
- 任务必须是**本人**的 `SEEDANCE_VIDEO` 且 `SUCCEEDED`，结果视频有时长和 `MediaFile`，否则 409（「该任务不是前贴视频任务」「任务尚未生成成功，不能保存到贴片库」「任务结果视频不可用」）。
- 写入时 `patchContentType = 1`（AI 前贴），`sourceTaskId` 回链到任务；文案取任务快照里的旁白（没有就用名称）。产品线这里只接受前 4 个（`shortmax / dramarush / vibeshort / storyreel`）。
- 同视频已在库中的处理与 `create` 相同。

## 排查
- 列表为空：确认账号有 `content:patchLibrary:view`；种子里有 3 条示例（上传人 designer）。
- 创建报「请至少添加 1 个标签」：标签是必填；标签 ID 与新名称可混传。
- 分析一直 `PENDING`：文本槽被前贴文案任务占着，`queuePosition` 是排队位置；本地模型没起则最终 `FAILED`。
- 创建报「视频不存在或不是有效的视频文件」：视频不是通过 `/api/patch-library/upload` 或 `/api/media/upload` 上传的，或 ffprobe 没读到宽高。
- 保存到前贴库返回 403：缺 `content:patchLibrary:edit`（designer2 故意没有，用来测这条）。
- 接口回归：`node verify/clear-rate.mjs 1` 后跑 `npx tsx scripts/aivideo-api-test.ts`（含权限、覆盖更新、分析）。
