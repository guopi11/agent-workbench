---
title: 导出任务接口
type: api
summary: 二创导出的 6 个接口：创建、分页、详情、确认入库 / 退回、取消入库、批量下载链接
files:
  - server/api/recreate/export/
apis:
  - POST /api/recreate/export/create
  - POST /api/recreate/export/page
  - GET /api/recreate/export/detail/:
  - POST /api/recreate/export/confirm
  - POST /api/recreate/export/cancel-confirm/:
  - POST /api/recreate/export/batch-download-urls
tables: [ExportTask]
env: []
keywords: [导出接口, 确认入库接口, 提交导出, 任务列表, 批量下载, /putin/recreate/export, RecreateExportController, create, page, detail, confirm, cancelConfirm, batchDownloadUrls, 429, clientRequestId]
related: [lightedit/export-tasks.md, lightedit/shared-contract.md, lightedit/render-worker.md]
owner: S1
updated: 2026-12-22
---

# 导出任务接口

权限码 `putin:recreate:lightedit`（管理员绕过）。实现、状态机、命名规则见 [导出任务与确认入库](export-tasks.md)，字段类型定义在 `shared/lightedit.ts`（见 [共享契约](shared-contract.md)）。

原版路径是 `/putin/recreate/export/*`，响应包在 RuoYi 的 `R<T>` 里；这里去掉了包装，成功直接返回数据，失败是 HTTP 4xx / 5xx + `statusMessage`（中文，前端 `errorText()` 展示）。

## 接口一览
| 方法 | 路径 | 用途 | 限流 |
|---|---|---|---|
| POST | `/api/recreate/export/create` | 提交导出，建任务，渲染由后台完成 | 30 次 / 分钟，桶 `lightedit-export-create` |
| POST | `/api/recreate/export/page` | 任务分页（本人 + 同设计组） | 无 |
| GET | `/api/recreate/export/detail/:id` | 详情，含默认素材名、完整提交请求 | 无 |
| POST | `/api/recreate/export/confirm` | 确认入库（`actionType = 1`）或退回重做（`actionType = 2`） | 30 次 / 分钟，桶 `lightedit-export-confirm` |
| POST | `/api/recreate/export/cancel-confirm/:id` | 取消入库 | 与 confirm 共用桶 |
| POST | `/api/recreate/export/batch-download-urls` | 待确认任务的成片下载链接 | 无 |

所有接口的通用错误：

| 条件 | 状态码 | 文案 |
|---|---|---|
| 没有会话 | 401 | 未登录或登录已过期 |
| 没有权限码 | 403 | 缺少权限：putin:recreate:lightedit |
| 限流 | 429 | 操作过于频繁，请稍后再试 |
| 路径参数 `id` 不是正整数 | 400 | 参数 id 不合法 |
| 请求体不是 JSON | 400 | 请求体不是合法的 JSON |

限流是 Redis 固定窗口，key 为 `agent:rate:<桶>:u<用户 id>`，在读请求体之前就计数，校验失败的请求也占额度。

## POST /api/recreate/export/create
请求体 `RecreateExportSubmitReq`。校验口径：

| 字段 | 类型 | 必填 | 范围与说明 |
|---|---|---|---|
| `recreateProjectId` | int | 是 | 本人项目，且项目关联了短剧 |
| `clientRequestId` | string | 是 | 1~64 字符。同一用户内唯一，重复提交返回同一任务 |
| `returnedTaskId` | int | 否 | 只记录，不校验 |
| `resolution` | `{width, height}` | 是 | 各 64~4096 的整数；渲染时取偶数 |
| `segmentRanges[]` | 数组 | 是 | 1~100 个，顺序即成片顺序 |
| `pictures[]` | 数组 | 否 | ≤ 200，所有文字烘焙成 PNG 也放这里 |
| `bgmList[]` | 数组 | 否 | ≤ 50，BGM 与人声共用，`track` 区分 |
| `mosaics[]` | 数组 | 否 | ≤ 50 |
| `titles[]` | 数组 | 否 | ≤ 200，保留字段，渲染端忽略并写 warning |
| `editorState` | 对象 | 是 | 必须有整数 `version`，其余不校验，原样保存 |
| `fontStyleJson` | string | 否 | ≤ 2,000,000 字符，不解析 |
| `fps` | int | 否 | 10~60，缺省 30 |
| `bitrate` | int | 否 | 100~100000（kbps），缺省 1080 档 4000、其余 2500 |

片段 `segmentRanges[i]`：`startTime`、`endTime`（秒，数字）必填；`episodeNum` 0~100000（缺省 0）；`volume` 0~10（线性增益）；`fadeInDuration / fadeOutDuration` 0~10 秒；`transitionType`（≤ 40 字符）、`transitionDuration` 0~3；`sourceType`（`episode` 缺省 / `project` / `placed`）；`videoUrl` ≤ 2048 字符；`materialId`。

