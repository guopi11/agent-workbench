---
title: 二创工作台 · 页签壳与项目工作区
type: page
summary: /recreate 的四页签壳（任务列表 / AI制作 / 轻加工 / 确认入库）、?projectId= 与 ?tab= 的地址约定、/recreate/:id 兼容跳转，以及按项目加载画布并承载 AI制作 / 轻加工的 ProjectWorkspace
files:
  - app/pages/recreate/index.vue
  - app/pages/recreate/[id].vue
  - app/components/recreate/ProjectWorkspace.vue
routes: [/recreate, /recreate/:]
apis:
  - GET /api/recreate/projects/:
  - GET /api/recreate/projects/:/changes
tables: [RecreateProject]
keywords: [页签壳, 工作台, 任务列表, AI制作, 轻加工, 确认入库, projectId, tab, 导出到轻加工, 退回重做, v-show, 懒挂载, ProjectWorkspace, 只读, derivative-work, index.vue, 兼容跳转, 项目切换]
related: [recreate/project-list-page.md, recreate/project-page.md, recreate/canvas-frontend.md, recreate/projects-api.md, lightedit/editor-overview.md, lightedit/ui-confirm-storage.md]
owner: 集成
updated: 2026-12-23
---

# 二创工作台 · 页签壳与项目工作区

## 一句话
`/recreate` 是一个页面四个页签，对齐原项目 `derivative-work/index.vue`：

| 页签 | 内容 | 可用条件 |
|---|---|---|
| 任务列表 | [任务列表](project-list-page.md) | 始终 |
| AI制作 | 画布 + 创作助手，见 [AI 制作页签](project-page.md) | 地址里有 `projectId` |
| 轻加工 | `LightEditor`，见 [剪辑器总览](../lightedit/editor-overview.md) | 有 `putin:recreate:lightedit`，有 `projectId`，且是自己的项目 |
| 确认入库 | `ConfirmStorage`（不带项目 ID，显示本人和同设计组的全部导出任务），见 [确认入库](../lightedit/ui-confirm-storage.md) | 有 `putin:recreate:lightedit` |

页签头在 `.tabbar` 里（`NTabs` line 样式），不可用的页签置灰。右侧显示「当前项目：xxx」。没有选项目时点 AI制作 / 轻加工不会进去；直接用地址进来会看到「请从任务列表选择或新建项目」。

## 地址约定
| 地址 | 效果 |
|---|---|
| `/recreate` | 任务列表 |
| `/recreate?projectId=3` | 项目 3 的 AI制作（默认） |
| `/recreate?projectId=3&tab=edit` | 项目 3 的轻加工（`canvas / edit / list / confirm` 四个值，缺权限或缺项目时回退） |
| `/recreate/3`、`/recreate/3?tab=edit` | **兼容旧地址**：`[id].vue` 只做一件事，跳转到 `/recreate?projectId=3[&tab=…]`（`replace`，不留历史） |

页签状态是源头，地址栏是它的镜像：切页签、选项目时用 `router.replace` 写回 query；浏览器前进 / 后退改了 `projectId` 时由 `watch(projectId)` 让页签跟上。

## 项目范围（scope）与切换
壳里有一个 `scopeId`（当前项目）。从任务列表点卡片 → `selectProject(id)`：

1. 如果换了项目，`resetScope`：重置 `editorBoot`（轻加工的启动参数）、`projectEditable`、`projectName`；
2. 切到 AI制作并写地址。

`ProjectWorkspace` 带 `:key="projectId"`，**换项目就整个重建**：画布、助手会话、轻加工的时间线都不会串到下一个项目。回到任务列表时工作区保持挂载（`v-show`），再点同一个项目时状态还在。

## 页签挂载策略
- 任务列表常驻；工作区在**第一次进入 AI制作 / 轻加工时才挂载**（`visited.workspace`）；确认入库第一次点开才挂载（`visited.confirm`），之后都用 `v-show` 保留状态。
- 确认入库第二次及之后打开时在 `nextTick` 后调 `confirmRef.reload()`；轻加工导出成功（`@exported`）时若确认入库已打开也会刷新。
- 轻加工在工作区里同样是首次进入才挂载（`editVisited`），之后保留时间线。

## ProjectWorkspace：一个项目的工作区
- 挂载时 `useRecreateProject(projectId).load()`，成功后 `startSync`：每 2 秒按版本号补拉画布，**只在 AI制作 / 轻加工 页签可见时拉**（回到 AI制作 时立刻补拉一次）。
- 加载中显示转圈；失败（404 等）显示错误文案和「返回任务列表」。
- `loaded` 事件把 `editable` 和项目名交给壳：只读项目（同设计组成员看别人的）会把「轻加工」页签置灰；工作区里即使强行进入也只显示「这是同组同事的项目，只能查看画布，不能进入轻加工」。
- 承载：`AiProductionTab`（v-show 画布页签）+ `LightEditor`（`:key="editorBoot.key"`）。

## 页签之间传什么
| 方向 | 怎么传 |
|---|---|
| AI制作 → 轻加工（选择条的「导出到轻加工」） | 画布把选中的、已成功的**视频结果**节点 ID 交给壳，壳设 `editorBoot.preselect` 并切到轻加工。编辑器已挂载时**不重新挂载**，由素材面板监听 `preselectNodeIds` 的变化后导入 |
| 确认入库 → 轻加工（「退回重做」） | `ConfirmStorage` 的 `returned` 带回完整请求：壳切到任务关联的项目（项目不同则 `resetScope`），设 `editorBoot.restore / returnedTaskId`，`key++` 让 `LightEditor` **重新挂载**并恢复完整时间线，再切到轻加工。任务没有关联项目时提示「这个任务没有关联的二创项目，无法回到轻加工」 |

旧版用 `sessionStorage['lightedit-return-<projectId>']` 在列表页和项目页之间传退回请求，现在两个页签在同一个页面里，这条暂存已经取消。

## 调用的接口
壳本身只经 `ProjectWorkspace` 用到 `GET /api/recreate/projects/:id` 与 `…/changes`（同组只读也可读，见 [项目接口](projects-api.md)）；任务列表与确认入库各自调自己的接口。

## 与原版的差异
- 原版 `derivative-work/index.vue` 的 AI制作 / 轻加工 / 确认入库用 `show:lazy`，并且「轻加工」在没有视频导入、退回任务或本地草稿时禁用；这里只要有项目且是自己的项目就可进（素材面板里可以直接选正片）。
- 原版是 RuoYi 后台里的一个路由页；这里是本应用顶栏下的一个页面。

## 排查
- 打开 `/recreate/abc`、`?projectId=abc`：当作没有项目，停在任务列表。
- 点了卡片却回到任务列表：项目加载失败（404）后工作区显示错误文案，点「返回任务列表」；看网络面板里 `GET /api/recreate/projects/:id`。
- 「轻加工」页签是灰的：没有轻加工权限、没选项目，或这是同事的项目（只读）。
- 退回重做后打开的是空时间线：`restore` 为空，见 [确认入库界面](../lightedit/ui-confirm-storage.md)。
- 浏览器验证：`node verify/clear-rate.mjs 1` 后跑 `node verify/lightedit-ui-test.mjs`（页签、导出到轻加工、退回重做，52 项）、`node verify/ui-test.mjs`（假模型）和 `node verify/workbench-ui-test.mjs`（任务列表、只读视图、新建 / 编辑 / 复制 / 删除、地址跳转、权限）。
