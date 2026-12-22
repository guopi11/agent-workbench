---
title: 轻加工 · 编辑器 store 与时间线内容模型
type: module
summary: 时间线内容的唯一写入口：撤销重做、覆盖层跟随视频轨、选中、分割、转场、音频排布
files:
  - app/composables/light-edit/useEditorStore.ts
  - app/utils/light-edit/editor-model.ts
  - app/utils/light-edit/segment-anchor.ts
  - app/utils/light-edit/combo-switch.ts
  - app/utils/light-edit/audio-layout.ts
  - app/utils/light-edit/text-rows.ts
keywords: [store, useEditorStore, 撤销, 重做, undo, redo, mergeKey, 分割, 插入, 粘贴, 复制, 转场, 切点, 选中, 多选, 覆盖层跟随, segment-anchor, 换组合, combo-switch, BGM 排布, 人声, 文字多行, row, 吸附, 时长校准, 百分比, 时间线模型]
related: [lightedit/editor-overview.md, lightedit/ui-timeline.md, lightedit/editor-playback.md, lightedit/editor-export.md, lightedit/editor-subtitle.md, lightedit/shared-contract.md]
owner: S2
updated: 2026-12-22
---

# 轻加工 · 编辑器 store 与时间线内容模型

## 职责与边界
- `createEditorStore()` 返回一个普通对象（不是 Pinia），由 `LightEditor` 创建、`provideEditor` 注入，组件用 `useEditor()` 读写。它是时间线内容的**唯一写入口**：组件不直接改 `content`，一律调 action。
- 同一个 store 还放选中、剪贴板、视图状态（`ui`）、播放头和播放意图（由播放引擎写）、素材拖拽数据 `dragSource`、字幕识别 / 人声分离的进行中标记、视频实测宽高 `videoMeta`。
- 不做：接口调用（在 LightEditor 和面板里）、播放（在 [editor-playback.md](editor-playback.md)）、导出请求组装（在 [editor-export.md](editor-export.md)）。
- 上游：LightEditor、面板、Timeline、OverlayLayer、ParamsPanel 调 action；下游：`utils/light-edit` 里的纯函数（本文列的 5 个文件）。

## 文件地图
| 文件 | 职责 |
|---|---|
| `composables/light-edit/useEditorStore.ts` | store 本体：content、撤销栈、选中、全部编辑 action |
| `utils/light-edit/editor-model.ts` | 类型之外的模型工具：默认样式工厂（文字、字幕）、ID、秒 ↔ 百分比、`locateSegment`、切点 `buildBoundaries`、`resolveTransitions` |
| `utils/light-edit/segment-anchor.ts` | 视频轨变化时覆盖层怎么跟着走（锚到片段 + 源视频时间） |
| `utils/light-edit/combo-switch.ts` | 整条视频轨被替换时覆盖层 / 音频怎么按秒截断 / 延长 |
| `utils/light-edit/audio-layout.ts` | BGM / 人声轨排布：不重叠、拖动落点结算、补位、新增位置、分离结果插入 |
| `utils/light-edit/text-rows.ts` | 多行文字轨的行号分配、压缩、补齐 |

## 内容模型
`TimelineContent` 七个数组，类型在 `shared/lightedit.ts`：`videoSegments`、`textClips`（含识别字幕，靠 `subtitle` 字段区分）、`imageClips`、`mosaicClips`、`bgmClips`、`vocalsClips`（与 BGM 同结构）、`transitionClips`。它同时是撤销快照、本地草稿、导出 `editorState` 的内容部分。

必须记住的约定，错一个就会错位：
- **视频片段用秒**（源视频内入点 / 出点 + `duration`），**其余一律用「占成片总时长的百分比」**（`startPercent` / `widthPercent`，0~100）。成片总时长 `total` = Σ 视频片段 `duration`，转场不缩短它。
- 所以**总时长一变，所有百分比的含义就变了**。任何改变视频轨时长或顺序的操作必须走 `setSegments` 或 `replaceVideoTrack`，它们负责把覆盖层换算到新总时长。直接 `content.value = { ...content.value, videoSegments }` 会让文字、图片、BGM 等比拉伸。
- 画面位置是「相对输出画面（9:16）的百分比，左上角为原点」；图片 `xPos/yPos` 是**中心点**，文字 `region` 与模糊 `x/y/width/height` 是**左上角 + 宽高**。
- 字号、描边宽、阴影距离、背景高度等像素值以 480px 画面高为基准（`TEXT_BASE_HEIGHT`），渲染时乘 `画面高 / 480`。
- 转场挂在**切点右侧片段**的 ID 上（`TransitionClip.rightSegId`）。分割时左半段沿用原 ID，右半段是新 ID，所以原切点的转场保留、分割产生的新切点没有转场。
- 视频片段 ID 是数字，`newSegmentId` 取 `max(Date.now(), 已有最大 + 1, 上次发放 + 1)`，同一毫秒内连发也不撞号；覆盖层 ID 是 `前缀-时间戳36进制-序号`。

