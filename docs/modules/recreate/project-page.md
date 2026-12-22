---
title: 二创工作台 · AI 制作页签（画布界面）
type: component
summary: 深色画布 + 五个浮动工具条（项目条、积分条、左侧工具栏、多选条、模式条）+ 右侧可收起的创作助手停靠栏；选择 / 平移模式、缩放、Delete 删除、导出到轻加工、AI 写前贴入口，同组同事打开别人的项目时是只读视图
files:
  - app/components/recreate/ai-production/AiProductionTab.vue
  - app/components/recreate/ai-production/CanvasIcon.vue
  - app/components/recreate/ai-production/CanvasProjectBar.vue
  - app/components/recreate/ai-production/CanvasPointsBar.vue
  - app/components/recreate/ai-production/CanvasSideToolbar.vue
  - app/components/recreate/ai-production/CanvasSelectionBar.vue
  - app/components/recreate/ai-production/CanvasModeBar.vue
apis:
  - POST /api/recreate/projects/:/canvas/ops
  - GET /api/recreate/assets
  - GET /api/recreate/points
tables: [RecreateProject]
keywords: [AI制作, 画布界面, 浮动工具条, 项目条, 积分条, 侧边工具栏, 多选条, 模式条, 选择模式, 平移模式, 缩放, 创作助手停靠栏, 只读, 导出到轻加工, 下载, Delete, 深色主题, darkTheme, ai-production-tab, canvas-side-toolbar, canvas-selection-bar, canvas-mode-bar, canvas-points-bar, canvas-project-bar]
related: [recreate/project-page-shell.md, recreate/canvas-frontend.md, recreate/generate-modal.md, recreate/assistant.md, aivideo/canvas-preroll-drawer.md]
owner: 集成
updated: 2026-12-23
---

# 二创工作台 · AI 制作页签

对齐原项目 `derivative-work/modules/ai-production` 的外观：整页深色（画布底色 `#0d0d0d`），所有控件是浮在画布上的深色半透明面板（`#102630e8`、边框 `#3d5967`），主色 `#2f7cf6`。`AiProductionTab` 用 `NConfigProvider` + `darkTheme` 包住自己，所以里面的 Naive UI 控件（下拉、弹层、助手输入框）自动是深色。确认框（`useDialog`）和提示（`useMessage`）由外层 provider 渲染，仍是浅色。

页签壳怎么挂载它见 [页签壳](project-page-shell.md)；节点外观和版本同步见 [画布前端](canvas-frontend.md)。

## 布局
```
┌ 画布 stage ────────────────────────────────────────────┐┌ 助手停靠栏 400px ┐
│ [项目条]            [多选条（选中时）]        [积分条]  ││ 创作助手 ▾  ✎  ⇥ │
│ [左侧工具栏]            VueFlow 画布                     ││ 消息列表          │
│ [模式条]                              [创作助手 按钮]    ││ 输入区            │
└──────────────────────────────────────────────────────────┘└──────────────────┘
```
- 画布铺满 stage，工具条都是 `position: absolute` 浮层（共用的颜色变量在 `.ap` 根上：`--ap-panel-bg / --ap-panel-border / --ap-primary / --ap-text*`）。
- 打开时用 `fitView`（留 15% 边距，避开左侧工具栏），最大缩放 1。页签在后台初始化时画布没有尺寸，等首次切回来再适应一次。

## 五个浮动条
| 组件 | 位置 | 内容 |
|---|---|---|
| `CanvasProjectBar` | 左上 | 返回箭头（回任务列表）、项目名、`剧ID · 剧名`、保存状态（保存中… / 已保存 HH:mm / 已同步）；只读项目显示「只读 · 创建人」。右侧插槽放「AI 写前贴」按钮（`data-testid="ai-preroll"`，要 `putin:aivideo:use` 且可编辑） |
| `CanvasPointsBar` | 右上 | `💎 剩余积分 N`（`data-testid="points-bar"`），画布版本变化时刷新 |
| `CanvasSideToolbar` | 左侧垂直居中 | 默认 66px：前贴文案 / 图片生成 / 视频生成 / 从资产库添加（蓝色主按钮）；鼠标移上去展开到 172px，显示完整名称和说明。前三项直接新建节点（文案、图片草稿、视频草稿），最后一项打开资产选择器新建素材组。只读时不显示 |
| `CanvasSelectionBar` | 顶部居中 | 选中节点后出现：已选 N 个节点 + 下载（选中的已成功结果）+ 导出到轻加工（N）（`data-testid="export-to-edit"`，只对已成功的**视频**结果可用，要轻加工权限）+ 删除 + ✕ |
| `CanvasModeBar` | 左下 | 选择 / 平移切换、快捷键说明、缩放比例菜单（放大 / 缩小 / 适应画布 / 重置 100%）、当前模式的操作提示 |

