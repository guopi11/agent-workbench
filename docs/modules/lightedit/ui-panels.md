---
title: 轻加工 · 左侧工具面板（素材 / 文字 / 音频 / 特效 / 转场 / 模板）
type: component
summary: 左侧六个页签：素材、文字与花字、BGM 库、图片与模糊、转场选择、字体模板
files:
  - app/components/light-edit/panels/
keywords: [素材面板, 文字面板, 音频面板, BGM, 特效面板, 转场面板, 模板面板, 字体模板, 花字, 正片, 已投放素材, AI 视频, 素材预览, 上传图片, 模糊, 添加 BGM, 收藏, 拖入时间线]
related: [lightedit/editor-store.md, lightedit/ui-timeline.md, lightedit/editor-api-client.md, lightedit/editor-playback.md, lightedit/editor-subtitle.md, lightedit/editor-text-render.md, lightedit/source-materials.md, lightedit/bgm.md, lightedit/font-templates.md]
owner: S2
updated: 2026-12-22
---

# 轻加工 · 左侧工具面板

## 作用
`LightEditor` 左侧 280px 宽的区域，顶部六个页签（素材 / 文字 / 音频 / 特效 / 转场 / 模板），当前页签存在 `store.ui.editorTab`。面板是**薄 UI**：读自己的数据（接口），把动作交给 store；六个面板都用 `v-show` 保持挂载。

## 组件清单
| 组件 | 职责 | props / emits |
|---|---|---|
| `MaterialPanel.vue` | 三类素材：正片（按集）、已投放素材（近 7 天消耗榜）、AI 视频（画布里已完成的）；预览、追加、拖拽、画布导入 | props `engine`、`preselectNodeIds`；`defineExpose({ insertDropped })` |
| `TextPanel.vue` | 添加文字、识别字幕、26 款系统花字 | props `recognizing`；emit `recognize`（识别流程在 LightEditor） |
| `AudioPanel.vue` | BGM 库：全部 / 我的、搜索、时长筛选、试听、收藏、上传、添加到 BGM 轨 | 无 |
| `EffectPanel.vue` | 上传图片贴图、添加模糊区域 | 无 |
| `TransitionPanel.vue` | 对选中的接缝选转场类型 | 无 |
| `TemplatePanel.vue` | 字体模板：系统 + 我的，应用到文字、把选中的文字存为模板 | 无 |

## 状态与数据流
- 面板直接 `useEditor()` 取 store，`leApi`（[editor-api-client.md](editor-api-client.md)）取数据。面板之间不互相调用，只通过 store：`ui.editorTab`、`selection`、`dragSource`、`episodeFrom/To`。
- 「时间线为空」的守卫：文字、BGM、图片、模糊、模板都要求 `store.total > 0`，否则提示「先把视频素材放到时间线上…」。

## 素材面板
- 挂载时 `Promise.allSettled` 并发请求三个接口：`source-episodes`、`placed-materials`、`project-videos`（后端规则见 [source-materials.md](source-materials.md)），任何一个失败不影响其他（正片失败会弹错误提示，另两个静默）。
- **正片**：集数范围默认 `1 ~ min(返回的集数, 卡点集)`（取 `episodes.length`，即库里真正有视频的集数，不是剧的 `totalEpisodes`），卡点集标签「卡点 第 N 集」；「添加到时间线」按集顺序追加范围内每一集；也可单集「＋」或拖拽。范围会写进 `store.episodeFrom/To`，随草稿保存。没有封面（`coverUrl === null`）的集用 `<video preload=metadata>` 当缩略图。
- **已投放素材**：近 7 天消耗降序，前 20 带 `TOPn` 标。追加时默认截取 `[0, min(60 秒, 时长)]`，时长未知（0）时按 60 秒，`maxDuration` 先取 60，等引擎校准。默认折叠，不在 `open` 初始列表里。
- **AI 视频**：画布里状态成功的视频结果（同地址去重、画布顺序）。「全部添加」把整批追加。
- 追加（`append`）会过滤掉 `duration ≤ 0` 的素材并提示「有素材时长未知，已跳过；可先预览后再添加」。这条只拦正片和 AI 视频；已投放素材时长未知时走 60 秒默认，不会被拦。
- **画布导入**（`preselectNodeIds`）：加载完成后 `store.importProjectVideos(picked, Date.now())`；`watch` 再次变化时先刷新 AI 视频列表再导入。序号用 `Date.now()`，所以同一批视频再导一次也会导入。流程见 [editor-overview.md](editor-overview.md)。
- **预览**：`engine.openMaterialPreview({ urls: [url], end: 时长 })`，不影响时间线，见 [editor-playback.md](editor-playback.md)。
- **拖拽**：`dragStart` 把素材放进 `store.dragSource`，`dataTransfer` 设 `application/x-lightedit`（时间线 `dragover` 阶段读不到数据，只能靠 `types` 判断，所以这个类型必须有）和 `text/plain`；时间线 drop 后调 `insertDropped(index)` 取走。早期版本只设了 `text/plain`，拖拽不通，已修复，`verify/lightedit-ui-test.mjs` 有覆盖。

## 文字面板
- 「添加文字」：`store.addText('输入文字')`，铺满全片、行号取第一个空行、自动选中。内容要到右侧参数面板改（画面上**没有**双击编辑，所以默认文案不再写「双击编辑」）。
- 「识别字幕」：按钮上的计数跟随视频选中（没选 = 全部片段）。
- 花字网格：26 款，名称来自 `FLOWER_TEXTS`。有选中文字就把 `flowerText` 写到所有选中的文字（一步撤销），没有选中就新建一条「花字文字」。选「基础文字」（`basic`）等于清除花字（写 `''`）。**没有缩略图**，只有文字名。

