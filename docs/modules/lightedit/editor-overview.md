---
title: 轻加工 · 剪辑器总览与生命周期
type: component
summary: 剪辑器外壳：挂载顺序、本地草稿、退回恢复、画布导入、快捷键、导出弹窗
files:
  - app/components/light-edit/LightEditor.vue
  - app/utils/light-edit/recreate-draft.ts
  - app/utils/light-edit/probe.ts
keywords: [轻加工, 剪辑器, LightEditor, 原片轻加工, 草稿, 恢复草稿, 24小时, 退回重做, restore, preselectNodeIds, 导出到轻加工, 快捷键, 提交导出, 导出弹窗, light-edit, 撤销重做]
related: [lightedit/editor-store.md, lightedit/editor-export.md, lightedit/editor-playback.md, lightedit/ui-timeline.md, lightedit/ui-panels.md, lightedit/ui-params-panel.md, lightedit/ui-confirm-storage.md, lightedit/export-api.md, lightedit/export-tasks.md, lightedit/subtitle-recognition.md, lightedit/vocal-separation.md, platform/media-storage.md]
owner: S2
updated: 2026-12-22
---

# 轻加工 · 剪辑器总览与生命周期

## 作用
`LightEditor.vue` 是二创工作台「轻加工」页签的全部内容（由 `ProjectWorkspace` 挂载，见 [页签壳](../recreate/project-page-shell.md)）：顶栏、左侧六个工具页签、中间播放器、右侧参数面板、底部时间线，外加导出弹窗。页签壳只负责三件事：首次点开才挂载、之后用 `v-show` 保留状态、把画布选中的节点和退回重做的请求作为 props 传进来。

它自己只管「生命周期和编排」：草稿的读写、退回恢复、快捷键、字幕识别和人声分离的调用顺序、导出弹窗。时间线内容的增删改在 store，纯计算在 `app/utils/light-edit/`，各自有文档。

## 组件清单
| 区域 | 组件 | 文档 |
|---|---|---|
| 顶栏（复制 / 粘贴 / 删除、总时长、输出分辨率、清空、导出） | LightEditor 自己 | 本文 |
| 左侧六个页签 | `panels/*` | [ui-panels.md](ui-panels.md) |
| 播放器 + 覆盖层 | `preview/*` | [editor-playback.md](editor-playback.md) |
| 参数面板 | `ParamsPanel.vue` | [ui-params-panel.md](ui-params-panel.md) |
| 时间线 | `timeline/Timeline.vue` | [ui-timeline.md](ui-timeline.md) |

props / emits：

| 名称 | 说明 |
|---|---|
| `projectId`（必填）、`shortPlayCode`、`shortPlayName` | 二创项目与关联剧目。项目 ID 是草稿 key 和导出请求的主键 |
| `preselectNodeIds` | 画布「导出到轻加工」选中的结果节点 ID，交给素材面板导入 |
| `restore` | 确认入库「退回重做」返回的完整导出请求（`ExportReturnResp.request`），只用其中的 `editorState` |
| `returnedTaskId` | 退回的原任务 ID，随导出请求提交，后端只记录来源 |
| emit `exported` | 导出任务创建成功，参数是 `RecreateExportCreateResp`；页面据此刷新确认入库列表 |
| `defineExpose({ store })` | 暴露 store 供外部读取，页面目前没有使用 |

## 状态与数据流
- 全部时间线状态在 `createEditorStore()` 返回的 store 里，`provideEditor(store)` 注入，子组件用 `useEditor()` 取，不经 props 传递。LightEditor 只自己持有导出弹窗状态 `exp`、导出幂等 ID `pendingRequest` 和字幕识别器实例。
- 子组件向上的事件只有三个，都由 Timeline 发出，LightEditor 转给别处：`drop-material` → `materialPanel.insertDropped(index)`；`separate` → `separate(segId)`；`open-transition` → 选中接缝并切到「转场」页签。
- `engine`（播放引擎）由 `PreviewPlayer` 创建并 `defineExpose`，LightEditor 用 `computed` 取出，Timeline 带 `v-if="engine"`，所以时间线比播放器晚一拍挂载。
- 六个面板用 `v-show` 而不是 `v-if`：素材面板要保持拖拽数据、已加载的列表和预览状态，音频面板要保持试听中的 `Audio`，`insertDropped` 也要求素材面板始终挂载。

## 启动顺序（`onMounted`）
1. `cleanExpiredDrafts()`：删除 `savedAt` 超过 24 小时或解析失败的草稿（`recreate-light-edit-draft-volcengine-*` 和旧版高光前缀 `highlight-light-edit-draft-volcengine-*` 都清）。
2. 有 `restore.editorState`：`loadState` 整体载入，提示「已恢复退回的时间线」。
3. 否则读本项目草稿，有就载入并提示「已恢复上次的编辑草稿」（带 `preselectNodeIds` 也一样先恢复草稿）。
4. 有 `preselectNodeIds`：等素材面板加载完再导入，**只替换视频轨**，草稿里的文字、BGM 等其他轨保留（见下）。
5. 注册 `window` 的 `keydown`。

