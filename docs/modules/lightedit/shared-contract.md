---
title: 轻加工共享契约 shared/lightedit.ts
type: module
summary: 前后端共用的轻加工类型、常量、文案与纯函数：单位约定、导出请求、任务状态、BGM / 字体 / 字幕 / 分离的请求响应
files:
  - shared/lightedit.ts
tables: []
env: []
keywords: [共享契约, 类型, 常量, 单位, 百分比, 线性增益, EditorState, RecreateExportSubmitReq, ExportStatus, TRANSITIONS, FLOWER_TEXTS, LIGHTEDIT_LIMITS, PRODUCT_LINES, 文案, TextAnimationPreset, applyMaterialTag, shared]
related: [lightedit/export-api.md, lightedit/export-tasks.md, lightedit/render-pipeline.md, lightedit/backend-overview.md]
owner: S1
updated: 2026-12-22
---

# 轻加工共享契约 `shared/lightedit.ts`

## 职责与边界
- 轻加工前后端、种子脚本、测试脚本共用的唯一一份契约：类型、数值范围、业务文案、少量纯函数。
- 前端（`app/components/light-edit`、`app/composables/light-edit`、`app/utils/light-edit`）、后端（`server/lightedit/*`、`server/api/*`）、`prisma/seed.ts`（用 `PRODUCT_LINES`）都 import 它。所以**不能引入任何只在服务端或只在浏览器可用的依赖**。
- 不放业务逻辑和校验实现：校验在后端 `export-schema.ts` 等处另写了一份 zod（见下「契约与校验的差别」）。
- 改字段的流程（文件头与设计文档 §7.4）：要改先在设计文档待办登记，经前后端确认后由集成阶段统一改；各方允许在自己的目录里 `interface X extends …` 扩展。

## 单位与坐标约定
文件头注释是权威，这里列最容易出错的：

| 对象 | 单位 | 备注 |
|---|---|---|
| 视频片段入点 / 出点 | 秒 | 源视频内的时间；`duration = endTime − startTime` |
| 文字 / 图片 / 模糊 / 音频在时间线上的位置 | **占成片总时长的百分比**（`startPercent`、`widthPercent`） | 提交导出时换成成片秒数 |
| 画面位置 | 画面百分比，左上角为原点 | 图片、文字 PNG 的 `xPos / yPos` 在导出请求里是**中心点** |
| 文字像素值（字号、描边、阴影、背景高） | 以 **480px 画面高**为基准（`TEXT_BASE_HEIGHT`） | 渲染按输出高度放大 |
| 音量（编辑器内） | 百分比，100 = 0dB，0 = 静音，1000 = +20dB | |
| 音量（导出请求内） | **线性增益**，`volume / 100`，0~10 | 用 `volumePercentToGain()` 换算，4 位小数 |
| 成片总时长 | Σ 视频片段时长 | 转场不缩短（`TRANSITION_TIMELINE`） |
| 模糊的 `x / y / width / height` | 0~100 的数值，不带 `%` | 与图片的 `"50.00%"` 字符串写法不同 |
| 媒体地址 | 本站 `/media/...` 或 http(s) | |
| 错误 | HTTP 4xx + `statusMessage`（中文） | 分页响应统一 `{ rows, total }` |

## 内容地图
| 区块 | 主要导出 | 谁用 |
|---|---|---|
| 范围与常量 | `LIGHTEDIT_LIMITS`、`OUTPUT_RESOLUTIONS`、`TRANSITION_TIMELINE`、`TEXT_BASE_HEIGHT` | 前端为主；后端只用 `placedQuery`（见 [来源素材](source-materials.md)） |
| 转场 | `TRANSITIONS`（key、中文名、预览着色器、`xfade` 候选）、`TRANSITION_KEYS` | 前端画预览；后端渲染按 `xfade` 候选降级（[渲染管线](render-pipeline.md)）、校验按 `TRANSITION_KEYS` |
| 花字、字体 | `FLOWER_TEXTS`（26 款）、`BUILTIN_FONTS`、`DEFAULT_FONT`、`SUBTITLE_FONT`、`FONT_FILE_RE` | 前端；后端只用 `FONT_FILE_RE` 校验字体收藏 |
| 文字动画 | `TextAnimationPreset`（37 个）、`TEXT_ANIM_*` | 前端界面；后端校验与渲染 |
| 编辑器模型 | `VideoSegment`、`TextClip`、`BgmClip`、`ImageClip`、`MosaicClip`、`TransitionClip`、`EditorState`、`PersonalTemplateStyle` | 前端；后端把 `EditorState` 当不透明 JSON 存取 |
| 导出请求 | `RecreateExportSubmitReq` 及片段、图片、音频、模糊子类型 | [导出接口](export-api.md) |
| 导出任务 | `EXPORT_STATUS`、`EXPORT_STATUS_TEXT`、`EXPORT_TABS`、`RenderStage`、`ExportPageReq`、`ExportTaskRow`、`ExportTaskDetail`、确认 / 退回 / 取消 / 批量下载的请求响应、`CONFIRM_MESSAGES`、`EXPORT_MESSAGES`、`MATERIAL_TAGS` | [导出任务](export-tasks.md) |
| 字典与命名 | `PRODUCT_LINES`、`PRODUCT_LINE_ALIAS`、`DEFAULT_PRODUCT_LINES`、`ProductLineItem`、`LanguageItem`、`applyMaterialTag()`、`MATERIAL_NAME_TAIL_RE` | [字典](dictionaries.md)、种子、前端命名 |
| BGM / 字体 / 字幕 / 分离 | 各自的请求响应类型、文案、`BGM_UPLOAD_EXTS`、`SUBTITLE_LIMITS`、`SEPARATION_LIMITS` | 对应各篇 |
| 来源素材 | `SourceEpisodesResp`、`PlacedMaterialsResp`、`ProjectVideosResp` 及条目类型 | [来源素材](source-materials.md) |
| 纯函数 | `volumePercentToGain`、`dbFromPercent`、`percentFromDb`、`totalDuration`、`percentSpanToSeconds`、`transitionMaxDuration` | 前端为主 |