图片 `pictures[i]`：`url` 必填；`xPos / yPos / width` 必填，接受 `"50.00%"`、`"50"`、`50`；`height` 可选；`startTime / endTime` 0~86400 秒；`opacity` 0~1；`animIn / animOut` 预设名（不认识的静默丢掉）、`animInDuration / animOutDuration` 0~60；`source` 为 `image` 或 `text`；`zIndex` -1000~100000。

音频 `bgmList[i]`：`audioUrl`、`duration` 必填；`startTime` 缺省 0；`volume` 0~10；`audioStartTime`；`fadeInDuration / fadeOutDuration` 0~60；`track` 为 `bgm` 或 `vocals`；`loop` 会被接受但渲染端不使用。

模糊 `mosaics[i]`：`x / y / width / height`（0~100 的百分数）、`startTime / endTime` 必填；`blurStrength` 0~20。

响应：`{ id, taskNo, status }`，新任务 `status = 0`，`taskNo` 形如 `EXP20261222103015AB12`。

| 条件 | 状态码 | 文案 |
|---|---|---|
| 结构不合法 | 400 | 取第一条 zod 问题。问题文案本身含中文就原样返回，否则是「参数不合法：字段路径（英文原因）」。中文文案只有这几种：`recreateProjectId` 是 0 或负数 →「缺少二创项目信息，无法提交导出」；`clientRequestId` 是空串 →「缺少 clientRequestId」；百分比不可解析 →「百分比格式不正确」。字段整个缺失时走英文类型错误，如「参数不合法：recreateProjectId（Invalid input: expected number, received undefined）」 |
| 项目不存在或不是本人的 | 404 | 项目不存在或不是本人创建 |
| 项目没有关联剧目 | 400 | 项目未关联短剧，无法导出 |
| `segmentRanges` 为空 | 400 | 导出片段不能为空 |
| 来源不是 episode / project / placed | 400 | 第N个片段来源不支持: x |
| `startTime < 0` 或 `endTime <= startTime` | 400 | 第N个片段起止时间不合法 |
| 地址为空、格式不对、本站文件不存在、外链是内网 IP、ffprobe 失败 | 400 | 第N个片段缺少有效的视频地址 |
| 本站文件 `endTime` 超出时长 0.5 秒以上 | 400 | 第N个片段时间超出视频时长 |
| 图片 `endTime <= startTime` | 400 | 第N个图片贴片起止时间不合法 |
| 图片地址不可读 | 400 | 第N个图片贴片的地址无效或文件不存在 |
| 音频 `duration <= 0` | 400 | 第N条音频时长不合法 |
| 音频地址不可读 | 400 | 第N条音频的地址无效或文件不存在 |
| 模糊 `endTime <= startTime` | 400 | 第N个模糊区域起止时间不合法 |
| `taskNo` 连续撞号 | 500 | 创建导出任务失败，请稍后重试 |

「第N」从 1 开始计数，按 `segmentRanges` / `pictures` / `bgmList` / `mosaics` 各自的下标。

副作用：写 `ExportTask`（`status = 0`、`renderStage = 'queued'`）。同一 `clientRequestId` 的重复请求不写表，在项目校验之前就返回。

```ts
const { id, taskNo } = await $fetch<RecreateExportCreateResp>('/api/recreate/export/create', { method: 'POST', body: req })
```

## POST /api/recreate/export/page
请求体 `ExportPageReq`，全部可选：

| 字段 | 范围 | 说明 |
|---|---|---|
| `pageNum` | 1~100000 | 缺省 1 |
| `pageSize` | 1~100 | 缺省 10 |
| `exportStatus` | 0~5 | 单个状态 |
| `exportStatuses` | 最多 6 个，每个 0~5 | 非空时优先于 `exportStatus`。前端「处理中」页签传 `[0,1,3,5]` |
| `shortPlayName / shortPlayCode / createBy` | ≤ 100 / 40 / 60 字符 | 不区分大小写的包含匹配；空串视为未传 |
| `startDate / endDate` | `yyyy-MM-dd` | 北京时间，`endDate` 含当天 |
| `recreateProjectId` | 正整数 | 传了就不加默认时间窗 |

响应 `{ rows: ExportTaskRow[], total }`。行里 `videoUrl / coverUrl` 只在状态 2、4 时有值，`materialName / productLines / materialTag` 只在状态 4 时有值，`errorMessage` 只在状态 3 时有值。`progress` 是 0~100 的整数，`renderStage` 见 [后台 worker](render-worker.md)。

| 条件 | 状态码 | 文案 |
|---|---|---|
| 日期格式不对（如 `2026/01/01`） | 400 | 以「参数不合法：startDate（…）」开头。日期字段在 zod 里写成 `regex().optional().or(空串)` 的联合类型，联合类型会吞掉 regex 上的中文文案，括号里多半是英文 `Invalid input`；测试只断言了 400 |

默认时间窗：没传 `startDate`、`endDate`、`recreateProjectId` 时只返回近 7 天（北京时间）。想看更早的任务要显式传 `startDate`。

