---
title: 二创画布 · 前端渲染与版本同步
type: component
summary: Vue Flow 画布的节点组件 CanvasNode 与 useRecreateProject：加载、编辑操作、每 2 秒按版本号轮询整块替换、助手改动高亮
files:
  - app/components/recreate/CanvasNode.vue
  - app/composables/useRecreateProject.ts
apis:
  - GET /api/recreate/projects/:
  - GET /api/recreate/projects/:/changes
  - POST /api/recreate/projects/:/canvas/ops
tables: [RecreateProject, CanvasChange]
keywords: [Vue Flow, 画布, CanvasNode, useRecreateProject, 轮询, 版本号, sync, 高亮, highlight, 节点, 连线, handle, 拖拽, recreate-canvas, useVueFlow, ProductionCopyNode, ReferenceMaterialNode, GeneratedResultNode, use-project-canvas, canvas-merge]
related: [recreate/canvas-model.md, recreate/project-page.md, recreate/project-page-shell.md, recreate/projects-api.md, recreate/assistant-frontend.md]
owner: 集成
updated: 2026-12-23
---

# 二创画布 · 前端渲染与版本同步

## 作用
「AI 制作」页签里的画布。`useRecreateProject(projectId)` 管数据（加载、编辑、同步），`CanvasNode.vue` 画单个节点；Vue Flow 本身的挂载、节点 / 连线的生成和拖拽 / 连线事件写在 `AiProductionTab`（[AI 制作页签](project-page.md) 是它的主讲文档，这里只讲数据与节点那部分）。`useRecreateProject` 由外层 `ProjectWorkspace`（[页签壳](project-page-shell.md)）调用一次，再作为 prop 传给画布页签。

## 组件清单
| 文件 | 职责 | 入口 |
|---|---|---|
| `useRecreateProject.ts` | 画布状态：`project`（含 `isOwner / editable / createByName`）、`canvas`、`version`、`highlight`、`pending`（在途操作数）、`savedAt`；方法 `load / sync / op / startSync(isActive?)` | `useRecreateProject(projectId)`，每个项目工作区调用一次 |
| `CanvasNode.vue` | 一个节点的外观：文案 / 素材组 / 草稿 / 结果四种深色卡片；按类型显示操作按钮 | props `data: { nodeType, node, highlight, readonly, linkedCount }`；emits `mention(data)`、`action(name, arg?)` |

`CanvasNode` 的 `action` 名称：`save-copy`（文案失焦保存，带新文本）、`delete`、`add-assets`、`add-material`（文案端口「+」）、`new-draft`（带 `image` / `video`）、`generate`、`retry`（失败结果）、`preview`（双击成功结果）。节点本身不发请求，所有动作交给 `AiProductionTab` 的 `onAction` 转成画布操作（[操作集](canvas-model.md)）。`readonly` 为真时（别人的项目）隐藏所有按钮、`@` 和输出端口，文案框只读。

## 状态与数据流
```
GET projects/:id ──load──► canvas, version
   ▲                          │
   │ sync（每 2 秒）           ├─ 项目页 computed ─► Vue Flow nodes / edges ─► CanvasNode
   │ GET …/changes?after=version
   │                          └─ 用户动作 ─► op() ─► POST …/canvas/ops ─► 响应里的 canvas 直接替换
助手 canvas.applied 事件 / 运行结束 ─► sync()（立即补拉一次，不等 2 秒）
```

- **同步 = 轮询 + 整块替换**：`startSync()` 起 2 秒定时器调 `sync()`；服务端 `version <= after` 返回 `{ changed: false }`，否则返回整块最新 `canvas`，前端 `canvas.value = r.canvas`。没有补丁合并，也没有本地未提交状态需要保护（每个编辑都是立即发给服务端的增量操作）。
- `op()` 成功后用响应里的 `canvas` 和 `toVersion` 直接更新，**不等下一次轮询**，所以自己的操作立刻可见，下一次轮询发现 `version` 没变就什么都不做。
- **`op()` 不传 `baseVersion`**。服务端支持乐观校验，但页面没用（原因见 [操作集](canvas-model.md) 的“冲突是怎么处理的”）。
- **高亮**：`sync()` 里把本次变更中 `source === 'agent'` 的 nodeIds 放进 `highlight`，3 秒后清空；`CanvasNode` 给对应节点加蓝色外圈（`.hl`）。用户自己的操作、生成 worker 的更新（`system`）不高亮。
- `startSync(isActive)` 的轮询在 `isActive()` 为 false 时跳过本轮（工作区传入「当前在 AI制作 / 轻加工 页签」）；`op()` 期间 `pending` 加一，项目条据此显示「保存中…」，成功后写 `savedAt`。
- 页面卸载时 `onBeforeUnmount` 清定时器。高亮的 3 秒 `setTimeout` 没有清理，卸载后仍会触发一次空赋值，无害。
- 同步失败（断网、500）被 `.catch(() => {})` 吞掉，下一轮继续试；页面上没有“同步中断”的提示。