## 规则与约束
- **`EditorState` 是退回重做的依据**，`version` 固定 1（`EDITOR_STATE_VERSION`）。改了结构必须升版本并写迁移函数，后端只校验 `version` 是整数，旧任务里的 `editorState` 会原样回到前端。
- `RecreateExportSubmitReq.titles` 与 `ExportTitleConfig` 只为兼容保留，新前端不用，渲染端忽略。
- `ExportBgmConfig.loop` 恒 `false`；`composeEngine` 只是记录，固定 `'ffmpeg'`；`ExportMosaicConfig.coordinateOrigin` 只是记录。后端接受这些字段但渲染不读。
- `EXPORT_TABS` 里「处理中」= `[0, 1, 3, 5]`，把失败和已退回也算进去，页签里没有单独的「失败」。
- `MATERIAL_NAME_TAIL_RE` / `applyMaterialTag`：把名字结尾 `_(ec|yp|hj|tp)-N(-标签)?-(auto|ztec)` 改成 `_ec-N[-标签]-ztec`。后端不调用它，只有前端用。
- 常量里的 `LIGHTEDIT_LIMITS` 绝大多数是**前端交互范围**（字号、缩放、撤销栈…），后端并不据此校验，后端的上限在 zod schema 里另写（例如音量 0~10、淡入淡出 0~10 / 0~60、模糊强度 0~20）。

## 契约与校验的差别
修改契约时要同步检查后端实现，以下是已知不是自动同步的地方：

| 契约 | 后端 | 注意 |
|---|---|---|
| `TextAnimationPreset` 联合类型（37 个） | `export-schema.ts` 里手写的 `ANIM_PRESETS` 数组，以及 `render/anim.ts` 的 `IN_TYPES / OUT_TYPES / APPROX_PRESETS` | **三处手工同步**。新增预设只改类型，后端会静默把它当「无动画」丢掉 |
| `TRANSITIONS[].xfade` 候选 | `render/transitions.ts` 的 `CUSTOM_TRANSITIONS`（仅 2 个 key）和降级顺序 | 加新转场要同时在两处处理 |
| `ExportTaskDetail.resultMeta` 只声明了 `width / height / durationMs / sizeBytes / md5 / fps` | 实际还有 `bitrateKbps / coverUrl / warnings / renderMs / timings / cacheHits / attempt` | 前端要用警告得自己扩展类型 |
| `ExportPictureConfig.xPos` 等是 `string`（`'50.00%'`） | zod 同时接受 `"50.00%"`、`"50"`、`50` | 契约比实现窄 |
| `SubtitleSubmitReq.bizType?: 'recreate'` | zod 只限长度 ≤ 32 | |
| `LIGHTEDIT_LIMITS.textAnimation.default = 0.5` 秒 | 后端缺省 **1.0** 秒 | 前端没传时长时才会差，前端应该总是传 |
| `LIGHTEDIT_LIMITS.transition.min = 0.2` | 创建时夹到 0.2~3，渲染时 < 0.1 硬切 | |
| `EXPORT_MESSAGES.projectRequired` | `export-schema.ts` 里写的是同样内容的字面量，没有引用常量 | 改文案要两处改 |

## 与原版的差异
契约字段对齐原版 `HighlightExportSubmitReqVO` 及相关 VO，但：去掉了 `exportSource`、`highlightTaskId`、`styleMetadataUrl` 等高光 / 火山专用字段；新增 `clientRequestId`、`editorState`、`pictures[].source / zIndex`；模糊坐标统一 0~100；响应去掉了 `R<T>` 包装。完整对照见 `docs/analysis/lightedit-backend.md` §2。

## 排查
- TypeScript 报 `shared/lightedit` 找不到导出 → 前端 import 的是旧名字；契约改名后要全局搜（前端 `app/`、后端 `server/`、`scripts/`、`prisma/seed.ts`）。
- 前端提交被后端 400「参数不合法：…」→ 对照上表和 `export-schema.ts`，契约放得更宽或更窄的字段最常出这种问题。
- 动画 / 转场预设在后端不生效 → 看上表第一行，三处名单是否都有。
- 退回重做后编辑器内容缺失 → 看 `ExportTask.editorState` 里有没有那部分；后端不会裁剪它，缺的话是提交时前端没带。
- `seed.ts` 在 Node 下报浏览器 API 未定义 → 有人在契约文件里引入了浏览器专用代码。
