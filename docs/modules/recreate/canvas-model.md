---
title: 二创画布 · 数据结构与操作集
type: module
summary: 画布 JSON 结构、数量限额，以及用户、助手、生成 worker 共用的 canvas-ops：行锁、版本号、变更记录与冲突处理
files:
  - shared/canvas.ts
  - server/recreate/canvas-ops.ts
tables: [RecreateProject, CanvasChange, PersonalAsset, PersonAsset]
keywords: [画布, canvas, canvas-ops, 操作集, 版本号, canvasVersion, CanvasChange, 变更记录, 乐观锁, baseVersion, 冲突, version_conflict, 限额, CANVAS_LIMITS, 文案, 素材组, 草稿, 生成结果, copy.create, material.link, node.delete, result.place, schemaVersion, AiProduction, RecreateAgentCanvasService, CanvasOperations]
related: [recreate/canvas-frontend.md, recreate/projects-api.md, recreate/assistant-tools.md, recreate/generate-service.md, recreate/recreate-overview.md]
owner: 集成
updated: 2026-12-22
---

# 二创画布 · 数据结构与操作集

## 职责与边界
- `shared/canvas.ts`：前后端共用的画布类型、限额常量、查找与遍历函数。页面、助手工具、生成 worker 看到的是同一份结构。
- `server/recreate/canvas-ops.ts`：**所有**画布写入的唯一入口。三类调用方：
  - 页面：`POST /api/recreate/projects/:id/canvas/ops`，`source = user`；
  - 创作助手的工具：`source = agent`，见 [助手工具集](assistant-tools.md)；
  - 生成服务与 worker：`result.place` / `result.update`，`source = system`，见 [生成服务](generate-service.md) 与 [生成 worker](generate-worker.md)。
- 不做：画布的读取接口（见 [项目接口](projects-api.md)）、前端渲染与轮询（见 [画布前端](canvas-frontend.md)）。

## 数据结构（`schemaVersion: 3`）
画布整体存在 `RecreateProject.canvas`（jsonb），没有按节点拆表。层级如下：

```
Canvas
└─ production
   ├─ copySeq / materialSeq / imageDraftSeq / videoDraftSeq   编号计数器，只增不减
   ├─ copies[]            前贴文案 CopyNode
   │   └─ materialNextNodes[]   连在这条文案下的素材组 MaterialNode
   ├─ unboundMaterials[]  没连文案的素材组
   └─ unboundNodes[]      没连素材组的草稿 DraftNode
MaterialNode
   ├─ referenceResources[]   参考素材（图片 / 视频 / 人物）
   ├─ drafts[]               已连线的草稿
   ├─ nextGenerateImages[] / nextGenerateVideos[]   生成结果 ResultNode
   └─ imageSeq / videoSeq    结果编号计数器
```

- 节点 ID 前缀：`copy_` / `mat_` / `draft_` / `res_`（参考素材）+ 12 位十六进制，服务端生成。**结果节点的 ID 就是 `GenerateResult.id`**（UUID，同时写入 `GenerateResult.nodeId`），所以按结果 ID 能直接在画布里定位。
- `label`（文案1、素材组2、图片草稿1、图片01）由服务端按计数器分配，**删除节点不回收编号**。用户和助手都是靠 label 沟通，但助手工具只认 nodeId。
- 每个节点都有 `position`（画布坐标，px）；素材组下的草稿和结果在 Vue Flow 里也是独立节点，坐标各存各的，不是相对素材组的偏移。
- `ResultNode.placeholder` 是提交时素材组里第一张图片的地址，生成完成前用来做模糊占位。
- 历史版本：`schemaVersion` 3 对应原版 `AiProduction.ts` 的第 3 版结构，旧的 v1 / v2 迁移逻辑没有带过来（种子数据直接写 v3）。

## 限额（`CANVAS_LIMITS`）
| 常量 | 值 | 在哪里生效 |
|---|---|---|
| `maxCopies` | 5 | `copy.create`，超出 409 `前贴文案最多 5 个` |
| `maxUnboundMaterials` | 5 | 只在 `material.create` 且**没有** `copyNodeId` 时检查，409 `未连线素材组最多 5 个` |
| `maxUnboundDrafts` | 5 | 只在 `draft.create` 且**没有** `materialNodeId` 时检查，409 `未连线草稿最多 5 个` |
| `maxCopyChars` | 500 | zod：`copy.create` / `copy.update`，400 |
| `maxPromptChars` | 18000 | zod：`draft.create` / `draft.setPrompt`；生成请求同为 18000。助手写的草稿提示词另有 1000 字上限（`AGENT_PROMPT_MAX`，见 [助手工具集](assistant-tools.md)） |
| `maxNodeQueries` | 20 | 只有助手的 `get_node_details` 用 |
| `maxBatchItems` | 50 | `node.delete` 的 `nodeIds` 条数（zod） |
| `maxResourcesPerMaterial` | 9 | `material.create` 的 `assetIds`（zod）、`material.addResources` 的合计数量（409 `一个素材组最多 9 个参考素材`） |