## GET /api/recreate/export/detail/:id
响应 `ExportTaskDetail` = 列表行 + `resultVideoUrl / resultCoverUrl / resultMeta` + `defaultMaterialName` + `canReturn` + `canCancelConfirm` + `request`。

- `resultMeta` 是渲染报告：`width / height / durationMs / sizeBytes / md5 / fps / bitrateKbps / coverUrl / warnings[] / renderMs / timings / cacheHits / attempt`。契约类型只声明了前几项，`warnings`（动画近似、转场降级等）要自己读。
- `request` 在任何状态下都返回，包含 `editorState`。
- `canReturn` = 状态 2 且项目是本人的；`canCancelConfirm` = 状态 4 且入库人是本人。

| 条件 | 状态码 | 文案 |
|---|---|---|
| 不存在、不是二创来源、不在可见范围 | 404 | 导出任务不存在 |

## POST /api/recreate/export/confirm
请求体按 `actionType` 分支：

| `actionType` | 字段 |
|---|---|
| 1 确认入库 | `exportTaskId`（正整数）、`materialName`（≤ 200）、`productLines`（≤ 20 项，每项 ≤ 40）、`materialTag`（`aiyp` / `aiqt`）、`languageCode`（可选，≤ 16） |
| 2 退回重做 | `exportTaskId` |

响应：
- 入库：`{ exportTaskId, exportStatus: 4, materialIds: [id], materialName }`
- 退回：`{ exportTaskId, exportStatus: 5, request, recreateProjectId, shortPlayName }`，`request` 含完整 `editorState`

| 条件 | 状态码 | 文案 |
|---|---|---|
| `actionType` 缺失或不是 1 / 2 | 400 | 参数不合法：actionType（…） |
| 任务不存在或不可见 | 404 | 导出任务不存在 |
| 状态不是 2（含并发里没抢到 CAS） | 400 | 仅导出成功状态的任务可以确认入库/退回 |
| 名字为空 | 400 | 确认入库时素材名称不能为空 |
| 名字不含 ztec | 400 | 二创素材名称必须包含 ztec 标记，请修改后重试 |
| 没选标签 | 400 | 请选择细分标签 |
| 标签不是 aiyp / aiqt | 400 | 细分标签不支持: x |
| 产品线为空 | 400 | 确认入库时产品线不能为空 |
| 产品线不存在、停用、或不可选（如 dramarush） | 400 | 产品线不支持: x（x 是映射后的 code） |
| 没有成片地址 | 400 | 无导出结果视频URL，无法入库 |
| 任务没有关联剧目 | 400 | 项目未关联短剧，无法导出 |
| 语言不在 `Language` 表 | 400 | 语言不支持: x |
| 名字已被占用 | 400 | 素材名称已存在：x，请修改后重试 |
| 退回时项目不是本人的或已删除 | 403 | 只能退回本人项目里的任务 |

副作用：入库写 `ExportTask`（4）并新增一行 `Material`，同一事务。退回写 `ExportTask`（5、`returnedAt`），不动 `Material`。

## POST /api/recreate/export/cancel-confirm/:id
无请求体。响应 `{ exportTaskId, exportStatus: 2 }`。

| 条件 | 状态码 | 文案 |
|---|---|---|
| 任务不存在或不可见 | 404 | 导出任务不存在 |
| 状态不是 4 | 400 | 仅已入库状态的任务可以取消入库 |
| 入库人不是本人 | 403 | 只能取消本人入库的素材 |

副作用：事务内 `ExportTask` 4→2，并软删对应的 `Material`。名字保留在任务上，原任务可以用同名再次入库，别的任务不能用。

## POST /api/recreate/export/batch-download-urls
请求体 `{ ids: number[] }`，1~100 个正整数。响应 `{ urls: [{ id, url, name }] }`，按 `id` 升序。

- 只返回**状态 2（待确认）**且可见的任务；已入库的不返回，不存在、不可见、状态不对的静默跳过，不报错。
- `url` 是相对地址（`/media/...`），前端要自己拼站点前缀或直接用 `<a href>`。`name` 形如 `剧名_EXP….mp4`。

| 条件 | 状态码 | 文案 |
|---|---|---|
| `ids` 为空 | 400 | 请选择要下载的任务 |

## 排查
- 前端 429 → 对应桶 30 次 / 分钟。测试脚本反复确认入库会撞上，跑之前用 `node verify/clear-rate.mjs <库号>` 清计数。
- 创建一直返回同一个任务 → 前端复用了 `clientRequestId`。每次新提交要换新的 uuid，只有网络失败重试才用同一个。
- 创建 400 文案里的「第N个」和界面上的序号对不上 → 序号是请求数组下标 + 1，不是时间线上的显示顺序。
- 列表为空但数据库里有任务 → 默认只查近 7 天；或用户不在任务创建人的设计组；或 `exportStatuses` 传了空数组以外的值把结果过滤掉了。
- 批量下载只返回部分任务 → 状态不是 2，或不可见。
- 退回后新任务的 `request.returnedTaskId` 有值 → 只是记录，没有联动。
