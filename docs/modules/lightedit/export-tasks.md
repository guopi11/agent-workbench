---
title: 导出任务与确认入库
type: module
summary: 二创导出任务的创建（幂等）、状态机、可见范围、默认素材名、确认入库、退回重做、取消入库
files:
  - server/lightedit/export-service.ts
  - server/lightedit/export-schema.ts
tables: [ExportTask]
env: []
keywords: [导出, 导出任务, 确认入库, 取消入库, 退回重做, 素材名, ztec, 幂等, clientRequestId, 状态机, 可见范围, 同设计组, aiyp, aiqt, 默认素材名, hi_highlight_export_task, highlight_exports, HighlightExportServiceImpl, RecreateExportController, HighlightExportSubmitReqVO]
related: [lightedit/export-api.md, lightedit/render-worker.md, lightedit/render-pipeline.md, lightedit/shared-contract.md, lightedit/backend-common.md]
owner: S1
updated: 2026-12-22
---

# 导出任务与确认入库

## 职责与边界
- 管 `ExportTask` 这张表：创建（校验 + 幂等）、列表、详情、确认入库、退回重做、取消入库、批量下载链接。
- 不负责渲染。渲染由 [后台 worker](render-worker.md) 领取 `status = 0` 的任务，由 [渲染管线](render-pipeline.md) 出片。本模块只在「待确认 → 已入库」时写 `Material`。
- 调用方是 [导出接口](export-api.md)。入参结构（`RecreateExportSubmitReq`）的字段含义见 [共享契约](shared-contract.md)，这里只写校验口径。
- 只实现二创来源（`ExportTask.source = 'recreate'`）。原版的高光来源（`highlight`）、火山 `create-volc`、`easy/create`、`batchExport` 都没有移植，所有查询都带 `source = 'recreate'`。

## 文件地图
| 文件 | 职责 |
|---|---|
| `server/lightedit/export-schema.ts` | zod 校验与规范化：请求体结构、字段范围、百分比字符串转数字、动画预设白名单。只做结构校验，不查库 |
| `server/lightedit/export-service.ts` | 业务校验（项目归属、地址可读、片段时长）、建任务、分页、详情、确认 / 退回 / 取消入库、批量下载；同时导出接口层用的 zod schema（`exportPageSchema`、`exportConfirmSchema`、`batchDownloadSchema`） |

## 状态机
`ExportTask.status` 是整数。所有迁移都写成 `updateMany({ where: { id, status: 旧值 } })` 再看 `count`，没抢到就按错误返回，不会覆盖别人的迁移。

| 从 | 到 | 触发 | 谁推进 | 条件与写入 |
|---|---|---|---|---|
| 无 | 0 待导出 | `create` | 接口 | 校验通过。`renderStage = 'queued'`，`exportTime = now` |
| 0 | 1 导出中 | worker 领取 | `render/worker.ts` | `attempt < 3`；写 `workerId`、`leaseUntil`、`attempt + 1` |
| 1 | 1 | 租约过期后重新领取 | worker | `leaseUntil < now` 且 `attempt < 3` |
| 1 | 2 待确认 | 渲染成功 | worker | 条件带 `workerId`；写 `resultVideoUrl / resultCoverUrl / resultMediaId / resultMeta`，`progress = 100` |
| 1 | 0 | 可重试的失败 | worker | `attempt < 3`；`errorMessage` 记「第 N 次渲染失败，等待重试」 |
| 1 | 3 导出失败 | 不可重试、超时、次数用尽、租约过期且次数用尽 | worker | 写 `errorMessage`、`renderFinishedAt` |
| 2 | 4 已入库 | `confirm`，`actionType = 1` | 接口 | 事务内写 `Material`，CAS 2→4 |
| 2 | 5 已退回 | `confirm`，`actionType = 2` | 接口 | CAS 2→5，写 `returnedAt`；只有项目所有者能退回 |
| 4 | 2 | `cancel-confirm` | 接口 | CAS 4→2；只有入库人本人能取消 |

3 和 5 没有出口。代码里没有「重试失败任务」的迁移，要重做只能用 `detail` 返回的 `request` 加新的 `clientRequestId` 重新创建。