限额只在“创建”类操作里检查。`copy.delete`（文案下的素材组转为未连线）、`material.unlink`、`draft.unlink`、`draft.link` 之类会把节点挪进 `unbound*` 的操作**不检查**未连线上限，所以未连线素材组 / 草稿可以超过 5 个。

## 操作集
`canvasOpSchema` 是 zod 的 `discriminatedUnion('type', …)`，对外 14 种：

| 类别 | type | 要点 |
|---|---|---|
| 文案 | `copy.create` / `copy.update` / `copy.delete` | `copy.delete` 不删素材组，而是把它们放进 `unboundMaterials` |
| 素材组 | `material.create` | `assetIds` 必须是本人的 `PersonalAsset`，否则 400 `部分个人资产不存在或不属于你`；可直接带 `copyNodeId` 连线 |
| | `material.link` / `material.unlink` | link 先把素材组从原位置摘下再挂到文案下，所以“换文案”就是再 link 一次 |
| | `material.addResources` | `assetIds`（个人资产）+ `personActorCodes`（人物公共资产，取该人物 `closeup` 图，没有取第一张；**不存在的 actorCode 被静默忽略**） |
| | `material.removeResource` | 找不到 `resourceId` 也成功（空操作，版本照样 +1） |
| 草稿 | `draft.create` / `draft.setPrompt` | 记录 `promptSource`（`user` / `agent`）和 `promptUpdatedAt`；`setPrompt` 的 `params` 是**合并**不是替换 |
| | `draft.link` / `draft.unlink` | 草稿只能在“未连线”和“某素材组”之间移动 |
| 通用 | `node.move` | 页面拖动结束后调用，坐标取整 |
| | `node.delete` | 一次最多 50 个；找不到的 id 静默跳过；删文案走 `copy.delete` 的逻辑；删结果节点只删画布上的卡片，**不动** `GenerateResult` / `PersonalAsset` |

系统内部操作 `result.place` / `result.update` 不在 zod 里，**接口收不到**，只有服务端代码能调用：

- `result.place`：往素材组的 `nextGenerateImages / Videos` 里追加 `queued` 的结果卡，**按结果 ID 幂等**（已存在就跳过，因为补偿任务可能重复放置）。位置：素材组右侧 380px 起，每行 3 个、间隔 230px，行距 250px，视频整体再下移 260px。
- `result.update`：按 nodeId 合并 `status / url / cover / assetId / failReason`。**节点不存在也不报错**，但仍会让版本号 +1 并写一条变更记录（见“坑”）。

新节点的默认位置按列摆放：文案 x=80，素材组 x=500，草稿 x=920；y = 80 + 同类节点数 × 260（`nextPosition`）。

## 核心流程：`applyCanvasOp`
在一个 Prisma 事务里：
1. `SELECT canvas, "canvasVersion", "userId" FROM "RecreateProject" WHERE id = $1 FOR UPDATE`。**行锁**，同一项目的所有写入因此串行；
2. 项目不存在 404 `project_not_found`；`userId` 不是调用者 403 `forbidden`（注意：读接口对别人的项目返回 404，写接口返回 403）；
3. 传了 `baseVersion` 且不等于当前版本 → 409 `version_conflict`（`画布已被修改，请刷新后重试`）；
4. `applyToProduction` 在内存里改 JSON；
5. `canvasVersion + 1`，整块写回 `canvas`；
6. 写 `CanvasChange`：`fromVersion / toVersion / opType / source / payload = { op, nodeIds }`；
7. 返回 `{ fromVersion, toVersion, opType, nodeIds, canvas }`。

内部错误类 `OpError` 在事务外被转成 `createError({ statusCode, statusMessage, data: { errorCode } })`。`errorCode` 取值：`invalid_op`（400，默认）、`node_not_found`（404）、`limit_exceeded`（409）、`version_conflict`（409）、`project_not_found`、`forbidden`。

## 冲突是怎么处理的
- **操作是增量的**。每个操作按 nodeId 定位节点，在“锁住之后读到的最新画布”上执行。用户在页面上改文案、助手同时往画布加草稿，两者都成功，谁也不会覆盖谁的整块画布。这是页面和助手能同时用同一个画布的原因，也是原版那一大套前端合并（`canvas-merge`）在这里不需要的原因。
- 真正冲突只出现在“同一节点上的两个操作”：后到的覆盖先到的（`copy.update` 之类），或者先到的把节点删了、后到的 404 `node_not_found`。
- `baseVersion` 是预留的乐观校验：**页面和助手目前都不传它**，所以 409 `version_conflict` 在现有调用里不会出现；要做“我改的时候别人改过就提示”的功能，客户端在 `canvas/ops` 请求里带上自己的 `version` 即可，服务端已经就绪。
- 删除、断开类操作（`DESTRUCTIVE_OPS` 常量：`copy.delete / material.unlink / material.removeResource / draft.unlink / node.delete`）要求助手先让用户确认。**这个常量本身没有被任何代码引用**；实际的确认拦截在助手的 `CONFIRM_TOOLS`（只有 `delete_nodes`、`unlink_node` 两个工具），见 [助手 LangGraph 编排](assistant-graph.md)。助手没有 `copy.delete` / `material.removeResource` 对应的工具，这两个只有用户能触发。

