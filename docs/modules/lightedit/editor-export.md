---
title: 轻加工 · 导出请求构建与提交前校验
type: module
summary: 把时间线换算成导出请求（片段、文字图片、BGM、模糊、editorState）及提交前校验
files:
  - app/utils/light-edit/export-builder.ts
keywords: [导出, 导出请求, export-builder, buildExportRequest, segmentRanges, pictures, bgmList, mosaics, editorState, clientRequestId, 校验, 视频片段时间超出视频时长, 字幕识别中, 淡入淡出夹紧, zIndex, 文字烘焙坐标]
related: [lightedit/editor-overview.md, lightedit/editor-text-render.md, lightedit/editor-store.md, lightedit/editor-api-client.md, lightedit/ui-confirm-storage.md, lightedit/export-api.md, lightedit/render-pipeline.md, lightedit/shared-contract.md]
owner: S2
updated: 2026-12-22
---

# 轻加工 · 导出请求构建与提交前校验

## 职责与边界
- `export-builder.ts` 是纯函数：输入 `TimelineContent`、烘焙结果、`editorState`，输出 `RecreateExportSubmitReq`（类型在 `shared/lightedit.ts`）；另有两个提交前校验函数。**不发请求、不烘焙、不读 store。**
- 调用方是 `LightEditor.runExport`，流程见 [editor-overview.md](editor-overview.md)；文字怎么烘焙见 [editor-text-render.md](editor-text-render.md)；后端怎么校验见 [export-api.md](export-api.md)（`POST /api/recreate/export/create`），怎么渲染见 [render-pipeline.md](render-pipeline.md)，请求类型见 [shared-contract.md](shared-contract.md)。

## 请求字段来源
记 `T = Σ 视频片段 duration`（成片总时长），`pct→sec(p) = p/100 × T`，`round(v, n)` 保留 n 位小数。

| 字段 | 来源 / 换算 |
|---|---|
| `recreateProjectId` | props 的项目 ID |
| `clientRequestId` | LightEditor 生成的幂等 ID（内容没变时重试沿用同一个） |
| `returnedTaskId` | 退回重做时有值（**每次导出都带**，组件没有在第一次成功后清掉；后端只记录来源，不影响结果） |
| `resolution` | `{ width, height }`，1080×1920 或 720×1280，始终传 |
| `segmentRanges[]` | 视频轨逐段，顺序即成片顺序，见下 |
| `pictures[]` | 图片轨 + 烘焙文字 PNG，有才传 |
| `bgmList[]` | BGM + 人声，有才传 |
| `mosaics[]` | 模糊，有才传 |
| `editorState` | 完整时间线（含视频轨和人声轨），后端原样存，退回重做时原样返回 |
| `fontStyleJson` | 兼容字段，后端不解析；文字与 PNG 按 `clipId` 对应（原版按下标对齐，对不上） |
| `composeEngine` | 固定 `'ffmpeg'` |
| `titles[]` | **不再使用**，所有文字都烘焙成 PNG |
| `dramaId`、`bitrate`、`fps` | 不传（`dramaId` 后端按项目取；码率帧率走后端默认） |

### `segmentRanges[]`
- `episodeNum`：`sourceType` 是 `placed` / `project` 时为 0，否则取片段的集号。
- `startTime / endTime`：2 位小数；`videoUrl`：所有片段都带（正片带来源剧地址）。
- `volume`：线性增益 = `percent / 100`，4 位小数，范围 0~10（`volumePercentToGain`）；**`muted` 的片段按 0 导出**。
- `fadeInDuration / fadeOutDuration`：`clampFade` 夹紧后保留 1 位小数，0 不传。
- 转场挂在**切点左侧**片段上：先 `resolveTransitions`（只留切点还在、按当前上限夹紧后的），再按「右侧片段 ID」找到右邻关系，写到左段的 `transitionType / transitionDuration`；最后一段永远没有。
- `sourceType` 只有 `placed` / `project` 才传；`placed` 且 `materialId` 是整数才传 `materialId`。

### `pictures[]`
- 图片轨：`xPos / yPos` 是**中心点**，带 `%`（两位小数）；`width = sizePercent%`；`opacity < 100` 才传（0~1）；`source: 'image'`，`zIndex = min(99, 序号)`。
- 烘焙文字：按 `row` 升序，每条一张。PNG 的位置换算（`W/H` = 输出分辨率，`offsetX/Y` = PNG 里文字框左上角的位置）：
  ```
  wPct    = pngW / W × 100
  hPct    = pngH / H × 100
  leftPct = region.x − offsetX / W × 100      // 扣掉 PNG 四周的留白
  topPct  = region.y − offsetY / H × 100
  xPos = leftPct + wPct/2   yPos = topPct + hPct/2   width = wPct   height = hPct
  ```
  加上 `animIn/animInDuration/animOut/animOutDuration`（`buildAnimFields`：先按片段时长夹紧，「无」或时长 0 的一侧不传）、`source: 'text'`、`sourceClipId`、`zIndex = 100 + row`。图片 zIndex 0~99 保证文字总在图片上面。
- 内容为空（`trim()` 后）的文字不烘焙、不导出；某条文字没有对应的烘焙结果时被静默跳过。
- `endTime` 取 `min(T, ...)`；`endSec − startSec ≤ 0` 的片段丢弃。

