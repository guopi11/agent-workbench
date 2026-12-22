---
title: 轻加工 · 播放引擎与预览画面
type: module
summary: 双缓冲 video 的预览引擎、转场预览、BGM 同步、音量放大，以及画面上的文字图片模糊覆盖层
files:
  - app/composables/light-edit/usePlaybackEngine.ts
  - app/components/light-edit/preview/
  - app/utils/light-edit/preview-audio-boost.ts
keywords: [播放引擎, 预览, 播放器, PreviewPlayer, OverlayLayer, 覆盖层, 双缓冲, 转场预览, 素材预览, 音量放大, Web Audio, GainNode, 安全线, 分段播放, 加载下一段, 画面拖拽, 居中吸附, 花字预览]
related: [lightedit/editor-store.md, lightedit/editor-transitions.md, lightedit/editor-text-render.md, lightedit/ui-timeline.md, lightedit/editor-overview.md]
owner: S2
updated: 2026-12-22
---

# 轻加工 · 播放引擎与预览画面

## 职责与边界
- **预览是实时播放，不是逐帧合成**：两个 `<video>` 轮流扛当前片段，`requestAnimationFrame` 循环按 active 视频的 `currentTime` 推算时间线上的全局时间；文字 / 图片 / 模糊是盖在视频上的 HTML 元素；BGM / 人声是独立的 `HTMLAudioElement`；转场用 WebGL 画布盖在两路视频上。成片由后端 FFmpeg 渲染，预览只保证时机、时长、层级一致，**画面细节不保证一致**。
- 引擎只读写 store 里的 `playhead`、`playing`、`segments`、`boundaries`、`content`、`ui.mute*`，不改时间线内容；唯一例外是装载视频后调用 `store.refineDuration` 做时长校准。
- 不做：时间线的绘制和手势（[ui-timeline.md](ui-timeline.md)）、转场着色器本身（[editor-transitions.md](editor-transitions.md)）、文字的 CSS / 烘焙样式（[editor-text-render.md](editor-text-render.md)）。

## 文件地图
| 文件 | 职责 |
|---|---|
| `composables/light-edit/usePlaybackEngine.ts` | `createPlaybackEngine(store, { a, b, canvas, preview })`：装载、seek、播放循环、转场、音频同步、素材预览 |
| `components/light-edit/preview/PreviewPlayer.vue` | 播放器壳：舞台尺寸、两个视频 + 转场画布 + 覆盖层 + 素材预览浮层 + 控制栏；创建引擎并 `defineExpose({ engine })` |
| `components/light-edit/preview/OverlayLayer.vue` | 文字 / 图片 / 模糊覆盖层的显示、选中、拖动、缩放 |
| `utils/light-edit/preview-audio-boost.ts` | 预览音量高于 0dB 时用 Web Audio `GainNode` 放大 |

## 双缓冲与时钟
- 两个槽 A / B，各记 `{ segId, url, ready, token, seekTo }`。当前片段在 `view.active` 槽里播，**下一段在另一槽预加载并 seek 好**（`preloadNext`），段末直接交换两槽，主播放器不 `load()`，画面不断。
- 全局时间 = 当前片段起点偏移 + `(video.currentTime − seg.startTime)`，夹在总时长内；`view.index` 是当前片段下标。
- 段末判断：`video.ended || currentTime ≥ endTime − 0.05`。**不能只看 `ended`**，因为 `endTime` 经常比文件实际时长略小或略大。
- 播到最后一段末尾：`playhead = total`，自动暂停；已在末尾再点播放则从 0 重新开始。
- 装载走 `loadInto(slot, seg, time)`：每次装载给槽位 `token + 1`，所有回调（`loadedmetadata` / `seeked` / `error` / 8 秒超时）先比对 token，过期的直接丢弃。

按设计规避的竞态（注释里编号 1~8，是浏览器测试的验收点）：
| # | 问题 | 规避办法 |
|---|---|---|
| 1 | `load()` 补发的 `pause`、文件尾 `ended` 被误当成用户暂停 | 播放意图只存在 `store.playing`，元素事件不改意图 |
| 2 | 换源时 `loadedmetadata` 回调晚到 | 每槽 token，过期回调丢弃 |
| 3 | 加载期间用户按了暂停 | 加载完成后先看意图再 `play()` |
| 4 | `endTime` 与文件时长有出入 | 段末判断用 `ended` 或 `endTime − 0.05` |
| 5 | 播到末尾再点播放 | 从头播，全局时间钳到总时长 |
| 6 | 段末下一段还没就绪 | `view.holding`：停在最后一帧等，最多 15 秒，角标「正在加载下一段…」，超时硬切 |
| 7 | 等待期间视频轨被改 | 放弃等待，按新时间线重新定位 |
| 8 | 意图是播但元素停着 | 每帧自愈：元素就绪且 `paused` 就补一次 `play()` |

