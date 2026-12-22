---
title: AI 视频资产与虚拟人像库
type: module
summary: 输入资产上传与登记、虚拟人像（上传 → CREATING → PROCESSING → ACTIVE）、删除保护与状态机；含资产上传和人像 4 个接口
files:
  - server/aivideo/assets.ts
  - server/aivideo/portraits.ts
  - server/api/ai-video/assets/
  - server/api/ai-video/virtual-portraits.get.ts
  - server/api/ai-video/virtual-portraits/
apis:
  - POST /api/ai-video/assets/upload
  - GET /api/ai-video/virtual-portraits
  - POST /api/ai-video/virtual-portraits/upload
  - GET /api/ai-video/virtual-portraits/:
  - DELETE /api/ai-video/virtual-portraits/:
tables: [AiVideoAsset, AiVideoVirtualPortrait, AiVideoVirtualPortraitUsage, MediaFile]
env: [MEDIA_UPLOAD_MAX_MB]
keywords: [资产, 上传, 虚拟人像, 人像库, 数字人, Seedance 资产, ACTIVE, CREATING, PROCESSING, 删除保护, AiVideoAsset, VirtualPortrait, 失败测试, sourceUrl]
related: [aivideo/overview.md, aivideo/task-service.md, aivideo/worker.md, platform/media-storage.md]
owner: S3
updated: 2026-12-22
---

# AI 视频资产与虚拟人像库

## 职责与边界
- **资产**：任务的输入（上传的图片 / 视频）和输出（分镜图、成片、SRT、脚本）都登记成 `AiVideoAsset`，底层文件是一期的 `MediaFile`，不再有 COS。
- **虚拟人像**：原版把人像素材送到火山创建「虚拟人像资产」，Seedance 才能引用。这里 mock：上传后几秒进入 `ACTIVE`，生成一个 `providerAssetId`，Seedance 任务按 `asset://…` 引用。
- 不做：真实的人像审核、供应商侧的资产删除。

## 资产
- `registerAsset(media, { userId, role, direction })`：把 `MediaFile` 登记为 `AiVideoAsset`（角色 `INPUT` / `REFERENCE_IMAGE` / `FINAL_VIDEO` 等，方向 `INPUT` / `OUTPUT`），可挂 `taskId` / `itemId`。
- `parseUpload`：busboy 解析 multipart 单文件，流式落盘（复用一期 `saveStream`，所以与 `POST /api/media/upload` 是同一套存储和 ffprobe）。
- `POST /api/ai-video/assets/upload`：图片 ≤ 50 MiB（`png/jpg/jpeg/webp/gif/bmp`），视频（`mp4/mov`）受 `MEDIA_UPLOAD_MAX_MB` 限制；解析不出宽高报「无法解析媒体文件」；限流 60 次 / 分钟。返回 `Asset { assetId, url, mediaType, format, sizeBytes, durationMs, width, height }`。
- 创建任务时引用资产必须是**本人已验证（`VERIFIED`）且未删除**的，否则「资产不存在、未验证或不属于当前用户」。

## 虚拟人像
状态：`CREATING` → `PROCESSING` → `ACTIVE`；失败 `FAILED`；删除 `DELETING`（软删）；另有 `CREATE_UNKNOWN` / `DELETE_UNKNOWN` / `DELETE_FAILED`（原版的不确定态，mock 不会产生，只为契约一致）。可删除的状态集合 `VIRTUAL_PORTRAIT_DELETABLE` = `ACTIVE` / `FAILED` / `DELETE_FAILED`。

### 上传
- `POST /api/ai-video/virtual-portraits/upload`：multipart `file`，**或**表单 / JSON 字段 `sourceUrl`，二者**有且只有一个**（否则「file 与 sourceUrl 必须提供且只能提供一个」）。
- 图片 `JPG/PNG/WebP/GIF/BMP`、视频 `MP4/MOV`，≤ 100 MiB；视频 ≤ 15 秒；名称 ≤ 128 字符。
- `sourceUrl`：本站 `/media/` 地址直接引用；外部 HTTPS 地址只登记不下载（视频时长未知，界面显示「时长待确认」）；不接受带用户信息或片段的地址。
- 上传后 `nextPollTime = now`，由 worker 的 `tickPortraits()` 推进：`CREATING` → `PROCESSING`，3~7 秒后 `ACTIVE`。
- mock 失败规则：名称含 `失败测试` → `FAILED`（`SEEDANCE_ASSET_CREATE_FAILED`）；图片宽高比不在 0.4~2.5 → `FAILED`（`UPLOAD_ERROR`，保留供应商同样的英文信息，前端按原版映射成中文）。

### 列表 / 详情 / 删除
- 列表：`pageNo` / `pageSize`（默认与上限见 `VIRTUAL_PORTRAIT_LIMITS`）、`status`、`assetType`（`Image` / `Video`）；只返回本人未删除的，id 倒序，返回 `{ items, total }`。
- 详情 / 删除：不存在或非本人统一 404「虚拟人像不存在或无权访问」。
- **删除保护**：有非终态任务引用（`AiVideoVirtualPortraitUsage` 关联的任务状态 ∈ `NON_TERMINAL`）→ 409「虚拟人像正在被任务使用，任务结束后才能删除」；状态不在可删集合 → 409。用 `updateMany where id + 状态` 防并发。
- 使用记录在创建 Seedance 任务时写入（见 [任务服务](task-service.md)），任务结束后不影响删除。

## 排查
- 人像一直 `CREATING` / `PROCESSING`：worker 没跑（`DISABLE_WORKER`），或 `nextPollTime` 在未来；页面只在存在处理中记录时每 15 秒自动刷新。
- 上传后立刻 `FAILED` 且错误是英文：图片宽高比不在 0.4~2.5，前端有映射，换图即可。
- 删除报「正在被任务使用」：去 [任务历史](ui-material-recreation.md) 看有没有未结束的 Seedance 任务引用它，取消或等结束。
- Seedance 引用人像报「资产不存在」：人像不是 `ACTIVE`，或不属于当前用户。