## 数据
| 表 | 读 / 写 | 说明 |
|---|---|---|
| `RecreateProject` | 读写 | `canvas`、`canvasVersion`（默认 1）；每个操作整块重写 `canvas` |
| `CanvasChange` | 写 | 每个操作一行，`source` 取 `user / agent / system`；`payload` 里存完整操作和影响的 nodeIds。读取方是 `GET …/changes`（用来给助手改动的节点加高亮） |
| `PersonalAsset` | 读 | 校验 `assetIds` 归属，取 `url / cover / name / type` 生成参考素材（**复制一份 url，不是引用**，资产被改名不影响画布） |
| `PersonAsset` | 读 | `personActorCodes` → 参考素材，`images` 里取 `closeup` |

## 规则与约束
- 画布整体读写：一个项目的画布 JSON 随节点增长，每个操作都整块读、整块写。五个文案、几十个结果时 JSON 在几十 KB 量级，没有问题；如果将来单项目结果成百上千，要考虑拆分。
- `purpose` 最多 20 字（zod），空文案允许（`content` 默认 `''`，页面“+ 前贴文案”就是建一条空文案）。
- 生成结果的状态变化也走这里：一次提交 N 个结果，版本号至少涨 `1 + 2N` 次（放置 1 次，每个结果 `generating` 与 `succeeded` / `failed` 各 1 次）。这就是前端 2 秒轮询能看到结果状态变化的原因。

## 错误与文案
| 状态码 | `errorCode` | 文案 | 触发条件 |
|---|---|---|---|
| 400 | `invalid_op` | `部分个人资产不存在或不属于你` | `assetIds` 含别人的或不存在的资产 |
| 400 | （zod） | `Validation Error` | 操作字段不合法，详细原因在响应的 `message` 里 |
| 403 | `forbidden` | `只能操作本人创建的项目` | 项目不属于调用者 |
| 404 | `project_not_found` | `项目不存在` | |
| 404 | `node_not_found` | `前贴文案不存在` / `素材组不存在` / `素材组 xxx 不存在` / `草稿不存在` / `节点不存在` | nodeId 找不到或类型不对 |
| 409 | `limit_exceeded` | 见“限额” | |
| 409 | `version_conflict` | `画布已被修改，请刷新后重试` | 传了 `baseVersion` 且已过期 |

## 与原版的差异
- 原版 `CanvasOperations`（约 48KB）、`CanvasDiff`、字段时钟（`CanvasFieldClock`）、指纹（`CanvasFingerprints`）、堆叠节点（stack）、历史版本面板、撤销重做、定时清理操作表（`RecreateCanvasOpCleanupTask`）都没有迁移。这里只保留“增量操作 + 行锁 + 版本号 + 变更记录”这条主线。
- 原版画布变更通过全局 SSE 推送并在前端合并补丁；这里改成前端轮询整块替换，见 [画布前端](canvas-frontend.md)。
- 原版的助手操作经 HMAC 签名的 Open API 调用 manager；这里助手与画布在同一进程，直接调 `applyCanvasOp`。

## 测试
- `scripts/smoke-test.ts`：新建 / 校验 / 删除文案、越权项目、生成扣积分与退回。
- `scripts/e2e-extra.ts`、`scripts/real-eval.ts`：助手通过工具操作画布（含确认卡）。
- 运行方式见各脚本头部注释；跑之前按 PROGRESS 的约定清限流计数。

## 排查
- 页面改了东西，刷新后没了 → 先看 `CanvasChange` 有没有对应 `opType` 的行；没有说明请求没成功（页面会弹 `errorText`）。
- 助手说“已创建”但画布上没有 → 工具返回里要有 `ok: true` 和 nodeId；到 `CanvasChange` 查 `source = 'agent'` 的行。
- 一直 409 `limit_exceeded` → 文案满 5 个，或未连线素材组 / 草稿满 5 个；先连线再建。
- 一直 403 `只能操作本人创建的项目` → 项目属于别的账号；管理员也不能代操作。
- 生成结果卡一直是“排队中” → 不是画布问题，看 [生成 worker](generate-worker.md)（`GenerateResult.placed` 是否为 true、worker 是否在跑）。
- 版本号涨得很快 → 正常，生成结果每次状态变化都会涨；`CanvasChange` 没有清理任务，长期使用会积累（见 [总览](recreate-overview.md) 的“已知问题”）。