视频轨被改时：暂停状态下，对「`id:start:end:url` 拼成的签名」做 `watch`，变化就 `seek` 回当前播放头；播放状态下由 `tick` 发现槽里的片段已不是当前下标的片段，自己重新 `seek`。

## 转场预览
口径与后端一致（`TRANSITION_TIMELINE = 'non-overlap-centered'`）：**不缩短总时长，以切点为中心**，窗口是 `[切点 − d/2, 切点 + d/2]`。
1. 进入窗口前，另一槽已把右段 seek 到 `startTime − d/2`（入点不足 d/2 时停在首帧补帧，到 `cut − startTime` 才开始播），静音。
2. 窗口内每帧 `progress = (now − (cut − d/2)) / d`，把 from（左段）和 to（右段）两路 `<video>` 作为纹理交给 `VolcTransitionRenderer` 画到 `<canvas>`。
3. 到切点时时钟切到右段（`view.index + 1`、交换 active），左段继续在原槽播完后半段，直到 `progress ≥ 1`。左段需要超出 `endTime` 的画面，源视频里没有就会停在末帧。
4. 右段素材没就绪时**不等待，照常硬切**。
5. WebGL 不可用，或视频跨域没有 CORS 头导致 `texImage2D` 抛 `SecurityError`（渲染器标记失败）时，退化为 CSS 交叉淡化（`view.cssFade`），画布隐藏。同源的 `/media/...` 不会触发。

音频**不交叉淡化**：切点前听左段，切点后听右段，与后端「音频按未展宽的 `[start, end]` 拼接」一致。

`previewTransition(rightSegId)`（「切点前后各 1 秒的专门预览，之后接着播」）已实现，但**目前没有调用方**：选转场卡片、改时长、点接缝都不会触发专门预览，用户要自己把播放头拖到切点附近播放。

## 音频
- **视频原声**（`applyVideoAudio`）：`muted = seg.muted || ui.muteVideo || volume ≤ 0`；`volume = min(100%, 片段音量) × 淡入淡出增益`。非当前槽一律静音：转场前半段右段静音预播，切点之后左段在切点处被静音。
- **BGM / 人声**（`syncAudio`）：每个 clip 一个 `Audio`（按 clip ID 缓存，地址变了重建，clip 没了释放）。在 `[起点, 起点 + 可见宽度)` 内才播；与目标位置偏差 > 0.3 秒才 `currentTime =` 校正（避免每帧 seek 造成爆音）；暂停 / 加载中 / 等待下一段时一律暂停。目标位置 = `sourceOffset + (播放头 − 起点)`。
- **淡入淡出**按「实际导出时长」（可见宽度）算，淡入优先。
- **放大（> 0dB）**：`HTMLMediaElement.volume` 上限 1，超过部分走 `preview-audio-boost.ts`：`createMediaElementSource → GainNode → destination`，元素 `volume` 管 0~1，`GainNode` 补倍数（上限 10，即 +20dB）。
  - 两条不可逆约束：元素一旦接入就永远走 Web Audio（`AudioContext` 挂起时无声）；媒体必须可跨域读取，否则**整段静音且不报错**。
  - 引擎对**同源 `/media/...`** 直接接入，没有逐个探测 CORS（原版有探测并回退到视频代理）。所以音量 > 100% 的片段如果用的是外部 http 地址，接入后预览会静音；由于 A / B 两个 `<video>` 元素反复换源，一旦接入就永远在 Web Audio 里，之后换到跨域地址同样静音。
  - 编辑器卸载时 `dispose()` 关闭 `AudioContext`；每个编辑器实例一份。
- 自动播放策略拦截（`NotAllowedError`）时，引擎把元素静音再 `play()` 一次；下一帧 `applyVideoAudio` 会按片段设置重置 `muted`，所以静音重试只影响被拦截的那一次。

## 素材预览浮层
素材面板点「预览」→ `openMaterialPreview({ key, urls, index, start, end })`：先 `pause()` 时间线，再在独立 `<video>` 里播，浮层盖住整个舞台，角标「素材预览 · 不影响时间线」。`end > 0` 时播到该时间停住；`urls` 多个时按顺序连播（目前面板只传单个 URL）。播放键、进度条在预览中控制预览视频；点时间线播放会先关闭预览。