`restore` 在 props 里存在但没有 `editorState`（旧任务）时会静默落到第 3 步，没有任何提示。

## 草稿
| 项 | 值 |
|---|---|
| key | `recreate-light-edit-draft-volcengine-project-<projectId>`，一个项目一份。前缀沿用原版，内容结构以 `EditorState` 为准 |
| 内容 | `EditorState`（`version: 1`）：整条时间线（含视频轨、人声轨）、输出分辨率、`importedVideos` / `importedVideoSeq`、`episodeFrom/To`、第一段视频的实测宽高。与导出请求里的 `editorState` 是同一结构，所以退回重做和草稿恢复走同一个 `loadState` |
| 写入时机 | `watch([store.content, store.outputResolution])` 防抖 800ms；`onBeforeUnmount` 立即写一次 |
| 视频轨为空 | 不写，且 `saveRecreateDraft` 会删掉旧草稿 key |
| 过期 | 24 小时（`DRAFT_EXPIRE_MS`）。过期只在挂载时清理，不会在编辑中途失效 |
| 清空 | 顶栏「清空」把时间线置空并 `removeRecreateDraft` |

关键约束：
- `watch` 是浅监听（`deep: false`），靠 store 里「每次修改都替换 `content.value` 整个对象」触发。以后在 store 里就地改数组或对象属性，草稿不会保存。
- 草稿存的是整个 `content`，包含人声 / BGM 的 `waveform` 数组（每 0.04 秒一个点）。BGM 和人声多、曲子长时可能超过 localStorage 的 5MB 配额，`saveRecreateDraft` 返回 `false`，但调用方不检查返回值，**用户不会收到提示**。
- 草稿 key 里没有用户 ID，同一浏览器换账号打开同一项目 ID 会读到上一个人的草稿（项目只属于创建人，实际只会发生在管理员代看或测试环境）。
- 导出成功不清草稿，「继续编辑」要用。

## 退回恢复（`restore`）
流程：确认入库弹窗「退回重做」→ 后端把任务置为已退回并返回提交时的完整请求 → 页面把它放进 `editorBoot.restore`、`editorBoot.key++` → **LightEditor 整个重新挂载**（不是 watch props），旧实例卸载时先把当前时间线写成草稿，新实例再按 `restore` 载入。

- 恢复只信 `editorState`，不像原版那样在本地草稿、`fontStyleJson`、`styleMetadataUrl`、`titles/bgmList/pictures` 之间逐级兜底。原因：新后端把完整时间线存进 `ExportTask.editorState`，不存在需要反推的旧数据。
- 恢复后撤销栈清空（`loadContent` 里 `clearHistory`），自动保存很快会用恢复出来的内容覆盖本项目草稿。退回前本地如果有更新的草稿，就被覆盖了。
- `returnedTaskId` 作为导出请求的 `returnedTaskId` 提交。**不会**像原版那样「第一次提交沿用旧 jobId 重做原任务」，每次都是新任务。

## 画布导入（`preselectNodeIds`）
页面点「导出到轻加工」时把选中的、已生成成功的视频节点 ID 放进 props，`MaterialPanel` 在列表加载完成后调用 `store.importProjectVideos`：
- 编辑器**第一次**挂载（带着 preselect）：先恢复本项目草稿；草稿为空时直接铺视频，否则和「已经打开」一样替换视频轨、保留其他轨。（早期版本这里跳过草稿恢复，会把原草稿覆盖掉，已修复。）
- 编辑器**已经打开**时再次导入：`watch(props.preselectNodeIds)` 触发，先刷新 AI 视频列表再导入；时间线非空则走 `replaceVideoTrack`，文字 / BGM / 图片 / 模糊按换组合规则保留，转场清空，可撤销。这是原版的行为。
- 选中的节点在列表里找不到可用成片时提示「选中的视频还没有可用的成片」。

## 快捷键
只在编辑器可见时生效：`rootEl.offsetParent === null`（页签被 `v-show` 隐藏）时直接返回，避免在画布页签按空格 / Delete 误操作。焦点在 `INPUT`、`TEXTAREA`、可编辑元素、空格键落在 `BUTTON` 上、或在 `.n-modal / .n-dialog / .n-select-menu / .n-color-picker-panel` 里时不响应。

| 按键 | 动作 |
|---|---|
| Space | 播放 / 暂停（素材预览中则控制预览） |
| Delete / Backspace | 删除选中 |
| Ctrl/⌘+Z；Ctrl/⌘+Shift+Z；Ctrl/⌘+Y | 撤销；重做；重做 |
| Ctrl/⌘+C / X / V | 复制 / 剪切 / 粘贴 |
| Ctrl/⌘+D | 立即生成副本（右键「复制」同款） |
| V | 在播放头处分割 |
| B | 进入 / 退出分割模式 |

没有实现的原版快捷键：Ctrl+A 全选视频、Esc（退出分割模式 / 取消选择）、← → 步进（`engine.stepFrame` 存在但没人调用）。