没有选中节点时不渲染多选条，所以「导出到轻加工」按钮也不存在。

## 画布交互
- **选择模式（默认）**：左键在空白处拖动是框选（`selection-key-code = true`），右键或滚轮键拖动平移，滚轮缩放。**平移模式**：左键拖空白处移动画布。
- 多选：按住 Shift / Ctrl / Meta 点击。选中状态读 `useVueFlow('recreate-canvas')`（`<VueFlow>` 必须用同一个 `id`）。
- `Delete` 键：对选中的节点弹删除确认（焦点在输入框、弹窗、抽屉里不触发；页签不可见时不触发）。Vue Flow 自带的删除键被关掉（`delete-key-code = null`），避免只删了前端 store 而没删库。
- 新建节点（侧栏或端口「+」）后，如果新节点不在当前视野里，画布会平移过去。
- 画布没有任何节点时，正中显示「画布还是空的」和下一步提示（`data-testid="canvas-empty"`，不挡鼠标）；只读项目显示「这个项目还没有内容」。
- 端口：文案和素材组右侧各有一个蓝色「+」输出口。文案的「+」新建一个挂在它下面的素材组；素材组的「+」弹出菜单，选图片草稿 / 视频草稿。也可以从输出口拖线到目标节点（规则不变：文案→素材组、素材组→草稿）。关闭了 Vue Flow 的「点击连线」（`connect-on-click = false`），否则点「+」会进入点选连线状态。
- 失败的结果节点有「重试」：用原提示词重新打开生成面板，重新提交会重新扣积分（失败时已退回）。双击成功的结果节点弹出预览（图片 / 视频播放）。

## 资产选择器
侧栏「从资产库添加」：勾选个人资产后「创建素材组」（可不选，建空素材组）。素材组节点上的「+ / 加素材」：勾选后添加到该素材组。资产来自 `GET /api/recreate/assets`，默认只取最近 60 个，没有分页和搜索；一个素材组最多 9 个参考素材。

「从本地上传」没有实现：当前后端没有「上传到个人资产」的接口。

## 创作助手停靠栏
- 宽 400px，`v-show` 收起（保留会话状态）；头部标题「创作助手」可点，展开历史会话下拉；图标按钮：新对话、收起。
- 收起后右下角出现「创作助手」按钮（`#18324a`，圆角 18px），点击展开。展开状态记在 `localStorage['recreate-dock-open']`。
- 没有 `putin:recreate:assistant` 权限、或项目是只读的，不渲染停靠栏。助手的消息、确认卡逻辑见 [创作助手](assistant.md)。

## 只读视图
同设计组成员、管理员从任务列表点开别人的项目：`project.editable = false`。画布节点不可拖、不可连线，节点上的编辑按钮和 `@` 隐藏，没有左侧工具栏和助手；多选条只剩下载。所有写操作后端本来就只认创建人（画布操作返回 403），这里只是不给入口。

## 与原版的差异
- 原版画布是自绘的（UnoCSS + Naive UI），这里仍用 Vue Flow，外观按原版的色板、尺寸和浮条布局复刻。
- 没有移植：节点堆叠（stack）、历史版本面板、冲突合并、连线断开入口、素材库 / 本地上传选择弹窗。
- 原版的生成输入框是画布上的浮层；这里是弹窗，见 [生成弹窗](generate-modal.md)。

## 排查
- 画布一片空：先看浏览器控制台有没有 Vue Flow 报错；再看 `GET /api/recreate/projects/:id` 是否 404（项目不是本人 / 同组的，或已删除）。
- 左侧工具栏、助手不见了：项目是只读的（项目条上有「只读」标签），或账号缺助手权限。
- 点节点没反应、拖不动：平移模式下左键是平移画布，节点本身仍可拖；只读项目节点不可拖。
- 按 Delete 没反应：焦点在输入框 / 弹窗里，或没有选中节点。
- 浏览器验证：`node verify/ui-test.mjs`（画布、生成、助手全流程，假模型）；`node verify/workbench-ui-test.mjs`（侧栏新建、端口「+」、资产选择器、多选条、模式条、Delete 键、助手收起记忆、只读视图）；`node verify/recreate-probe.mjs` 截图探针（输出在 `verify/screens-ui/`）。