## 创建：校验分三层
1. **结构**（`export-schema.ts`）：字段类型与范围，错误是 400。上限：片段 100、图片 200、音频 50、模糊 50；分辨率 64~4096；`fps` 10~60；`bitrate` 100~100000（kbps）；`fontStyleJson` ≤ 2,000,000 字符。所有对象用 `.passthrough()`，**未知字段不会被丢弃，会原样存进 `request`**（退回重做要靠它完整还原）。
2. **业务**（`createExport`）：项目必须是本人的且关联剧目；片段来源只能是 `episode / project / placed`；时间合法；地址可读；本站文件不超过源时长 +0.5 秒；图片、音频地址可读；时间段合法。
3. **渲染期**（pipeline）：外链地址的时长、图片能否解析、音频有没有音轨，都到渲染时才检查。创建时 `resolveSource` 对外链只做「是 http(s) 且不是内网 IP 字面量」的判断，不会去探测。

几个不明显的行为：
- **幂等检查在项目校验之前**。同一用户同一 `clientRequestId` 再次提交，直接返回已有任务，哪怕这次的内容和第一次不同、哪怕项目已经不是本人的。并发重复提交靠唯一索引 `(createById, clientRequestId)` 兜底，撞了就回读已有行。
- `taskNo` 撞号（极少）最多重试 3 次，之后报 500「创建导出任务失败，请稍后重试」。
- 正片片段（`sourceType` 缺省或 `episode`）如果没带 `videoUrl`，按项目剧目的 `DramaEpisode(dramaId, episodeNum)` 补；带了就用客户端给的地址，**不会核对它是否真属于这部剧**。`project / placed` 片段的 `episodeNum` 被强制置 0。
- 转场：最后一个片段上的转场被丢弃；不认识的转场 key 被丢弃（硬切）；时长夹到 0.2~3 秒，缺省 0.5。渲染期还会再夹一次（见 [渲染管线](render-pipeline.md)）。
- 起止时间四舍五入到 2 位小数。
- `returnedTaskId` 只是存进 `request`，不校验它是不是真实的已退回任务，也不改那个任务。
- `editorState` 只要求是带整数 `version` 的对象，内容不校验，单独存 `ExportTask.editorState`；`fontStyleJson` 也单独存列；两者都不在 `request` 里，返回时由 `requestOf()` 合并回去。
- `ExportTask.createBy` 存的是创建时的昵称快照，不随用户改名更新。

## 可见范围
`visibleCreatorIds(user)`（见 [公共工具](backend-common.md)）：管理员（`role = admin` 或权限含 `*`）不限；没有 `groupId` 的用户只看自己；否则 = 同 `groupId` 的所有用户。适用于 `page`、`detail`、`confirm`、`cancel-confirm`、`batch-download-urls`。

- 不可见和不存在统一报 404「导出任务不存在」，不泄露存在性。批量下载则是静默跳过。
- **可见不等于可操作**：同组同事可以确认你的任务（他就成为入库人）；但退回重做只有项目所有者能做；取消入库只有入库人本人能做。创建导出只有项目所有者能做。
- `user.groupId`、`optimizerCode`、`nickname` 来自登录时存进 Redis 的会话快照。后台改了用户的组，要重新登录才对本人生效；但「同组有谁」每次现查。

## 默认素材名与命名规则
`GET detail` 在未入库时给出 `defaultMaterialName`：

```
{剧编码}_{语言}_FB_{设计师}_{MMdd}_srsf-own_ec-{序号}-ztec
```

| 段 | 来源 | 注意 |
|---|---|---|
| 剧编码 | `ExportTask.shortPlayCode` | |
| 语言 | `Drama.language`，空则 `en` | 不是确认时选的语言 |
| 设计师 | **当前查看详情的人**的 `optimizerCode`，没有则 `username` | 不是任务创建人。同事替你确认时默认名里是他自己的缩写。用 `username` 兜底是为了保证 ASCII，避免素材名出现中文 |
| MMdd | 北京时间的「今天」 | 不是任务创建日 |
| `srsf-own` | 写死 | 不随产品线变化；`ProductLine.nameToken` 后端没有用到 |
| 序号 | 以 `{剧}_{语言}_FB_{设计师}_{MMdd}` 开头的名字个数 + 1 | 名字取 `ExportTask.materialName` 与 `Material.name`（含软删）的并集去重。取消入库保留 `materialName`，所以序号会**跳号**，这是有意的 |

前端选了细分标签后，用共享契约里的 `applyMaterialTag()` 把结尾改成 `_ec-{序号}-aiyp-ztec` 或 `-aiqt-ztec`。后端不校验名字格式，只要求：含 `ztec`（忽略大小写）、非空、全局唯一。

渠道取名字按 `_` 切分的第 3 段：`tt / tiktok` → `tt`，`snap / snapchat` → `snap`，`gg / google` → `gg`，其他一律 `fb`，写进 `Material.channel`（原版存的是数字码 1~4）。

