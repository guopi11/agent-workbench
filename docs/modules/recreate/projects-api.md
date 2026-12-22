---
title: 二创项目与画布接口
type: api
summary: 任务列表分页 / 设计师筛选项、项目新建 / 详情 / 改信息 / 复制 / 删除、画布变更补拉与画布操作、短剧下拉；同设计组可只读，写操作只认创建人
files:
  - server/api/recreate/projects/
  - server/api/recreate/designers.get.ts
  - server/api/recreate/dramas.get.ts
  - server/recreate/project-view.ts
apis:
  - GET /api/recreate/projects
  - GET /api/recreate/projects/page
  - POST /api/recreate/projects
  - GET /api/recreate/projects/:
  - PUT /api/recreate/projects/:/info
  - POST /api/recreate/projects/:/copy
  - DELETE /api/recreate/projects/:
  - GET /api/recreate/projects/:/changes
  - POST /api/recreate/projects/:/canvas/ops
  - GET /api/recreate/designers
  - GET /api/recreate/dramas
tables: [RecreateProject, CanvasChange, GenerateTask, PointsLedger, Drama]
keywords: [项目, 任务列表, 分页, 项目列表, 新建项目, 复制项目, 删除项目, 软删除, 只读, 同设计组, 画布操作, canvas/ops, changes, 补拉, 轮询, 短剧下拉, dramas, designers, 已消耗积分, 封面, RecreateProjectController, 越权, 404, 403, sourceProjectId]
related: [recreate/canvas-model.md, recreate/canvas-frontend.md, recreate/project-list-page.md, recreate/overview.md]
owner: 集成
updated: 2026-12-23
---

# 二创项目与画布接口

权限：这一组接口**只要求登录**（`requireUser(event)` 不带权限码）。**读**的范围是本人 + 同设计组成员（管理员全部）；**写**（改画布、改信息、删除、生成、创作助手）只有创建人。复制例外：能读就能复制，新项目归调用人。实现见 [画布数据结构与操作集](canvas-model.md)。路径里的 `:` 在源码里是 `[id]`，下文写作 `:id`。

读范围由 `visibleCreatorIds(user)`（`server/lightedit/http.ts`）决定：管理员不限；有分组的用户是同组成员 + 自己；没有分组只有自己。判断函数 `canReadProject(user, ownerId)` 在 `server/recreate/project-view.ts`。

## 接口一览
| 方法 | 路径 | 用途 | 页面调用方 |
|---|---|---|---|
| GET | `/api/recreate/projects/page` | 任务列表（分页 + 筛选，含同组项目） | 任务列表页签 |
| GET | `/api/recreate/designers` | 「设计师」筛选项 | 任务列表页签 |
| GET | `/api/recreate/projects` | 本人项目数组（**旧接口，保持原样**，脚本和测试在用） | 无页面使用 |
| POST | `/api/recreate/projects` | 新建项目（空画布，名称可不填） | 新建项目弹窗 |
| GET | `/api/recreate/projects/:id` | 项目详情 + 完整画布（同组可只读） | 项目工作区 `load()` |
| PUT | `/api/recreate/projects/:id/info` | 改名称 / 说明 / 关联剧目（仅创建人） | 编辑项目信息弹窗 |
| POST | `/api/recreate/projects/:id/copy` | 复制项目到当前用户名下 | 卡片「复制项目」 |
| DELETE | `/api/recreate/projects/:id` | 软删除（仅创建人） | 卡片「删除项目」 |
| GET | `/api/recreate/projects/:id/changes` | 按版本号补拉画布（同组可读） | 工作区每 2 秒轮询 |
| POST | `/api/recreate/projects/:id/canvas/ops` | 应用一个画布操作（仅创建人） | 画布所有编辑 |
| GET | `/api/recreate/dramas` | 短剧下拉（最多 100 条） | 新建 / 编辑项目弹窗 |

`RecreateProject.status`：`active` / `deleted`。所有列表、详情、变更补拉、生成、创作助手入口都只认 `active`；`deleted` 的项目对它们都是 404（助手是 403）。

## GET /api/recreate/projects/page
查询参数（都可选；空串当作没传）：