## 关键实现与约定
- **节点 / 连线由画布 JSON 推导**（`AiProductionTab` 的 `nodes` / `edges` 两个 `computed`），Vue Flow 只当渲染器，不持有数据源。所有节点用同一个自定义类型 `canvas`（插槽 `#node-canvas`），`data.nodeType` 决定画法。
- 连线语义（`edges`）：文案 → 素材组（实线）；素材组 → 草稿（虚线）；素材组 → 结果（实线，生成中带动画）。**连线不是独立数据**，是 `materialNextNodes` / `drafts` / `nextGenerate*` 的包含关系。所以“拖线连接”实际执行 `material.link` / `draft.link`，“断开”没有页面入口（只有助手的 `unlink_node`，要用户确认）。
- 连接约束（`onConnect`）：只允许 文案 → 素材组 与 素材组 → 草稿，其它组合弹 `只能从文案连到素材组，或从素材组连到草稿`。`CanvasNode` 的把手：除文案外都有左侧输入口（18px 圆），文案和素材组（可编辑时）有右侧蓝色输出口（26px，带「+」：文案的「+」新建素材组，素材组的「+」弹菜单新建图片 / 视频草稿）；草稿和结果只有输入口。
- 选中状态不放在组件里，`AiProductionTab` 通过 `useVueFlow('recreate-canvas')` 读 Vue Flow 的 store（`<VueFlow id="recreate-canvas">` 必须同 id 才是同一个 store；Vue Flow 1.48 没有 selection-change 事件）。助手面板的“当前选中节点”、「导出到轻加工」的可用性都靠它。
- 拖动结束才保存位置（`node-drag-stop` → `node.move`，坐标取整），拖动过程中不写库，所以拖动期间别的客户端看不到中间位置。
- 草稿显示“· 助手编写”取自 `promptSource === 'agent'`；结果节点：有 `url` 显示成品（视频用 `cover`），否则显示 `placeholder`（模糊）；排队 / 生成中盖一层带流光动画和转圈的遮罩（`.status.queued / .generating`），失败盖红色遮罩，`failReason` 红字，并出现「重试」「删除」。
- 文案节点是节点内的文本框：输入时不会被轮询回来的旧内容覆盖（`focused` 期间不同步），**失焦时**内容有变化才发 `copy.update`；右下角 `N/500` 计数，下方「已关联 N 个参考素材组」取 `copy.materialNextNodes.length`。
- 每次版本号变化，画布页签还会刷新“积分”和“个人资产”两个请求（`watch(version)`）。**包括拖动节点这种和积分无关的操作**，每次多 2 个小请求。

## 样式与交互细节
- 节点是深色卡片（底 `#102630`、边框 `#4b6574`、圆角 12，草稿是虚线框）；宽度：文案 320、素材组 320、草稿 280、结果 190；参考素材和结果缩略图按 9:16；选中的节点蓝色外圈（`AiProductionTab` 里的全局样式 `.vue-flow__node.selected > .node`）。
- 画布缩放 0.2 ~ 2，初始适应画布（见 [AI 制作页签](project-page.md)）；外面套了 `ClientOnly`。
- 节点上的 `@` 按钮把该节点加到助手输入框的引用列表，不影响画布。
- 节点层级：结果卡 `zIndex = 1`，文案 / 素材组 / 草稿 `zIndex = 2`（`AiProductionTab` 的 `nodes`）。服务端放置生成结果时不避让已有节点（`result.place` 按素材组位置右移 380 起排），结果卡可能压在草稿上；有操作按钮的节点始终在结果卡之上，按钮不会被盖住。选中的节点会被 Vue Flow 再抬高。
- 结果节点里的预览框类名是 `res-box`（不要叫 `result`：`.node.result` 已是节点类型的类名，同名会让整个节点被套上预览框的 9:16 比例）。

## 与原版的差异
- 原版有 `ProductionCopyNode` / `ReferenceMaterialNode` / `GeneratedResultNode` / `CanvasStackNode` 多种节点组件，另有堆叠、选择工具栏、快捷键、历史版本面板、素材库选择器、预览弹窗（按抽取代码的文件清单判断）；这里合并成一个 `CanvasNode`，没有这些。
- 原版 `use-project-canvas`（约 52KB）+ `canvas-merge`（约 50KB）负责本地编辑队列、补丁合并和冲突；这里没有本地队列，每个操作直接请求，返回整块画布。
- 原版用全局 SSE 推送画布变更；这里 2 秒轮询，延迟上限约 2 秒（助手的 `canvas.applied` 事件会触发即时补拉）。

## 排查
- 画布不更新 → 先看浏览器网络里 `…/changes?after=N` 是否每 2 秒一次、返回 `changed`。没有请求：当前页签不是 AI制作 / 轻加工（轮询暂停），或 `startSync` 没被调用（`load()` 抛错时工作区显示错误页，不会启动同步）；有请求但一直 `changed: false`：服务端版本没涨，去查 `CanvasChange`。
- 生成结果卡状态不变 → 画布没问题，查 [生成 worker](generate-worker.md)。
- 刚拖完的节点“弹回去” → `node.move` 请求失败（弹出 `errorText`），或之后一次轮询带回了旧坐标；到 `CanvasChange` 看是否有 `opType = node.move`。
- 助手改了画布但没有高亮 → 高亮只在 `sync()` 看到 `source = 'agent'` 的变更时出现；若轮询之前已经被 `canvas.applied` 触发的 `sync` 取走，3 秒内仍会亮，超过 3 秒才收到则没有。
- 连线连不上 → 看是不是上面的两种合法组合；连不上也不会有报错以外的现象。
- 按 Backspace 没有反应是预期的：Vue Flow 的删除键被关掉了（`delete-key-code = null`）。删除节点用节点上的「删除」、多选条的「删除」或 `Delete` 键（都会先弹确认框，最终发 `node.delete`）。