名字唯一性的口径（确认事务内检查）：
- 其他任务的 `ExportTask.materialName` 等于该名字，或
- `Material.name` 等于该名字且 `deletedAt` 为空。

所以**取消入库后，这个名字仍被原任务占着**：别的任务不能用，原任务可以再次用它入库。

## 确认入库
校验顺序（先失败的先返回）：状态必须是 2 → 名字非空 → 含 `ztec` → 选了标签 → 标签是 `aiyp / aiqt` → 产品线 → 有成片地址 → 任务有 `dramaId` → 语言 → 事务内查重 → CAS。

产品线规整：去空白、转小写、去重；`dramacove` 映射为 `dramadrop`，映射后再去重（已有 `dramadrop` 时 `dramacove` 自然被吞掉）；每个 code 必须在 `ProductLine` 里且 `enabled` 且 `confirmSelectable`，所以 `dramarush` 报「产品线不支持: dramarush」。

一个事务里做四件事：查重 → CAS 2→4 并写 `materialName / materialTag / productLines / languageCode / confirmedById / completeTime` → 创建一行 `Material` → 回写 `confirmSnapshot`。任何一步失败整体回滚，不会半成功。

`Material` 行的取值：
| 字段 | 值 |
|---|---|
| `code` | `EC` + 北京时间 `yyyyMMddHHmmss` + 6 位随机 |
| `designerId` | 任务创建人（`ExportTask.createById`） |
| `createdById` | 入库人（当前用户） |
| `videoUrl / mediaFileId / coverUrl` | 直接引用渲染产物，**不复制文件** |
| `productLines / appIds` | 全部产品线，一一对应 |
| `source` | `recreate` |
| `remark` | `二创导出入库，任务编号:{taskNo}` |
| `languageCode` | 请求里的，否则剧目语言 |

**与原版的关键差异**：原版入库要写中台原片、每个产品线库的素材表、`sys_resource`、OpenSearch、派单计数，跨库没有事务，会半成功。这里只有一行 `Material`，多个产品线靠数组表达，想按产品线查素材要用 `productLines` / `appIds` 数组过滤，而不是找多行。

## 退回重做
`actionType = 2`：状态必须是 2，且任务所属项目是本人的，否则 403「只能退回本人项目里的任务」。项目被删除后 `recreateProjectId` 会被置空（外键 SetNull），此时也是这个 403。

响应里的 `request` = 创建时存的 `request` + `editorState` + `fontStyleJson`，前端据此还原编辑器，再用**新的** `clientRequestId` 重新创建。原版的缺陷（只存了片段 JSON，视频轨 / 人声轨丢失）在这里靠完整 `editorState` 修掉。

## 取消入库
状态必须是 4，且 `confirmedById` 是本人（不是任务创建人）。事务内 CAS 4→2，清空 `confirmSnapshot`、`productLines`、`confirmedById`，`completeTime` 恢复成 `renderFinishedAt`；同时把 `Material.exportTaskId = 该任务` 且未删除的行软删（`deletedAt = now`）。`materialName`、`materialTag`、`languageCode` 保留在任务行上（列表只在 status = 4 时才展示它们）。

原版还会检查「素材是否已推送到媒体侧」，并清理 OpenSearch 和分发关系；这个项目没有推送概念，也没有这些副作用。

## 列表
- 排序 `createdAt desc, id desc`。
- 没传 `startDate / endDate` 且没传 `recreateProjectId` 时默认近 7 天（北京时间今天往前 6 天的 0 点起）。传了 `recreateProjectId` 就不加默认时间窗，项目页能看到全部历史。
- 日期按北京时间解释，`endDate` 含当天。
- `exportStatuses`（数组）非空时优先于 `exportStatus`。
- `taskTitle` 没有存，列表时拼：`剧编码 剧名 语言名`（语言名只有入库后才有）。
- `errorMessage` 只在 status = 3 时返回，等待重试期间的中间错误不在列表里，要看库里的 `ExportTask.errorMessage`。

## 数据
| 表 | 读 / 写 | 说明 |
|---|---|---|
| `ExportTask` | 读写 | 渲染字段（`attempt / progress / renderStage / workerId / leaseUntil / renderStartedAt / renderFinishedAt`）归 worker 写，其余归本模块 |
| `RecreateProject` | 读 | 校验归属、取 `dramaId`、退回时判断所有者 |
| `Drama`、`DramaEpisode` | 读 | 补正片地址、默认名里的语言 |
| `Material` | 写 | 入库时新建，取消入库时软删；查重时读 |
| `ProductLine`、`Language` | 读 | 校验产品线与语言 |
| `User` | 读 | `visibleCreatorIds` 查同组成员 |