| 参数 | 说明 |
|---|---|
| `pageNum`、`pageSize` | 默认 1 / 20，`pageSize` ≤ 100 |
| `startDate`、`endDate` | `yyyy-MM-dd`，按**更新时间**筛，包含首尾两天；按北京时间（+08:00）切日。格式不对 400 |
| `projectName` | 名称模糊匹配（不区分大小写） |
| `projectId` | 项目 ID 精确 |
| `shortPlayName`、`shortPlayCode` | 关联短剧的名称 / 编码模糊匹配 |
| `designerIds` | 创建人 ID，逗号分隔；会和可见范围取交集，不能借它看到范围外的人 |

响应 `{ total, rows }`，按更新时间倒序（同时间按 ID 倒序）。`rows` 每行（类型 `RecreateProjectRow`，`shared/recreate-list.ts`）：

| 字段 | 说明 |
|---|---|
| `projectId`、`projectName` | |
| `shortPlayCode`、`shortPlayName` | 关联短剧，没有为 `null` |
| `coverUrl` | 封面：画布里**最新一个成功的结果**（视频取封面图），没有则第一张图片类参考素材（视频参考取其封面），都没有为 `null` |
| `pointsConsumed` | 该项目累计消耗的积分 = −SUM(`PointsLedger.change`) 在该项目所有 `GenerateTask` 上（冻结为负、退回为正、结算为 0）。没生成过为 0 |
| `createById`、`createByName`、`isOwner` | 创建人；`isOwner` 是调用人是不是创建人 |
| `isCopy`、`sourceProjectId`、`sourceDesignerName` | 由「复制」产生时 `isCopy = true`；来源设计师是来源项目创建人的昵称 |
| `contentUpdateTime` | `updatedAt`，画布操作和生成结果放置都会刷新它 |

积分是一条 `GROUP BY projectId` 的 SQL（`pointsConsumedByProject`），只按本页的项目 ID 查，不随总量增长。

## GET /api/recreate/designers
响应 `[{ id, name, isMe }]`，第一项永远是本人。普通用户是同组成员；管理员是所有建过项目的人。只给任务列表的设计师多选用。

## 旧：GET /api/recreate/projects
- 查询：`keyword`（按名称模糊匹配）。响应数组，**只含本人**、`status = active`，按 `updatedAt` 倒序，不分页。每项 `{ id, name, description, drama, canvasVersion, updatedAt, taskCount, copyCount }`。
- 保留是因为 `smoke-test`、`e2e-extra`、`real-eval` 等脚本依赖这个形状；页面已改用 `/projects/page`。

## POST /api/recreate/projects
| 字段 | 类型 | 必填 | 约束 |
|---|---|---|---|
| `name` | string | 否 | 去首尾空格后 ≤ 60 字；不填（或空）时自动命名为 `<短剧名或「二创项目」> MMdd-HHmm`（北京时间） |
| `dramaCode` | string | 否 | ≤ 20 字，必须是已有短剧编码 |
| `description` | string | 否 | ≤ 500 字 |

响应是新建的 `RecreateProject` 整行（含空画布、`canvasVersion = 1`）。错误：短剧编码不存在 400 `短剧 <code> 不存在`；字段不合法 400 `Validation Error`；未登录 401。

## GET /api/recreate/projects/:id
- 响应：项目整行 + `drama: { code, name, genre, synopsis }` + `createByName` + `isOwner` + `editable`（目前等于 `isOwner`）。`canvas` 是完整画布 JSON。
- 创建人、同组成员、管理员可读；其余人和已删除的项目 404 `项目不存在或无权查看`（不区分两种情况，避免探测别人的项目 ID）。`id` 不是正整数 400 `参数 id 不合法`。

## PUT /api/recreate/projects/:id/info
- 请求：`name`（1~60，可选）、`description`（≤ 500，可选）、`dramaCode`（≤ 20，可选；`null` 解除关联；不存在 400 `短剧 xxx 不存在`）。什么都不传也成功。`description` 传空串会清空说明。
- 响应 `{ ok: true }`。不存在、已删除或非创建人 404 `项目不存在或不是本人创建`。