## 画面舞台
- `PreviewPlayer` 的舞台**固定 9:16**（输出画面），用 `ResizeObserver` 在容器里取最大的 9:16 矩形；视频 `object-fit: contain`，非 9:16 的素材有黑边。**原版舞台比例跟随视频实际宽高比**，这里改成与输出一致，覆盖层的百分比坐标因此直接对应输出画面，不需要换算黑边。
- 「安全线」是舞台四周各内缩 10% 的红色虚线框，只在预览里显示，默认开。
- 全屏作用于播放器根节点，监听 `fullscreenchange` 重新量舞台。
- 预览静音按钮同时切 `muteVideo / muteBgm / muteVocals`，不影响导出。

## 覆盖层（OverlayLayer）
| 项 | 规则 |
|---|---|
| 可见 | `[start, end)` 左闭右开；铺到结尾的片段在最后一帧仍显示 |
| 层级 | 文字 `z-index = 6 + row`；图片、模糊没有 z-index（见排查） |
| 字号等像素值 | 以 480px 画面高为基准，`scale = stageH / 480` |
| 文字动画 | 每帧用 `textAnimFrameAt(animation, 播放头 − 起点, 片段时长)` 求值，写进 `opacity / transform / clip-path / mask-image`；暂停、拖播放头都能看到对应帧。原版是 CSS keyframes + 负的 `animation-delay` |
| 花字 | 不用 CSS 叠层，用 Canvas 烘焙的 PNG 贴图（`flowerPreview`，按 1280 高、9:16 渲染再按舞台高缩放），按「花字 + 内容 + 字体 + 字号 + 颜色 + 对齐 + 粗斜 + 框宽」缓存，最多 200 张；贴图出来前显示普通文字，贴图出来后原文字 `visibility: hidden`（仍用来测高） |
| 文字框高度 | `ResizeObserver` 观察文字内容元素，高度 + 2% 回写 `fitTextBoxHeight`（只撑大）；拖动中不回写 |
| 拖动 | 开始时 `beginGesture`，过程 `patchLive`，松手一步撤销。中心离画面中线 ≤ 6px 吸附并显示红色参考线 |
| 文字缩放 | 4 个角，只改框，不改字号；最小宽 10%，最小高 = 字号换算高度 + 2%（不低于 5%） |
| 图片缩放 | 右下角，等比，宽 `sizePercent` 每拖 1% 画面宽变 2%（中心不变），范围 5~100 |
| 模糊 | `backdrop-filter: blur(强度 × 0.4 × scale px)`；右下角缩放，宽高 ≥ 5%，不超出画面 |
| 多选 | 画面里 Ctrl/⌘ 点击只对文字有效 |

## 与原版的差异
- 舞台比例固定 9:16（见上）。
- 转场预览不再把「非交叠」和「重叠」混着用，统一以切点为中心。
- 花字预览用 Canvas 自己渲染，不依赖火山 VEVEditor SDK（原版从 CDN 加载约 18MB 的 SDK）；没有「精确预览」弹窗，也没有 6 种「画面特效预览」。
- 视频地址没有 `previewUrl` 失败回退（`previewUrl` 字段存在，素材面板不会写它）。
- 音量滑杆 / 静音按钮在原版两个场景都隐藏；这里有一个「预览静音」。

## 排查
- 点播放没声音 → 先看片段是否 `muted`（人声分离后原片静音）、时间线「视频 / BGM / 人声」静音按钮、播放器静音按钮；再看是否音量 > 100% 且地址跨域（接入 Web Audio 后静音）。
- 画面停在最后一帧、角标「正在加载下一段…」 → 下一段视频没装载好（网络慢或地址 404）；15 秒后硬切。看 Network 里该地址。
- 转场没有 WebGL 效果、只有淡化 → 控制台是否有 `[light-edit-volc] 转场纹理上传失败`：视频跨域缺 CORS 头，或浏览器不支持 WebGL。
- 暂停时拖视频轨后画面没跟着变 → `watch` 的签名不含音量等属性，只含 `id/start/end/url`；改这些属性不会触发 seek，这是预期。
- 拖文字时框高度乱跳 → `fitTextBoxHeight` 只会变大；拖动期间（`dragging`）会跳过回写。
- 转场进行时画面里看不到图片 / 模糊（按 CSS 层级推断，未在浏览器里逐项验证）→ 转场画布 `z-index: 3` 盖在没有 z-index 的图片和模糊上，文字（z-index ≥ 6）不受影响；转场结束后恢复，只影响预览，不影响导出。
- 点画面空白处不取消选中（按 DOM 结构推断）→ `OverlayLayer` 铺满舞台并接收了点击，`.stage` 上的 `@pointerdown.self` 命中不到；要取消选中请点时间线空白处。
- 视频宽高比不对 → `view.aspect` 只用于记录，舞台比例固定 9:16，不会随素材变。
- BGM 与画面有 0.3 秒以内的偏差 → `AUDIO_DRIFT = 0.3`，偏差超过才校正；调小会每帧 seek 造成爆音。