## 撤销 / 重做
**快照式**：每个 action 在改之前 `JSON.stringify(content)` 存一份（`UndoEntry.before`），撤销就是把快照写回。栈上限 50（`LIGHTEDIT_LIMITS.undoLimit`），重做栈在任何新编辑时清空。

三个入口：
| 入口 | 用法 |
|---|---|
| `commit(label, mutator, mergeKey?)` | 普通编辑。`mutator` 返回 `false` 或改完快照没变就不入栈。同一 `mergeKey` 且距上一步不到 1 秒时合并成一步（拖滑杆、连续输入） |
| `beginGesture(label)` → `end()` | 拖动、裁剪、画面内拖拽这类手势：过程中用 `patchLive` / `trimSegment` 实时改（不入栈），松手 `end()` 才记一步；改前后快照一样则不记 |
| `undo()` / `redo()` | 写回快照后 `pruneSelection()`，并用 `notify` 提示「已撤销：xxx」 |

约束与坑：
- 撤销只还原 `content`。**不还原**输出分辨率、`importedVideos`、`ui`、播放头、`videoMeta`。
- `refineDuration`（时长校准）和 `fitTextBoxHeight`（文字框撑高）直接改 content，不入栈，因为不是用户编辑。副作用是它们的结果会被带进之后的快照，撤销到更早的快照会把校准值一起退回，等引擎重新装载该视频时才会再次校准。
- `patchLive` 只在手势里用。在手势之外调它，这次修改无法撤销。
- 快照是整个 `content` 的 JSON。人声 / BGM 的 `waveform` 数组很大时，50 步栈会占几 MB 内存。
- 与原版的差异：原版只有撤销，分割 / 字幕识别 / 参数修改入栈，拖动 / 删除 / 粘贴 / 插入 / 添加不入栈；这里全部入栈并有重做。

## 视频轨变化 → 覆盖层重定位（`setSegments` + `segment-anchor.ts`）
原版用 `flush: 'sync'` 的 watch 监听视频轨，这里改成显式：插入、删除、裁剪、移动、分割都经 `setSegments(next)`，它在写入前用 `buildSegmentLayout` 算出前后两份布局，再对每条覆盖层调 `remapSpanBySegments`。撤销 / 载入草稿直接整体写 `content`，**不**再换算（快照本身已经是一致的）。

算法：覆盖层的起点、终点各自锚到「所在视频片段 ID + 源视频内的时间」（终点正好落在接缝上时归前一个片段，起点归后一个），新布局里按锚点反算时间线时间。片段 ID 找不到时（分割 / 撤销分割会换 ID）按「同一 `videoUrl` 且源时间落在其范围内」找回。

不同覆盖层的选项（`dropIfLost` = 锚点全丢时删除，`extendToEnd` = 原来铺到结尾的跟着新结尾）：

| 内容 | dropIfLost | extendToEnd | 说明 |
|---|---|---|---|
| 识别字幕（`subtitle` 有值） | 是 | 否 | 视频被删，字幕一起删 |
| 手动文字、图片、模糊 | 否 | 是 | 铺满全片的在片头插入视频后仍从 0 开始 |
| 人声 | 否 | 否 | 跟着被分离的那段视频走 |
| BGM | — | — | 不走锚点，按**绝对秒数**保留；成片变长且原来铺到结尾时延长到新结尾，不超过曲尾（`getAudioClipMaxEnd`） |

边界处理：重定位后短于 0.1 秒的，字幕删除；手动内容贴着新结尾保留原时长，不删。「铺到结尾」的判定容差 0.05 秒。重定位后文字行号 `compactTextRows` 压缩。