## 导出流程
顶栏「导出」打开弹窗，点「开始导出」执行 `runExport`：

1. `validateBeforeBake`：项目 ID、视频轨非空、每段 `end > start`、没有字幕识别中的片段。
2. `probeAll` 用 `<video preload=metadata>` 探每个视频地址的真实时长（单个 5 秒超时、按 URL 缓存），`validateSegmentRanges` 校验片段不超出视频时长。
3. 烘焙文字：每条非空文字（含字幕、花字）按**输出分辨率**（1080×1920 或 720×1280）烘焙成透明 PNG，3 路并发，上传 `POST /api/media/upload`，文件名 `text-<clipId>.png`。
4. `buildExportRequest` 组请求，`POST /api/recreate/export/create`。成功后弹窗显示任务号，`emit('exported')`，**停留在剪辑页**。

请求组装和校验规则见 [editor-export.md](editor-export.md)，文字烘焙见 [editor-text-render.md](editor-text-render.md)，接口封装见 [editor-api-client.md](editor-api-client.md)；后端接口的校验与错误文案见 [export-api.md](export-api.md)，任务状态机见 [export-tasks.md](export-tasks.md)。人声分离的后端见 [vocal-separation.md](vocal-separation.md)，字幕识别的后端见 [subtitle-recognition.md](subtitle-recognition.md)。

幂等：`requestIdFor(state)` 用「去掉 `savedAt` 的 editorState JSON」做签名。内容没变时，失败后点「重试导出」得到同一个 `clientRequestId`，后端返回同一个任务，不会重复建任务；改过任何内容则换新 ID。成功后 `pendingRequest` 清空，再导一次就是新任务。重试会**重新烘焙并重新上传**所有文字 PNG，上一次上传的文件留在媒体库里成为孤儿文件。

## 字幕识别与人声分离的编排
- 识别字幕：取选中的视频片段，没选则全部；调 `createSubtitleRecognizer`（轮询逻辑见 [editor-subtitle.md](editor-subtitle.md)）；结果交给 `applySubtitleCues` 写入文字轨，一次 `setTextClips` = 一步撤销。`store.recognizingSegIds` 非空时时间线在文字轨下面画「字幕识别中…」占位条，并且禁止导出。
- 人声分离：`separationCreate` 后每 3 秒查一次，最长 5 分钟；完成后若片段已被删除则丢弃结果；否则 `store.applySeparation`。同时只允许一个分离任务。轮询是 `while` 循环，**组件卸载后不会停**，卸载后结果会写进一个已销毁的 store，无害但会多发几次请求。

## 与原版的差异
| 点 | 原版 | 这里 |
|---|---|---|
| 撤销 | 只有撤销，很多操作不入栈 | 所有编辑都入栈，有重做 |
| 草稿恢复与画布导入 | 先恢复草稿，再导入（保留文字等） | 带 preselect 首次挂载时跳过草稿 |
| 退回重做 | 多级兜底恢复；第一次提交沿用旧 jobId | 只信 `editorState`；每次都是新任务 |
| 文字烘焙分辨率 | 原片分辨率 | 输出分辨率（`pictures` 的百分比坐标都相对输出画面计算） |
| 导出引擎字段 | `composeEngine: 'volcengine'` | `'ffmpeg'` |
| 埋点 | `highlight-track` 批量上报 | 没有 |
| 场景 | `highlight` 与 `recreate` 两个场景 | 只有二创，没有高光候选相关逻辑 |

## 排查
- 打开轻加工是空白、但确定做过编辑 → 草稿过期（24 小时）、视频轨被清空时草稿会被删、或者是从画布「导出到轻加工」进来的（首次挂载跳过草稿）。localStorage 里看 `recreate-light-edit-draft-volcengine-project-<id>`。
- 刷新后草稿丢了一部分 → 写入失败是静默的，先看 localStorage 容量；`waveform` 是体积大头。
- 退回重做后时间线是空的 → `restore.editorState` 缺失或 `version` 不是 1，会静默回落到草稿；检查确认入库返回的 `request.editorState`。
- 快捷键没反应 → 焦点在输入框 / 下拉 / 弹窗里；或者页签被隐藏（`offsetParent === null`）。在时间线上点一下让焦点离开输入框再试。
- 导出一直停在「检查片段」 → `probeVideo` 每个地址最多等 5 秒，多个不同地址是并发的；探不到时用 `maxDuration` 兜底，不会卡死。
- 导出弹窗报「视频片段时间超出视频时长」 → 看片段的 `endTime` 与探测时长，已投放素材时长未知时默认截 0~60 秒，实际更短就会触发，手动裁剪右端即可。
- 点「重试导出」没有创建新任务 → 内容没变，`clientRequestId` 相同，后端返回已有任务，这是设计。
- 控制台出现 `NotAllowedError` → 浏览器自动播放策略，引擎会静音重试一次，见 [editor-playback.md](editor-playback.md)。