## POST /api/recreate/projects/:id/copy
- 能读就能复制（创建人、同组成员、管理员）。新项目：归调用人、名称 `<原名> 副本`（截到 60 字）、同关联短剧和说明、`sourceProjectId = 原项目 ID`。
- **画布内容**复制：文案、素材组（含参考素材）、草稿、各计数器；素材组里只保留 `succeeded` 的结果并把 `taskId` 清空，生成中 / 排队 / 失败的结果不复制（它们属于原项目的生成任务）。不复制 `GenerateTask`、积分流水、助手会话、变更记录。
- 响应 `{ id, name }`。不可读或已删除 404。

## DELETE /api/recreate/projects/:id
软删除：`status` 置为 `deleted`。仅创建人；其他人和已删除的项目 404。生成任务、导出任务、积分流水都保留。响应 `{ ok: true }`。

## GET /api/recreate/projects/:id/changes
- 查询：`after`（当前客户端持有的版本号，默认 0）。可读范围同详情（同组成员也能补拉，只读视图靠它跟随创建人的改动）。
- 响应：
  - 没有更新：`{ version, changed: false }`；
  - 有更新：`{ version, changed: true, gone, canvas, changes: [{ toVersion, opType, source, payload, createdAt, nodeIds }] }`。
- **`canvas` 永远是最新的整块画布**，`changes` 只是附带的说明（页面用它来高亮助手改过的节点）。`changes` 最多取 200 条，按 `toVersion` 升序。
- `gone = true` 表示 `after` 之后的变更记录不连续。页面不看这个字段，因为不管有没有记录都整块替换。代码注释写“变更记录保留 30 天”，**但仓库里没有清理任务**，`CanvasChange` 目前只增不删。
- `payload` 里是完整的原始操作（含文案全文、提示词）；同组成员可以读到，这是只读查看的一部分。

## POST /api/recreate/projects/:id/canvas/ops
- 请求：`{ op, baseVersion? }`。`op` 是 14 种操作之一（字段见 [操作集](canvas-model.md)），`baseVersion` 可选。
- 响应：`{ fromVersion, toVersion, nodeIds, canvas }`，`canvas` 是操作后的整块画布。
- 没有限流（对比：生成 30 次 / 分钟、助手发消息 20 次 / 分钟）。
- 错误见 [操作集的错误表](canvas-model.md)。要点：不是创建人（包括同组成员）是 **403** `只能操作本人创建的项目`。
- 副作用：写 `RecreateProject.canvas / canvasVersion`、一行 `CanvasChange`。

```ts
await $fetch(`/api/recreate/projects/${id}/canvas/ops`, { method: 'POST', body: { op: { type: 'copy.create', content: '新文案', purpose: '测试' } } })
```

## GET /api/recreate/dramas
- 响应：`[{ code, name, genre, language }]`，按上线日期倒序，最多 100 条，**没有搜索参数**（页面的下拉靠前端 `filterable` 过滤这 100 条）。短剧超过 100 部时下拉里看不到更早的；编辑项目弹窗会把当前关联的短剧补进选项。

## 数据库变更
`RecreateProject.sourceProjectId`（可空 INT，复制来源）由迁移 `20261223000000_recreate_project_copy` 新增，只加列，不动已有数据。

## 排查
- 任务列表是空的 → 默认筛选是「最近 7 天 + 仅本人」（页面侧）；接口本身没有默认筛选，直接 `GET /projects/page` 看有没有数据。没有分组的账号只能看到自己的。
- 打开项目 404 → 项目不是本人或同组的，或已被删除。
- 同组同事改画布返回 403 → 预期；只读视图不会发写请求。
- 删除后还能看到 → 看 `status`；`deleted` 的项目不会出现在任何列表里，但数据库里还在。
- `pointsConsumed` 与积分流水对不上 → 它只统计有 `taskId` 的流水（生成冻结 / 退回），发放（`grant`）等不算。
- 画布操作返回 `Validation Error` → 看响应体的 `message`（zod 的问题列表）。
- 新建项目选不到想要的短剧 → 只列最新的 100 部。