### `bgmList[]`
- `duration` = 可见宽度（超出时间线末尾的部分截掉）换算成秒；`≤ 0` 或没有地址的丢弃。
- `volume` 同样是线性增益；`loop` 恒 `false`；`audioStartTime = sourceOffset`（> 0 才传，3 位小数）；`track: 'bgm' | 'vocals'`。
- **只有 BGM 轨写淡入淡出**，人声轨的 `fadeInSec / fadeOutSec` 被忽略。

### `mosaics[]`
`x / y / width / height` 是 0~100 的数字（不带 `%`，也不把 ≤ 1 当比例，修了原版的缺陷）；起止秒；`endTime ≤ startTime` 的丢弃；`blurStrength` 有值才传。

## 校验
| 函数 | 检查 | 错误文案 |
|---|---|---|
| `validateBeforeBake` | 项目 ID 为空 | `EXPORT_MESSAGES.projectRequired`「缺少二创项目信息，无法提交导出」 |
| | 视频轨为空 | 「没有视频片段可导出」 |
| | 有片段 `endTime ≤ startTime` | 「视频片段时间无效，无法导出：第 N 段（label）结束时间 … 不大于开始时间 …」，最多列 3 条 |
| | 有片段在识别字幕 | 「字幕识别中，请等识别完成后再提交导出」 |
| `validateSegmentRanges` | `startTime < 0` 或 `endTime > 视频时长 + 容差` | 「视频片段时间超出视频时长，无法导出：…」，最多列 3 条 |

- `validateSegmentRanges` 的「视频时长」优先用浏览器探测值（容差 0.5 秒）；探不到（`null`）时用片段的 `maxDuration` 兜底，容差放宽到 1 秒；两者都 ≤ 0 则不校验这一段。
- 校验顺序在 LightEditor 里是：`validateBeforeBake` → 探测 → `validateSegmentRanges` → 烘焙，所以不合格的时间线不会白烘焙。
- 这里只是**提前提示**；后端会再校验一遍（片段区间、地址类型、`sourceType`、项目归属），文案和范围见 [export-api.md](export-api.md)：片段 1~100 个、图片 ≤ 200、BGM ≤ 50、模糊 ≤ 50；`endTime` 超出本站文件时长 0.5 秒以上会被拒。

## 约束与坑
- 请求里没有 `titles`，所以退回重做和草稿恢复都不依赖它；`fontStyleJson` 也只是备份，**恢复只读 `editorState`**。
- `editorState` 在烘焙**之后**由 `currentState()` 生成（`savedAt` 是当前时间），幂等签名用的是去掉 `savedAt` 的版本。
- 淡入淡出夹紧 `clampFade`：每项 ≤ `min(10, 时长)`，两者之和 ≤ 时长，淡入优先；保留 3 位小数，写进请求时视频片段再取 1 位、BGM 取 2 位。
- 位置百分比的参照是**输出画面**，不是源视频；预览里非 9:16 的源视频是 contain 黑边，覆盖层坐标不随源视频比例变。
- 文字 PNG 的 `height` 一起传给后端；图片轨不传 `height`，后端按宽高比。

## 与原版的差异
| 点 | 原版 | 这里 |
|---|---|---|
| 文字 | 一部分走 `titles[]`（火山原生），一部分烘焙成 `pictures[]`，按字体 / 样式分流 | 全部烘焙，`titles[]` 不用，没有分流判断 |
| 烘焙基准 | 原片分辨率 | 输出分辨率 |
| 退回重做数据 | `fontStyleJson` + `titles/bgmList/pictures` 反推 | `editorState` 原样返回 |
| `bgmList` | BGM + 人声混在同一数组，不带 `track` | 带 `track` |
| `pictures` | 无层级 | `zIndex`（文字 100 + row，图片 0~99）、`source`、`sourceClipId` |
| 埋点 | 导出成功 / 失败各上报一次 | 没有 |
| 候选任务匹配、文字模式冲突两条校验 | 有 | 不存在这些场景 |

## 排查
- 导出提示「视频片段时间超出视频时长」→ 看该片段 `endTime` 与探测时长。已投放素材时长未知时默认 0~60 秒，实际更短就会触发；`maxDuration` 被引擎校准到实测值后 `endTime` 不会自动收缩，拖右边缘裁短即可。
- 成片里文字位置偏了几个像素 → 检查 PNG 的 `offsetX/Y`（四周留白）有没有被减掉；这个换算在 `buildPictures`，烘焙的留白在 `apng-encoder.ts`。
- 成片里文字在图片下面 → 看 `zIndex`；文字固定 `100 + row`。
- 成片缺某条文字 → 内容为空，或烘焙结果里没有这条的 `clipId`（上传失败会让整个导出中断，不会静默缺失）。
- BGM 在成片里比预览短 → `duration` 取可见宽度，超出时间线末尾的部分不导出。
- 人声淡入淡出没生效 → 人声轨不写淡入淡出，设计如此。
- 重试导出没有新任务 → 内容没变，`clientRequestId` 相同，后端返回已有任务。
- 后端报片段地址不合法 → 请求里的 `videoUrl` 必须是 `/media/...` 或 http(s)；外链视频被后端拒绝时，在素材面板里看该素材的地址。
- 字幕很多的长视频导出被拒、提示「参数不合法：pictures…」→ 所有文字都烘焙进 `pictures[]`，后端上限 200 张（图片 + 文字合计）；前端没有提前校验这个数量，也不会在烘焙前提示，烘焙和上传做完才被拒。
