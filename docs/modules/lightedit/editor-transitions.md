---
title: 轻加工 · 转场预览（WebGL 近似着色器）
type: module
summary: 11 种转场的 WebGL 近似预览，只保证时机和时长与成片一致，效果与 xfade 不同
files:
  - app/utils/light-edit/volc-transitions.ts
  - app/utils/light-edit/volc-transition-renderer.ts
keywords: [转场, 转场预览, WebGL, gl-transitions, 着色器, xfade, 交替出场, 旋转放大, 泛开, 六角形, 故障转换, 飞眼, 梦幻放大, 立方转换, 透镜变换, 晚霞转场, 圆形交替, volc, 火山转场]
related: [lightedit/editor-playback.md, lightedit/editor-store.md, lightedit/ui-panels.md, lightedit/ui-params-panel.md, lightedit/render-pipeline.md]
owner: S2
updated: 2026-12-22
---

# 轻加工 · 转场预览（WebGL 近似着色器）

## 职责与边界
- 给播放引擎提供「把左右两段视频按 `progress` 混合到一个 `<canvas>`」的能力。引擎负责时机（切点前后各 `d/2`、`progress` 怎么算），本文的渲染器只负责「给定两个纹理源 + 转场类型 + progress，画一帧」。引擎里的转场时序见 [editor-playback.md](editor-playback.md)。
- **预览不等于成片**。成片由后端 FFmpeg `xfade` 渲染（候选选择、`custom` 表达式、降级与 warning 见 [render-pipeline.md](render-pipeline.md)），同一个转场 key 在前端用的是 gl-transitions 里语义最接近的开源着色器，在后端用的是 `xfade` 的候选效果，两边的运动细节、色彩、缓动都可能不同。只有**时机和时长**一致，11 种转场在预览里互相可区分。
- 转场的名称、列表、`xfade` 候选的权威来源是 `shared/lightedit.ts` 的 `TRANSITIONS`，UI（转场面板、参数面板、时间线）都读它。本文的两个文件里的 `VOLC_TRANSITION_LIST`、`isVolcTransitionType` 等是原版遗留，**没有调用方**，只有 `VolcTransitionType` 这个类型被渲染器引用。

## 文件地图
| 文件 | 职责 |
|---|---|
| `volc-transitions.ts` | 11 个转场的类型 `VolcTransitionType`（与 `shared` 里 `TransitionType` 是同一组 key，各自定义）、原版的名称列表和 CSS 缩略图 class |
| `volc-transition-renderer.ts` | 11 份 GLSL、`VolcTransitionRenderer`（WebGL1）、各转场的渲染尺寸上限、缩略图生成函数（未使用） |

## 转场对照
| key | 名称 | 预览着色器（gl-transitions v1.71.0） | 预览渲染最长边 | 成片 `xfade` 候选（按优先级，取当前 FFmpeg 支持的第一个，都不支持用 `fade`） |
|---|---|---|---|---|
| `alternateExit` | 交替出场 | swap | 720 | hlslice / hrslice / slideleft |
| `rotateZoom` | 旋转放大 | rotate_scale_fade（scale 由 8 改为 2） | 960 | zoomin / fade |
| `spreadOpen` | 泛开 | Radial | 960 | radial / fadewhite / distance |
| `hexagon` | 六角形 | hexagonalize | 720 | pixelize / dissolve |
| `glitchTransition` | 故障转换 | GlitchMemories | 960 | pixelize / hblur |
| `flyingEye` | 飞眼 | flyeye | 960 | circleopen / circlecrop |
| `dreamZoom` | 梦幻放大 | DreamyZoom | 960 | zoomin / fadeslow |
| `cubeTransition` | 立方转换 | cube | 720 | coverleft / slideleft |
| `lensTransition` | 透镜变换 | CrossZoom（局部变量改名防遮蔽） | 480 | circleclose / zoomin |
| `sunsetTransition` | 晚霞转场 | undulatingBurnOut（烧穿色改暖橙） | 720 | fadewhite / fade |
| `circleAlternate` | 圆形交替 | circleopen | 960 | circleclose / circleopen |

只放了火山官方标记「支持非交叠」的 11 项。原版官方共 23 项，其余 12 项在非交叠布局下预览有效果而成片没有，所以不放；原版曾加过的「闪黑 / 闪白」不在资源表里，也已移除。新增转场前要同时改 `shared` 的 `TRANSITIONS`、渲染器里的 GLSL 和后端 `xfade` 候选。