## 规则与约束
- 限流：`create` 30 次 / 分钟（桶 `lightedit-export-create`）；`confirm` 与 `cancel-confirm` **共用**一个桶 `lightedit-export-confirm`，30 次 / 分钟。校验失败的请求也计数。
- 权限码 `putin:recreate:lightedit`（管理员绕过）。
- 业务日期一律北京时间（`util.ts` 的 `BIZ_TZ_OFFSET_MIN`）；数据库时间列是不带时区的 UTC，时间值都由应用传入，不用数据库 `now()`。
- 名字查重没有数据库唯一索引（`Material.name` 只有普通索引），靠事务内先查后写。两个不同任务**同时**用同一个名字确认，理论上都能通过。

## 与原版的差异
原版分析见 `docs/analysis/lightedit-backend.md` §1~§5。

| 项 | 原版 | 这里 |
|---|---|---|
| 来源 | 高光 + 二创共表，`export_source` 区分 | 只做二创；表里 `source` 列保留了 `highlight` 的位置 |
| 渲染 | 提交火山云端，media-workflow 轮询回调，另有 manager 侧回收 Job 和超时飞书告警 | 本机 FFmpeg，worker 直接写回，没有告警 |
| 幂等 | 没有，重复点击会产生两个任务 | `(createById, clientRequestId)` 唯一 |
| 可见范围 | 按「本人 + 同设计组的**项目**」过滤 | 按「本人 + 同设计组的**任务创建人**」过滤；管理员不限 |
| 片段来源 | 二创传 `sourceType = episode` 会报「来源不支持」 | 接受 `episode`（正片也带 `videoUrl`） |
| 入库 | 写原片、各产品线素材库、`sys_resource`、OpenSearch、派单计数，跨库无事务 | 一个事务写一行 `Material` |
| 取消入库 | 校验是否已推送媒体侧，清分发关系和各库素材 | 只软删 `Material`，没有推送检查 |
| 默认素材名结尾 | `_yp-{序号}-auto`，前端改写成 `_ec-…-ztec` | 后端直接给 `_ec-{序号}-ztec` |
| 入库响应 | 无数据 | `ExportConfirmResp`（含 `materialIds`） |
| 批量下载 | 返回 URL 字符串数组，展开所有片段 | `{ urls: [{ id, url, name }] }`，一个任务一条 |
| 退回重做 | 只存片段 JSON，视频轨 / 人声轨靠本地草稿还原，二创的 AI 视频 / 投放素材片段退回后可能被当成第 1 集 | 完整 `editorState` 随任务保存并原样返回 |

## 测试
`scripts/lightedit-api-test.ts` 覆盖校验、幂等、渲染、详情、入库、重名、取消、退回、批量下载。运行方式见 [后端总览](backend-overview.md)。

## 排查
- 创建返回 404「项目不存在或不是本人创建」→ 项目不属于当前登录用户。同组同事的项目也不行。
- 创建返回 400「第N个片段缺少有效的视频地址」→ 地址既不是 `/media/...` 也不是 http(s)；或本站文件不存在；或外链是 localhost / 内网 IP 字面量（设 `LIGHTEDIT_ALLOW_PRIVATE_URLS=true` 放行）；或 ffprobe 读不了该文件。
- 创建返回 400「第N个片段时间超出视频时长」→ 只对本站文件在创建时检查（允许超出 0.5 秒）。外链到渲染阶段才会因同样原因失败，状态变成 3。
- 前端重复点提交只出现一个任务 → 正常，同 `clientRequestId` 返回同一任务。要新任务必须换 `clientRequestId`。
- 任务一直是 0 → worker 没跑：`DISABLE_WORKER=true`，或插件没加载，或服务没连上库。见 [后台 worker](render-worker.md)。
- 任务 3 且 `errorMessage` 是「渲染进程中断（已尝试 3 次）」→ worker 在渲染中反复崩溃或被杀，租约过期次数用尽。
- 确认返回 400「素材名称已存在」→ 查 `Material`（`deletedAt` 为空）和别的任务的 `ExportTask.materialName`，后者包含已取消入库的任务。
- 确认返回 400「仅导出成功状态的任务可以确认入库/退回」→ 状态不是 2，常见于重复点击或别人已经确认。
- 退回返回 403 → 项目不是本人的，或项目已被删除。
- 列表里看不到同事的任务 → 用户没有 `groupId`，或登录会话里的 `groupId` 是旧的，重新登录。
- 取消入库返回 403「只能取消本人入库的素材」→ 入库人是别人（`ExportTask.confirmedById`）。
- 默认名序号跳号 → 取消入库保留了名字，正常。