## 整条视频轨被替换（`replaceVideoTrack` + `combo-switch.ts`）
只用于「AI 制作导入」在时间线非空时：片段对不上，改按秒处理 —— 新成片更短，超出部分截掉，完全落在新结尾之后的（`start ≥ after − 0.05`）删除；更长则原来铺到结尾的延长到新结尾（BGM / 人声最长到曲尾）。识别字幕直接删，转场清空。整个过程是一次 `commit`，可一步撤销。

## 选中与剪贴板
- `selection` 是 `{ video[], bgm[], vocals[], text[], image, mosaic, boundary }`。普通点击清空后选一个；Ctrl/⌘ 点击只在 **视频 / BGM / 文字** 内多选并可互相混选，点到图片 / 模糊 / 人声 / 接缝会清掉其他选择。人声永远单选。
- `hasSelection` 不含接缝。
- 剪贴板取选中内容的优先级是 视频 > 文字 > 图片 > 模糊 > BGM > 人声，**视频和 BGM 混选时复制只会复制视频**。
- 粘贴：视频插到最后一个选中视频之后，没选则插到播放头所在片段之后，并重新发 ID（`withUniqueSegmentIds`）；文字 / 图片 / 模糊保持相互间隔，贴到播放头，文字另找空行；BGM / 人声贴到播放头附近最近的空位，放不下提示「轨道已排满」。
- `duplicateSelected`（右键「复制」、Ctrl+D）借用剪贴板立即粘贴，然后把剪贴板还原。
- 删除：视频至少保留 1 段（全选删除时保留首段并提示）；删视频时同时选中的 BGM / 文字一起删；删 BGM 后右侧 BGM **整块左移补位**（只平移不改时长，人声不补位）；删文字后压缩空行。

## 分割（`splitAt`）
切点离片段首尾都要 ≥ 0.1 秒（`splitMinGap`），否则提示「切点离片段开头或结尾不到 0.1 秒，未分割」。

| 对象 | 左段 | 右段 |
|---|---|---|
| 视频 | 沿用原 ID，保留淡入，淡出清零 | 新 ID，淡入清零，保留淡出 |
| BGM / 人声 | 保留淡入，波形按比例截断 | 新 ID，`sourceOffset += 切点在片段内位置`，波形取后半，保留淡出 |
| 文字 / 图片 / 模糊 | 原样 | 新 ID；文字动画用 `splitTextAnimation`：左段保留入场、右段保留出场，再各自按新时长压缩 |

`splitAtPlayhead`（V 键）：选中了单个文字 / 图片 / 模糊 / BGM / 人声就切它（播放头不在其上时提示）；否则切播放头下的视频片段。

## 转场（`setTransition`）
- 切点由 `buildBoundaries(segments, transitionClips)` 派生，ID 就是右侧片段 ID，`maxDuration = transitionMaxDuration(左, 右)` = `min(3, 左时长, 右时长)`。
- 某个切点上限 < 0.2 秒时，已存的转场在派生结果里变成 `null`（时间线上显示为灰色接缝），但 `transitionClips` 里的数据还在，片段拉长后会重新出现。导出走 `resolveTransitions`，只带当前有效的。
- 时长被夹紧到 `[0.2, 上限]` 并保留 1 位小数；改时长用 `transition-dur-<id>` 作 `mergeKey`，1 秒内合并成一步。

## 文字与行
- 文字的 `row` 决定时间线行和画面叠放顺序（大的在上）。`addText` 用 `findFreeTextRow` 找第一个不冲突的行；识别字幕用 `findFreeSubtitleRow`，**不与手动文字同行**，都不行就新开一行。
- `updateTexts(ids, patch)`：样式字段同步到所有选中的文字，`content` 只改第一条。
- `fitTextBoxHeight`：只撑大不缩小（内容变多框跟着长高；手动拉高的框保留），小于 0.2% 的变化忽略。
- `loadContent` 载入时：`withUniqueSegmentIds` 去重 ID、`normalizeTextRows` 补行号、`clampTextAnimation` 把动画时长压到片段时长内、清空选中和撤销栈。**它不校验文字片段字段是否齐全**（见排查）。

