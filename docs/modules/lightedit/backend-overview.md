---
title: 轻加工后端总览
type: overview
summary: 轻加工后端的文档地图、一次导出的完整链路、权限与限流、环境变量、Redis key、测试方法和已知限制
keywords: [轻加工, 总览, 导出, 渲染, 确认入库, BGM, 字体, 字幕识别, 人声分离, 来源素材, 后端, 链路, 权限, 限流, 环境变量, 测试, 已知限制]
related: [lightedit/export-tasks.md, lightedit/export-api.md, lightedit/render-pipeline.md, lightedit/render-worker.md, lightedit/bgm.md, lightedit/font-templates.md, lightedit/subtitle-recognition.md, lightedit/vocal-separation.md, lightedit/source-materials.md, lightedit/dictionaries.md, lightedit/shared-contract.md, lightedit/backend-common.md, lightedit/seed-data.md]
owner: S1
updated: 2026-12-22
---

# 轻加工后端总览

## 范围
「轻加工」是二创工作台里的视频剪辑器加「确认入库」。后端负责：把前端提交的时间线渲染成 mp4、管理导出任务并在确认后入库为素材、BGM 库、字体模板与收藏、字幕识别（mock）、人声分离（mock）、给素材面板供数、语言与产品线字典。

不在这里：剪辑器页面、播放引擎、时间线（前端，`app/components/light-edit`、`app/composables/light-edit`、`app/utils/light-edit`）；素材二创、前贴库（AI 视频，`server/aivideo`）；画布、创作助手。

渲染用本机 FFmpeg 代替原版的火山云端合成；字幕识别、人声分离是 mock provider，真实实现留了位置。

## 文档地图
| 想了解 | 看 |
|---|---|
| 导出任务怎么创建、状态怎么走、谁能看、素材名怎么命名、确认 / 退回 / 取消入库 | [导出任务与确认入库](export-tasks.md) |
| 六个导出接口的请求、响应、错误文案 | [导出任务接口](export-api.md) |
| 成片怎么合成：转场、文字 PNG、动画、模糊、音频混合、缓存 | [渲染管线](render-pipeline.md) |
| 谁来推进任务：领取、租约、心跳、重试、超时、卡死恢复 | [后台 worker](render-worker.md) |
| BGM 上传去重、个人 / 全局列表、收藏 | [BGM 库](bgm.md) |
| 文字样式模板、字体收藏 | [字体模板与字体收藏](font-templates.md) |
| 字幕识别 | [字幕识别](subtitle-recognition.md) |
| 人声分离，BGM 轨为什么必须同相 | [人声分离](vocal-separation.md) |
| 素材面板的正片、已投放素材、AI 视频 | [来源素材接口](source-materials.md) |
| 语言、产品线下拉 | [字典](dictionaries.md) |
| 前后端共用的类型、常量、单位约定 | [共享契约](shared-contract.md) |
| 权限、multipart、时区、SSRF 过滤、地址解析 | [公共工具](backend-common.md) |
| 种子数据与测试账号 | [种子数据](seed-data.md) |

## 一次导出的完整链路
```
前端剪辑器
  │ POST /api/recreate/export/create   （带 clientRequestId、完整 editorState）
  ▼
ExportTask status=0, renderStage=queued
  │ worker 每 2 秒一轮，SKIP LOCKED 领取，写租约与 workerId，attempt+1
  ▼
status=1  probe → segments → compose（进度写库，每 15 秒续租）
  │ 成功：成片 saveFile 进 MEDIA_DIR，抽封面，写 resultMeta
  ▼
status=2 待确认   ← 失败回到 0 重试（共 3 次）或 → 3 导出失败
  │ 前端轮询 /page、/detail 看到成片
  ├─ POST /confirm actionType=1 ─► 事务：status 4 + 新增一行 Material
  │                                 └─ POST /cancel-confirm/:id ─► 回到 2，软删 Material
  └─ POST /confirm actionType=2 ─► status 5，返回 request + editorState，前端还原编辑器后重新提交
```