## 音频面板
- 两个标签：「全部」`POST /api/bgm/global/list`，「我的」`POST /api/bgm/list`；一次取 50 条，**没有翻页**；关键字走 `keyword`（名称或 BGM ID），时长区间 `0-15 / 15-30 / 30-60 / 60-180 / 180-300 / 300+`（秒）。不传 `uploaderUserId`，所以没有原版的「我上传的 / 全部上传人」范围。
- 试听用面板自己的 `Audio`，与时间线播放**互不互斥**：试听时再点播放会同时出声（原版互斥）。
- 收藏：点星标先调接口，成功后原地改 `favorited`，**不会重新排序**（后端把收藏置顶，要重新加载才看得到）。
- 上传：`accept=.mp3,.wav,.aac,.m4a`，名称取文件名去扩展名、截 100 字，成功后切到「我的」并刷新。
- 添加：`store.addBgm`，接在 BGM 轨末尾，规则见 [editor-store.md](editor-store.md)。

## 特效面板
- 图片：扩展名在 `LIGHTEDIT_LIMITS.image.accept`（png / jpg / jpeg / gif / webp，没有原版的 svg）、≤ 5MB，先 `POST /api/media/upload` 再 `store.addImage(url, 去扩展名的文件名)`。
- 模糊：`store.addMosaic()`，从播放头开始 2 秒，画面居中 20%×20%。
- 原版「特效」页签里 6 张画面特效预览卡片（二分屏…镜像对称，只预览不导出）在这里**没有**。

## 转场面板
需要先在时间线点一个接缝（`selection.boundary`），否则卡片禁用、点击提示「请先在时间线上点击两段视频之间的接缝」。点卡片 → `store.setTransition(id, type)`：沿用该切点已有的时长，没有则 0.5 秒。时长在参数面板改。「移除转场」把类型置空。**没有缩略图**（`volc-transition-renderer.ts` 里生成缩略图的函数没有被调用），**选卡片后也不会自动预览**。

## 模板面板
- 列表 `POST /api/font-template/page`（`pageSize: 100`，不翻页），系统模板带「系统」标签，只有 `canDelete` 的才显示删除（带二次确认）。
- 点模板：有选中文字就 `updateTexts(ids, { ...样式, templateId })`，没有就新建一条文字（内容用模板里存的 `content`，没有则「模板文字」）。**不写内容**到已有文字，**会写动画**（原版不写动画），且直接用列表里的 `fontStyleJson`，不像原版先请求详情取最新。
- 保存：取第一条选中文字，样式字段 + `animation` + `flowerText` 序列化成 `PersonalTemplateStyle`；同名在后端拦截（错误文案原样提示）。
- 模板应用到较短的文字片段时，动画时长不会自动压缩（`updateTexts` 不调 `clampTextAnimation`）；导出前 `buildAnimFields` 会压缩，预览里可能短暂看到入场 + 出场超过片段时长的效果。

## 与原版的差异
| 点 | 原版 | 这里 |
|---|---|---|
| 素材来源 | 二创 + 高光两套面板 | 只有三类：正片 / 已投放 / AI 视频 |
| 文字页签 | 文字标题 / 识别字幕 / 花字图片 三张卡片 | 添加文字 / 识别字幕 / 花字网格；图片上传放在「特效」 |
| BGM | 表格 + 分页 + 试听条 + 与播放器互斥 | 列表 + 前 50 条 + 单曲试听，不互斥；有上传入口 |
| 转场、花字 | 带缩略图 | 纯文字 |
| 字体收藏、85 款业务字体 | 有 | 没有，见 [editor-text-render.md](editor-text-render.md) |
| 模板 | 分页，应用前取详情，不写动画 | 一次 100 条，直接应用，写动画 |

## 排查
- 素材面板空白、转圈不停 → 看三个接口 `/api/recreate/light-edit/*` 的 Network 响应；`localStorage['lightedit-mock']` 如果被设成 `on` / `auto`，会用本地 mock 数据，见 [editor-api-client.md](editor-api-client.md)。
- 点「＋」后没有加进时间线 → 素材 `duration ≤ 0` 被跳过（会弹警告）；预览不会回填时长，需要接口返回时长。
- 已投放素材加进去只有 60 秒或比素材实际更长 → 默认截取上限 60 秒；时长未知且实际更短时，`endTime` 会超过 `maxDuration`，导出前校验会拦。
- 拖素材到时间线没反应 → 已知缺陷，见 [ui-timeline.md](ui-timeline.md)。
- 点花字看不到变化 → 先确认有文字被选中（否则会新建一条「花字文字」）；花字贴图由 Canvas 异步渲染，出图前显示普通文字，见 [editor-playback.md](editor-playback.md)。
- BGM 列表里收藏了但没置顶 → 收藏只改本地状态，重新切换标签页或搜索一次才会按后端排序。
- 上传 BGM 报错 → 错误文案来自接口（类型 / 大小 / 个人重复），面板只原样展示；接口规则见 [bgm.md](bgm.md)。模板列表和保存的规则见 [font-templates.md](font-templates.md)。
- 模板「样式数据已损坏」→ `fontStyleJson` 不是合法 JSON，检查该条 `FontTemplate`。