## 渲染器的约定
- **必须是 WebGL1（GLSL ES 1.00）**。每个着色器的 uniform 参数都改成 `const` 并填了官方注释里的默认值——渲染器只传 `progress`、`ratio`、`_fromR`、`_toR` 四个 uniform，不设置的 uniform 在 WebGL 里是 0，会除零或全黑。
- 着色器按类型**懒编译并缓存**；某一个编译失败只让该转场的 `render` 返回 `false`（调用方降级成 CSS 淡化），不影响其他。
- 画布分辨率 = `from` 视频的宽高比 × 该转场的最长边上限（`CrossZoom` 每片元 40 次采样，1080P 会掉帧，压到 480）。画布 CSS 是 `object-fit: contain`，与视频一致。
- 纹理上传：每帧 `texImage2D(from)`、`texImage2D(to)`，`UNPACK_FLIP_Y_WEBGL = 1`。视频还没解出第一帧时 `render` 返回 `false`。
- **跨域视频没带 CORS 头**时 `texImage2D` 抛 `SecurityError`，渲染器置 `failed = true`，**此后整个编辑器会话里所有转场都走 CSS 淡化**，直到刷新页面。本站 `/media/...` 同源，不会触发；外部 http 素材地址（已投放素材、外链视频）可能触发。
- 引擎在 `dispose()` 里调用 `renderer.dispose()` 释放 program、纹理、buffer。

## 时间与时长规则
- 时长 0.2 ~ 3 秒，保留 1 位小数，默认 0.5；切点上限 `min(3, 左片段时长, 右片段时长)`。这些常量在 `shared` 的 `LIGHTEDIT_LIMITS.transition` 和 `transitionMaxDuration` 里；渲染器文件里另有一份同值常量和 `clampVolcTransitionDuration`，没有调用方。
- 预览按 `TRANSITION_TIMELINE = 'non-overlap-centered'` 画：窗口是 `[切点 − d/2, 切点 + d/2]`，`progress` 线性。成片同口径（`xfade offset = 切点 − d/2`，音频不交叉）。这解决了原版「文案写非交叠、预览注释写 xfade 重叠」的矛盾。

## 与原版的差异
| 点 | 原版 | 这里 |
|---|---|---|
| 成片引擎 | 火山 DirectEdit 云端资源，预览是近似 | 本地 FFmpeg `xfade`，预览也是近似，两者效果不同 |
| 面板缩略图 | 首次进入面板时离屏渲染 13 帧，悬停循环 | 没有；`renderVolcTransitionThumbnails` 已实现但转场面板不调用 |
| 转场预览 | 选卡片 / 改时长 / 「重新预览」触发专门预览 | 引擎有 `previewTransition`，**没有调用方**；用户需自己播放经过切点 |
| 提示文案「不代表最终效果」 | 面板里有 | 没有 |
| 历史腾讯枚举清洗 | 草稿 / 退回时丢弃 | `editor-model.ts` 的 `contentFromEditorState` 里有过滤，但没有调用方，`LightEditor.loadState` 不经过它，见排查 |

## 排查
- 预览里转场只是淡化 → 控制台是否有 `[light-edit-volc] 转场纹理上传失败`（跨域视频，且整个会话失效）或 `转场着色器 xxx 编译失败`（只影响该转场）；浏览器不支持 WebGL 也会这样。
- 预览效果和成片差别大 → 设计如此，对照上表两列；要让某个转场预览更接近成片，改 GLSL 或调整 `shared` 里的 `xfade` 候选顺序。
- 转场画面是黑的 → 着色器 uniform 没设默认值，见「渲染器的约定」；新增着色器时参数必须写成 `const`。
- 某个转场卡顿 → 降低 `VOLC_TRANSITION_MAX_RENDER_SIZE` 里该类型的上限。
- 草稿 / 退回恢复后转场丢了 → 切点右侧片段 ID 变了（`loadContent` 里 `withUniqueSegmentIds` 会给重复 ID 的片段换新 ID，转场按旧 ID 找不到切点），或切点两侧不足 0.2 秒；`transitionClips` 里的数据仍在，片段拉长后会重新出现。
- 非法转场 key（如旧版留下的枚举）出现在草稿里 → 载入时不会被清洗，`buildSegmentRanges` 会原样写进导出请求，是否被接受取决于后端校验；清洗函数 `contentFromEditorState` 没有调用方，见 [editor-store.md](editor-store.md)。