## 权限、限流
权限码统一是 `putin:recreate:lightedit`，管理员绕过。只有两个字典接口（`/api/languages`、`/api/product-lines`）只要登录。限流是 Redis 固定窗口，按用户，key 为 `agent:rate:<桶>:u<用户 id>`，超出返回 429「操作过于频繁，请稍后再试」。

| 桶 | 次数 / 分钟 | 作用于 |
|---|---|---|
| `lightedit-export-create` | 30 | `export/create` |
| `lightedit-export-confirm` | 30 | `export/confirm`、`export/cancel-confirm/:id`（共用） |
| `lightedit-bgm-upload` | 20 | `bgm/upload`、`bgm/replace/:id`（共用） |
| `lightedit-font-save` | 60 | `font-template/save` |
| `lightedit-subtitle-submit` | 30 | `subtitle/task/submit` |
| `lightedit-separation-create` | 30 | `separation/task/create` |

其余接口（分页、详情、列表、查询、收藏、重命名、删除、来源素材、字典）不限流。

## 环境变量
| 变量 | 默认 | 作用 | 详见 |
|---|---|---|---|
| `DISABLE_WORKER` | 空 | `true` 时三个后台 worker 插件（含 AI 视频、画布生成）都不启动 | [后台 worker](render-worker.md) |
| `LIGHTEDIT_RENDER_CONCURRENCY` | 1 | 单进程同时渲染的任务数 | 同上 |
| `LIGHTEDIT_RENDER_TIMEOUT_MIN` | 40 | 单任务渲染超时（分钟） | 同上 |
| `LIGHTEDIT_SEGMENT_CONCURRENCY` | 2 | 阶段 A 并行片段数 | [渲染管线](render-pipeline.md) |
| `LIGHTEDIT_X264_PRESET` | `veryfast` | 成片 x264 preset | 同上 |
| `LIGHTEDIT_DEBUG_GRAPH` | 空 | 填文件路径，把滤镜图写进去 | 同上 |
| `LIGHTEDIT_RENDER_CACHE_HOURS` / `LIGHTEDIT_RENDER_CACHE_MAX_MB` | 48 / 5120 | `cleanRenderCache()` 的阈值（目前没有调用方） | 同上 |
| `LIGHTEDIT_ALLOW_PRIVATE_URLS` | 空 | `true` 时外链允许 localhost / 内网地址 | [公共工具](backend-common.md) |
| `ASR_PROVIDER` | `mock` | 字幕识别 provider，只支持 mock | [字幕识别](subtitle-recognition.md) |
| `SUBTITLE_MOCK_DELAY_MS` | 1500 | mock 识别的人为延迟 | 同上 |
| `SEPARATION_PROVIDER` | `mock` | 人声分离 provider，只支持 mock | [人声分离](vocal-separation.md) |
| `FFMPEG_PATH`、`FFPROBE_PATH`、`MEDIA_DIR` | — | 由 `server/utils/ffmpeg.ts`、`media.ts` 读取，见 [媒体存储](../platform/media-storage.md) | |

这些变量都是运行时从 `process.env` 读的，不经过 Nuxt `runtimeConfig`，所以 Docker 里不需要加 `NUXT_` 前缀。

## Redis key
| key | 类型 | 说明 |
|---|---|---|
| `agent:rate:<桶>:u<id>` | string | 限流计数 |
| `agent:lightedit:export:progress:<任务 id>` | hash | 渲染实时进度（`pct / stage / at`），1 小时过期，**目前没有接口读它** |
| `agent:lightedit:subtitle:cache:<md5>` | string | 字幕识别结果缓存，24 小时 |

## 通用约定
- 错误：`createError({ statusCode, statusMessage: 中文 })`，业务错误全部 4xx，前端 `errorText()` 展示 `statusMessage`。校验失败取 zod 第一条问题。
- 时间：业务日期（任务号、素材名里的 `MMdd`、列表日期筛选、已投放窗口）一律**北京时间**；数据库时间列是不带时区的 UTC，raw SQL 里的时间由应用传参，不用 `now()`。
- 地址：本站媒体是 `/media/...`，后端用 `resolveMediaPath` 还原成本地文件；外链必须 http(s) 且不是内网地址字面量。
- 并发控制：状态迁移一律 `updateMany({ where: { id, status: 旧值 } })` 看 `count`；后台任务靠 `FOR UPDATE SKIP LOCKED` 加租约。
- ID：轻加工接口里的 ID 是数字（AI 视频接口的 ID 是字符串）。