## 图片 / 模糊 / BGM / 人声
- 图片：新增时图片轨为空则铺满全片，否则接在末尾占 3 秒；默认宽 30%，中心 (50, 50)。`snapEnabled` 开启时 `snapImageTrack` 把图片按起点排序后**首尾相接**：源码里 `Math.max(cursor, Math.min(start, cursor))` 恒等于 `cursor`，所以第二张起总是被拉到前一张末尾，**有意留的空隙也会被吃掉**。需要空隙时先关闭时间线工具栏的「吸附」。
- 模糊：画面居中 20%×20%，从播放头起 2 秒（不足用剩余），强度 5。
- BGM：`placeNewBgm` 接在已有 BGM 末尾，宽度 = 曲长占成片百分比，剩余空间 > 2% 时截短；放不下找最大空隙，再放不下返回 null。同一轨不重叠，任何操作都不改变其他片段时长。
- 音频整体拖动松手 `settleAudio`：落点无重叠保持；与 1 个片段重叠则交换位置并保留中间空隙；压住多个或交换后仍重叠则退回原位并提示「该位置放不下，已退回原处」。
- 人声分离结果 `applySeparation`：原视频片段 `volume = 0, muted = true`；人声轨加一段（音量 100）；BGM 轨加一段（音量 80），与它重叠的已有 BGM 按原顺序顺移到它后面（可能被挤出时间线末尾，看不见也不导出）。

## 时长校准（`refineDuration`）
播放引擎装载视频拿到真实 `duration` 后调用：`maxDuration` 与实测差 > 0.5 秒时更新；`endTime` 落在实测 ±0.5 秒内时换成精确值并同步 `duration`；同时记下 `videoMeta[url]` 和片段的 `width/height`。**不入撤销栈，走 `setSegments`**，所以时长变化也会触发覆盖层重定位。

`endTime` 比实测时长大很多时（如已投放素材时长未知，默认截 0~60 秒，实际只有 20 秒）**不会被自动收缩**，只会把 `maxDuration` 改小，导出前的 `validateSegmentRanges` 会拦下，需要用户拖右边缘裁短。

## 与原版的差异
| 点 | 原版 | 这里 |
|---|---|---|
| 状态组织 | 21596 行 `index.vue` 里散落的 ref | store + 纯函数 |
| 文字模式 | 普通文字 / 火山花字两组 | 一组 `textClips`，`flowerText` 是字段 |
| 轨道禁用 `disabledTracks` | 有字段、无入口 | 不保留；静音只在 `ui.muteVideo/Bgm/Vocals`，只影响预览 |
| 吸附开关 | 默认开、无按钮 | 时间线工具栏有按钮 |
| 候选高光 / 组合素材 | 有 | 不保留，二创只有正片 / 已投放 / AI 视频三类素材 |

## 排查
- 加 / 删 / 裁视频后，文字、字幕位置整体漂移 → 检查是否绕过了 `setSegments`（直接写 `content.value.videoSegments`）；覆盖层只在 `setSegments` / `replaceVideoTrack` 里重定位。
- 撤销没反应或少一步 → 该操作没走 `commit`（用了 `patchLive` / 直接写 `content`），或两次操作的 `mergeKey` 相同且间隔 < 1 秒被合并了。
- 撤销后输出分辨率、导入列表没变 → 撤销只还原 `content`，设计如此。
- 刚载入的草稿 / 退回任务里，选中文字就报 `Cannot read properties of undefined (reading 'enabled')` → 旧结构的文字片段缺 `stroke` / `shadow` / `background` / `animation` 字段；`loadContent` 里的 `clampTextAnimation` 在 `animation` 缺失时就会抛错。`editor-model.ts` 的 `contentFromEditorState` 能补齐字段，但目前没有被调用。
- 图片轨上的图片总是首尾相接 → 吸附开着，关掉工具栏「吸附」。
- 转场灰色不可点 → 相邻两段任一不足 0.2 秒；拉长后恢复。
- 复制粘贴的字幕在重新识别时消失 → 粘贴会保留 `subtitle` 字段，重新识别按「中心点落在该片段范围内」删除旧识别字幕，粘贴出来的副本也算在内；粘贴的 `row` 是重新分配的。
- 导入 AI 视频后只有 5 秒 → 结果节点没有 `duration`，`projectItemToSegment` 兜底 5 秒；引擎校准只会把 `maxDuration` 改成实测，要手动把右边缘拉到实测时长。
