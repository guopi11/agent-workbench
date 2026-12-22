---
title: 画布数据、画布操作与项目接口
type: module
summary: 画布 JSON 结构与限额、applyCanvasOp（行锁 + 版本号 + 变更记录）、前端按版本号补拉、画布节点组件，以及项目 / 资产 / 人物 / 剧目共 9 个接口
files:
  - shared/canvas.ts
  - server/recreate/canvas-ops.ts
  - server/api/recreate/projects/
  - server/api/recreate/dramas.get.ts
  - server/api/recreate/assets.get.ts
  - server/api/recreate/persons.get.ts
  - app/composables/useRecreateProject.ts
  - app/components/recreate/CanvasNode.vue
apis:
  - GET /api/recreate/projects
  - POST /api/recreate/projects
  - GET /api/recreate/projects/:
  - PUT /api/recreate/projects/:/info
  - GET /api/recreate/projects/:/changes
  - POST /api/recreate/projects/:/canvas/ops
  - GET /api/recreate/dramas
  - GET /api/recreate/assets
  - GET /api/recreate/persons
tables: [RecreateProject, CanvasChange, PersonalAsset, PersonAsset]
keywords: [画布, canvas, 画布操作, canvas-ops, applyCanvasOp, 版本号, canvasVersion, 乐观锁, version_conflict, CanvasChange, 变更补拉, 前贴文案, 素材组, 草稿, 结果节点, 个人资产, 人物资产, 限额, CANVAS_LIMITS, AiProduction]
related: [recreate/overview.md, recreate/project-page.md, recreate/assistant.md, recreate/generation.md]
owner: 集成
updated: 2026-12-22
---

# 画布数据、画布操作与项目接口

## 数据结构（`shared/canvas.ts`，前后端共用）
对应原版 `AiProduction` schemaVersion 3，按功能简化。整个画布是 `RecreateProject.canvas` 一列 JSON：
```
Canvas { schemaVersion: 3, production: {
  copySeq / materialSeq / imageDraftSeq / videoDraftSeq   // 编号计数器，节点 label 由服务端分配：文案N / 素材组N / 图片草稿N / 视频草稿N
  copies[]            // 前贴文案；每个下挂 materialNextNodes[]（素材组）
  unboundMaterials[]  // 未连到文案的素材组
  unboundNodes[]      // 未连到素材组的草稿
}}
MaterialNode { referenceResources[], drafts[], nextGenerateImages[], nextGenerateVideos[], ... }
ResultNode  { kind: 'image' | 'video', status: queued|generating|succeeded|failed, taskId, url?, cover?, placeholder?, assetId?, failReason? }
```
辅助函数 `allMaterials / allDrafts / allResults / findNode` 在前后端都用来遍历。结果节点的类型字段叫 **`kind`**，不是 `type`（参考资源才用 `type`）。

限额 `CANVAS_LIMITS`：文案 5 个、未连线素材组 5 个、未连线草稿 5 个、文案 ≤ 500 字、提示词 ≤ 18000 字、单次批量 ≤ 50、每个素材组参考素材 ≤ 9、一次查询节点 ≤ 20。超限 409 `limit_exceeded`。

## 画布操作（`server/recreate/canvas-ops.ts`）
**用户编辑、创作助手、生成结果放置都走同一个入口 `applyCanvasOp`**，所以版本号和变更记录是统一的。
- 操作集（`canvasOpSchema`，zod 判别联合）：`copy.create / update / delete`、`material.create / link / unlink / addResources / removeResource`、`draft.create / setPrompt / link / unlink`、`node.move`、`node.delete`。系统内部另有 `result.place`（生成提交后放置「生成中」卡）、`result.update`（结果状态更新），不对外开放。
- 一个事务：`SELECT … FOR UPDATE` 锁项目行 → 校验归属（非本人 403）→ 可选 `baseVersion` 乐观校验（不一致 409「画布已被修改，请刷新后重试」）→ 应用 → `canvasVersion + 1` → 写 `CanvasChange`（`fromVersion / toVersion / opType / source / payload`）。
- `source`：`user` / `agent` / `system`。前端用它决定哪些变更要高亮（助手改的节点高亮 3 秒）。
- 破坏性操作集合 `DESTRUCTIVE_OPS`（删除、断开）：助手执行前必须出确认卡，由助手的图保证，不在这里拦。
- 新节点按列摆放（文案 0 列、素材组 1 列、草稿 2 列，纵向下排），`position` 可由调用方指定。
- 错误统一成 `{ statusCode, statusMessage, data: { errorCode } }`，`errorCode` 有 `invalid_op / node_not_found / limit_exceeded / version_conflict / forbidden / project_not_found`。

## 前端同步（`useRecreateProject`）
原项目用全局 SSE 推送 + 合并补丁；这里简化为**每 2 秒按版本号轮询** `changes?after=<version>`：有变化整块替换画布，把 `source = agent` 的变更节点 ID 放进 `highlight`。`op()` 提交操作后直接用返回的画布和 `toVersion` 更新本地，不等轮询。

## 画布节点组件（`CanvasNode`）
一个组件渲染四类节点：文案（文本 + 编辑 / 删除）、素材组（参考素材缩略图 + 加素材 / 加草稿）、草稿（类型 + 生成 / 删除）、结果（封面 / 占位图 + 状态遮罩 + 视频徽标）。头部有 `@` 按钮把节点引用给助手。加了 `data-testid="result-video-badge"` 方便测试选中「已成功的视频结果」。

## 接口
全部只要求登录；项目相关一律按 `userId` 限本人。
| 接口 | 要点 |
|---|---|
| `GET /api/recreate/projects` / `POST` | 列表与创建，见 [项目列表页](project-list-page.md) |
| `GET /api/recreate/projects/:` | 项目详情 + 画布 + 关联短剧 `{ code, name, genre, synopsis }`；不是本人的 404「项目不存在或不是本人创建」 |
| `PUT /api/recreate/projects/:/info` | 改名称（≤ 60）/ 说明（≤ 500） |
| `GET /api/recreate/projects/:/changes?after=` | 没变化 `{ version, changed: false }`；有变化返回最新画布和 `after` 之后的变更（最多 200 条）。变更不连续（保留 30 天，更早的被清）时 `gone: true`，前端只用整块画布 |
| `POST /api/recreate/projects/:/canvas/ops` | `{ op, baseVersion? }` → `{ fromVersion, toVersion, nodeIds, canvas }` |
| `GET /api/recreate/dramas` | 新建项目的短剧下拉（最近 100 部） |
| `GET /api/recreate/assets` | 个人资产库，`type` 过滤，`limit` ≤ 200（默认 60），新的在前。含上传的和 AI 生成的成品 |
| `GET /api/recreate/persons` | 人物公共资产库，按 `keyword`（角色名）或 `dramaCode` 过滤，最多 50 条 |

## 排查
- 提交操作返回 409「画布已被修改」：前端传了 `baseVersion` 且别处（助手、另一个标签页）刚改过；刷新后重做。页面默认不传 `baseVersion`，只有需要强一致的调用方才传。
- 节点超限提示「前贴文案最多 5 个」：这是 `CANVAS_LIMITS`，改限额要同时看助手提示词里的数字。
- 画布不刷新：`useRecreateProject.startSync()` 在页面 setup 里启动；组件卸载时清定时器。
- 助手改了画布但没高亮：看 `CanvasChange.source` 是否为 `agent`，高亮只持续 3 秒。