## 测试
`web/scripts/lightedit-api-test.ts`：接口测试，144 项，约 1~2 分钟，会真的跑 FFmpeg 渲染两条。覆盖字典、权限、来源素材、导出（校验、幂等、渲染、详情）、确认入库（校验、入库、重名、取消、退回）、批量下载、BGM、字体、字幕（含缓存）、人声分离。

前置条件：开发服务已在 3101 端口启动（库 `agent_s1`，Redis 库 1，已 seed）。登录接口限流 10 次 / 分钟，写接口限流 30 次 / 分钟，跑之前先清计数。以下命令在 `web` 目录，用后台终端执行，输出重定向到文件再看：

```powershell
cmd /c "node ..\verify\clear-rate.mjs 1 && set BASE_URL=http://localhost:3101&& npx.cmd tsx scripts/lightedit-api-test.ts > ..\verify\lightedit-api.log 2>&1"
```

调试脚本：`lightedit-render-try.ts`（不连库跑渲染）、`lightedit-frames.ts`（抽帧拼图）、`lightedit-debug.ts`（验证单段滤镜），见 [渲染管线](render-pipeline.md)。

## 已知限制
这些是读代码确认的现状，不是计划中的修复，改动前先和负责人对一下。

| 现象 | 位置 |
|---|---|
| 阶段 A 缓存目录 `MEDIA_DIR/.render-cache` 没有自动清理，`cleanRenderCache()` 无人调用 | [渲染管线](render-pipeline.md) |
| 阶段 B 的 ffmpeg 失败被当作可重试，确定性错误会白白重试 3 次 | [后台 worker](render-worker.md) |
| BGM 不循环；`loop` 字段被接受但不起作用 | [渲染管线](render-pipeline.md) |
| `BgmPersonalRecord.usageCount` 没有写入方，恒为 0 | [BGM 库](bgm.md) |
| BGM 详情接口只放开本人和系统记录，全局列表里能看到的他人记录点进去是 403 | [BGM 库](bgm.md) |
| 人声分离：他人提交同一请求后 `get` 一直 404；单声道源不是静音而是 −6dB 的原声 | [人声分离](vocal-separation.md) |
| 字幕、人声分离的租约没有心跳，换成耗时更长的真实 provider 前要补 | [字幕识别](subtitle-recognition.md)、[人声分离](vocal-separation.md) |
| 外链过滤只看 URL 字面量，不做 DNS 解析，也不管重定向 | [公共工具](backend-common.md) |
| 素材名查重没有数据库唯一索引，并发确认同名有理论上的竞态 | [导出任务与确认入库](export-tasks.md) |
| 渲染实时进度写了 Redis 但没有人读 | [后台 worker](render-worker.md) |
| 字体模板更新系统模板、删除他人模板时的错误文案和场景对不上 | [字体模板](font-templates.md) |

## 排查
先判断卡在哪一层：
- 提交就 4xx → 对应接口文档的错误表，大多是权限、归属、地址、时间校验。
- 任务停在 0 或 1 → [后台 worker](render-worker.md)：worker 是否在跑、租约、`attempt`。
- 任务 3 导出失败 → 看 `ExportTask.errorMessage`（stderr 尾部），再看 `resultMeta.warnings`（成功的任务才有）。
- 成片效果不对（转场、动画、文字位置、音量）→ [渲染管线](render-pipeline.md) 的排查段。
- 确认入库失败 → [导出任务与确认入库](export-tasks.md)：状态、名字、产品线、语言。
- BGM、字体、字幕、分离各自的问题 → 对应文档最后的排查。
- 本地没有数据 → [种子数据](seed-data.md)，多半是 seed 时没有 FFmpeg。
- 前端和后端对不上 → [共享契约](shared-contract.md) 的「契约与校验的差别」。
