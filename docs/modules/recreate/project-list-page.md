---
title: 二创工作台 · 任务列表页签
type: page
summary: 任务列表：筛选摘要条、项目卡片网格（9:16 封面、剧ID、已消耗积分、设计师与更新时间）、新建 / 编辑 / 复制 / 删除、分页；同设计组成员的项目可见，非创建人只能复制
files:
  - app/components/recreate/task-list/TaskListTab.vue
  - app/components/recreate/task-list/ProjectCard.vue
  - app/components/recreate/task-list/ProjectInfoModal.vue
  - app/utils/format-time.ts
  - shared/recreate-list.ts
routes: [/recreate]
apis:
  - GET /api/recreate/projects/page
  - GET /api/recreate/designers
  - GET /api/recreate/dramas
  - GET /api/recreate/points
  - POST /api/recreate/projects
  - PUT /api/recreate/projects/:/info
  - POST /api/recreate/projects/:/copy
  - DELETE /api/recreate/projects/:
tables: [RecreateProject, GenerateTask, PointsLedger]
keywords: [任务列表, 项目卡片, 新建项目, 复制项目, 删除项目, 编辑项目信息, 筛选, 最近7天, 仅本人, 分页, 封面, 已消耗积分, 复制角标, derivative-work, task-list-tab, project-card, project-info-modal]
related: [recreate/overview.md, recreate/project-page-shell.md, recreate/projects-api.md, recreate/project-page.md]
owner: 集成
updated: 2026-12-23
---

# 二创工作台 · 任务列表页签

## 页面做什么
工作台的第一个页签（`/recreate`，页签壳见 [页签壳](project-page-shell.md)）。对齐原项目 `derivative-work/modules/task-list`：

- **筛选摘要条**：一行「当前筛选 最近7天 · 仅本人」，右侧是剩余积分和「筛选」按钮。点「筛选」展开面板：更新日期范围、项目名称（模糊）、项目ID（精确，只能填数字）、剧名（模糊）、剧目ID（模糊）、设计师（多选，选项来自 `GET /api/recreate/designers`）。「查询」生效并回到第 1 页，「重置」恢复默认。
- **默认筛选** = 最近 7 天（含今天）+ 设计师只选本人。摘要条会如实显示当前条件；全选的设计师显示为「全部设计师」，日期清空显示「全部时间」。
- **卡片网格**：`repeat(auto-fill, minmax(168px, 1fr))`，间距 16。第一页第一格是虚线的「新建项目」卡。
- **分页**：`NPagination`，每页 20 / 40 / 60，显示总数。删除后当前页空了会自动退回上一页。

## 项目卡片
| 区域 | 内容 |
|---|---|
| 封面（9:16） | 服务端从画布推导的 `coverUrl`；没有封面显示「暂无封面」。复制出来的项目左上角有「复制」角标；鼠标移上去底部浮出「来源项目 ID / 来源设计师」和「项目 ID」 |
| 第一行 | 项目名称（过长省略，悬浮看全名）+ 右侧「…」菜单 |
| 第二行 | `剧ID <code>`（没关联显示「未关联剧目」）+ `💎 <已消耗积分>` |
| 第三行 | 创建人昵称 + 最近更新时间（精确到分钟，本地时区） |

「…」菜单：**创建人**看到 编辑项目信息 / 复制项目 / 删除项目；**其他人**（同设计组成员、管理员看别人的项目）只有「复制项目」。点卡片进入该项目的「AI制作」页签；非创建人进入后是只读视图（见 [AI 制作页签](project-page.md)）。

## 弹窗与操作
- **新建 / 编辑项目信息**（`ProjectInfoModal`，宽 480）：项目名称、关联剧目（可搜索下拉，来自 `GET /api/recreate/dramas`，只有最近 100 部；编辑时当前关联的剧目不在其中会自动补上）。新建时名称**可以不填**，服务端按「短剧名 + MMdd-HHmm」自动命名；编辑时名称必填。新建成功后直接进入该项目的画布。
- **复制项目**：`POST /api/recreate/projects/:id/copy`。新项目归当前用户，名称是「原名 副本」，卡片带「复制」角标。复制后若筛选里没有自己，会把自己加进设计师筛选，并回到第 1 页，保证能马上看到新项目。
- **删除项目**：确认框后 `DELETE /api/recreate/projects/:id`，软删除（`status = 'deleted'`），生成记录、导出任务、积分流水都保留。

## 数据与接口
列表数据来自 `GET /api/recreate/projects/page`，行类型 `RecreateProjectRow` 在 `shared/recreate-list.ts`（前后端共用）。字段含义、可见范围、封面与积分的计算见 [项目与画布接口](projects-api.md)。

页签被切走再切回时会重新拉一次（积分消耗、封面、更新时间都可能变了），所以 `TaskListTab` 常驻挂载，只在 `active` 变 true 时刷新。

`app/utils/format-time.ts` 提供 `formatYmd` / `formatMinute`（本地时区），日期筛选传给接口的是 `yyyy-MM-dd`，服务端按北京时间切日。

## 与原版的差异
- 外观、筛选项、卡片三行信息、菜单权限（创建人三项、其他人只有复制）、分页按原版任务列表复刻；后台是 RuoYi 管理后台框架的部分（侧边栏、标签页导航）没有复刻，沿用本应用的顶栏。
- 封面由服务端从画布 JSON 推导（最新成功的生成结果，其次第一张图片参考素材），不另存预览图。
- 复制只复制画布内容，不复制生成任务、积分记录和助手会话；复制出来的素材组里只保留已成功的结果，生成中 / 失败的结果属于原项目的任务，不带过来。

## 排查
- 列表为空：先看摘要条。默认只显示最近 7 天更新过的、本人的项目；点「筛选」→「重置」或清空日期、去掉设计师。
- 看不到同事的项目：账号没有分组（`groupId` 为空）时只能看到自己的；同组才可见，管理员看全部。
- 卡片没有封面：项目里还没有成功的生成结果，也没有图片类参考素材。
- 积分显示 0：只统计通过生成任务产生的冻结 / 退回流水，没生成过就是 0。
- 点「复制」后列表没变化：看是否被日期范围挡住（新项目更新时间是现在，应在范围内）或被设计师筛选挡住。
