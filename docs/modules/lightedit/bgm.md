---
title: BGM 库
type: module
summary: BGM 上传（md5 去重、文件全局复用）、个人 / 全局列表、详情、替换、重命名、软删、收藏，含 9 个接口
files:
  - server/lightedit/bgm-service.ts
  - server/api/bgm/
apis:
  - POST /api/bgm/upload
  - POST /api/bgm/list
  - POST /api/bgm/global/list
  - GET /api/bgm/detail/:
  - POST /api/bgm/replace/:
  - PUT /api/bgm/rename/:
  - DELETE /api/bgm/delete/:
  - POST /api/bgm/favorite/:
  - DELETE /api/bgm/favorite/:
tables: [BgmFile, BgmPersonalRecord, BgmFavorite]
env: []
keywords: [BGM, 背景音乐, 音频库, 上传, 去重, md5, 收藏, 系统 BGM, 替换, 重命名, 软删, 个人列表, 全局列表, /putin/campaign/material/bgm, BgmController, BgmServiceImpl, BgmPersonalRecord, bgm_file, 重复, usageCount]
related: [lightedit/backend-common.md, lightedit/shared-contract.md, lightedit/seed-data.md, platform/media-storage.md]
owner: S1
updated: 2026-12-22
---

# BGM 库

权限码 `putin:recreate:lightedit`（管理员绕过）。上传走 multipart，接收细节见 [公共工具](backend-common.md)。

## 职责与边界
- 管理剪辑器音频面板用的 BGM：系统库、个人库、收藏。
- 文件存储复用 `MediaFile`（见 [媒体存储](../platform/media-storage.md)）；`BgmFile` 只是在它上面按 md5 做全局去重。
- 不做：指纹提取与相似检测、AI 起名、引用计数（原版有，表里的相应列保留但没有代码使用，见下）。

## 数据模型：三层
```
BgmFile（一份物理文件，md5 全局唯一）
  └── BgmPersonalRecord（列表里的一行：谁、叫什么、什么类型）
        └── BgmFavorite（谁收藏了这一行，(userId, recordId) 唯一）
```
- 多人上传同一个文件时共用一行 `BgmFile`，后上传的那份副本（`MediaFile` 行和文件）立刻丢弃；各自仍有自己的 `BgmPersonalRecord`。
- **系统 BGM**：`userId = 1`（即种子里的 admin）且 `isSystem = true`。所有人可见、可收藏，只有 `id = 1` 的账号能改名 / 删除（判断是 `record.userId === 当前用户 id`，不是「是不是管理员」，另一个 admin 角色账号也不行）。
- 前端收藏、重命名、删除用的都是 **`BgmPersonalRecord.id`**（接口里叫 `id`），不是 `bgmFileId`。
- `BgmFile.fingerprint*`、`waveform`、`originalBgmFileId`，`BgmPersonalRecord.aiName / aiTags / aiNameStatus / similarStatus / similarSourceId` 都是为原版功能预留的列，目前没有任何代码读写（种子里写了 `aiName`、`aiNameStatus = 1`，纯展示数据）。
- **`usageCount` 永远是 0**：没有任何地方递增它。列表按 `usageCount` 排序等于没排。

## 列表与排序
两个列表共用 `bgmListSchema`，都是 `POST`，请求体：

| 字段 | 说明 |
|---|---|
| `pageNum` / `pageSize` | 1~100000 / 1~100，缺省 1 / 20 |
| `name` | 名称包含，不区分大小写 |
| `keyword` | 名称包含，**或**（全是数字且 < 2,000,000,000 时）记录 ID 相等 |
| `bgmFileId`、`category`（精确）、`userName`（上传人昵称包含）、`uploaderUserId`、`systemOnly` | 对应过滤 |
| `durationRange` | `0-15 / 15-30 / 30-60 / 60-180 / 180-300 / 300+`，秒，左闭右开，`300+` 无上限 |
| `uploadTimeStart` / `uploadTimeEnd` | `yyyy-MM-dd`，北京时间，含当天 |
| `sortField` / `sortOrder` | `duration / usageCount / createTime`（缺省）/ `asc / desc`（缺省） |

| | `POST /api/bgm/list`（个人） | `POST /api/bgm/global/list`（全局） |
|---|---|---|
| 范围 | 本人上传的 **加** 本人收藏的（含系统和他人的），未删除 | 所有未删除的记录，含系统 |
| 收藏置顶 | 是 | 否 |
| 次级排序 | 指定字段，再按 `id` 降序 | 同左 |

要点：
- **为什么收藏要出现在个人列表**：收藏的目的就是把别人的 / 系统的 BGM 放进自己的常用列表。这是接手实现时定的取舍（见 `docs/design/PROGRESS.md` §3），原版分析里两个列表都是收藏置顶，这里全局列表不置顶。
- 实现是**先取全部匹配行（最多 5000）再在内存里排序分页**，因为收藏置顶要和任意排序字段一起处理，BGM 库按百计。超过 5000 行时多出的行不会出现，且取哪 5000 行没有保证（查询没有排序）。`total` 是内存里的行数，最大 5000。
- 响应 `PageResp<BgmItem>`：`duration` 是秒（2 位小数）；`url` 是 `/media/...`；`fileSize` 是数字（库里是 BigInt）；`uploaderName` 是上传时的昵称快照。

## POST /api/bgm/upload
`multipart/form-data`：`file`（必填）、`name`（必填，≤ 100 字）、`category`（可选，≤ 40 字，超出被截断）。

流程：校验是 multipart → 校验扩展名（`mp3 / wav / aac / m4a`，只看文件名）→ 流式写盘并算 md5 → ffprobe → 查 `BgmFile`（md5）→ 有就丢弃新副本复用，没有就建 → **然后才**校验名称 → 查本人是否已有同文件的记录 → 建 `BgmPersonalRecord`。

响应 `BgmUploadResp`：`id`（记录 ID）、`bgmFileId`、`name`、`url`、`duration`（秒）、`category`、`fileHash`、`fileSize`、`format`。

| 条件 | 状态码 | 文案 |
|---|---|---|
| 不是 multipart | 400 | 请用 multipart/form-data 上传文件 |
| `Content-Length` 超过 100MB + 1MB | 413 | 文件超过大小上限 100MB |
| 流式写入时累计超过 100MB | 413 | 文件超过大小上限 100MB（这条由 `saveStream` 抛出，中文在 `message` 里，`statusMessage` 不一定是中文） |
| 没有文件 | 400 | 没有收到文件 |
| 扩展名不在白名单 | 400 | 仅支持 mp3、wav、aac、m4a 格式 |
| ffprobe 读不了（内容不是音频、文件损坏） | 400 | 无法解析媒体文件：（ffprobe 首行错误） |
| ffprobe 成功但没读出时长 | 400 | 音频文件无法解析，请检查文件是否损坏 |
| `name` 为空 | 400 | 请填写 BGM 名称 |
| `name` 超过 100 字 | 400 | BGM 名称不能超过 100 个字符 |
| 本人已有同一文件（未删除） | 400 | 检测到该 BGM 与《原名称》重复，BGM ID：n，可直接使用 |
| 限流 | 429 | 操作过于频繁，请稍后再试 |

- 限流：与替换**共用**桶 `lightedit-bgm-upload`，20 次 / 分钟。
- 「重复」只比对**本人**的记录。上传一个和系统 BGM 内容相同的文件不会被拒，只是共用同一份 `BgmFile`，你多一条自己的记录。
- 名称校验在文件落盘**之后**。名称不合法时文件已经存进 `MediaFile` 和 `BgmFile`（没有回滚），但因为是按 md5 复用的，下次带对名称再传就是命中复用，不会重复占空间。
- 文本字段可能出现在文件之后，所以 `receiveUpload` 等整个请求结束才读字段，`name` 在表单里的位置不影响结果。

## POST /api/bgm/replace/:id
`multipart/form-data`：`file`、`version`（可选但应当传，记录当前版本）、`replaceReason`（可选，≤ 200 字）。只换文件，不改名称、类型、收藏。

| 条件 | 状态码 | 文案 |
|---|---|---|
| 记录不存在或已删 | 404 | BGM 不存在 |
| 不是本人的记录 | 403 | 无权操作该记录 |
| `version` 与当前不一致，或并发里 CAS 没抢到 | 409 | BGM 已被更新，请刷新后重试 |
| 新文件与当前文件相同（md5 一样） | 400 | 新文件与当前 BGM 相同 |
| 本人另一条记录已经用了这个文件 | 400 | 检测到该 BGM 与《…》重复，BGM ID：n，可直接使用 |
| 其余同上传 | | |

- 先验归属再收文件，所以别人的记录不会白传一份文件。但**版本冲突、相同文件、重复这三种拒绝发生在文件已落盘之后**，新 `BgmFile` 会留下（可复用）。
- `version` 不传就不校验版本（直接以读到的版本做 CAS）。写入时 `version + 1`。
- 旧的 `BgmFile` 不删。已经用了旧 BGM 的导出任务不受影响（导出请求里存的是地址）。

## 其他接口
| 接口 | 请求 | 响应 | 规则与错误 |
|---|---|---|---|
| `GET /api/bgm/detail/:id` | — | `BgmItem` | 404 `BGM 不存在`；非管理员只能看**自己的和系统的**，别人的报 403 `无权操作该记录`。注意全局列表里能看到别人的记录，但详情接口不让看 |
| `PUT /api/bgm/rename/:id` | `{ newName, category? }` | `{ ok: true }` | `newName` 去空白后 1~100 字，文案同上传；仅本人（403 `无权操作该记录`）；`category` 传 `""` 清空，不传不动；**不查重名** |
| `DELETE /api/bgm/delete/:id` | — | `{ ok: true }` | 软删（`deletedAt`），仅本人；已删的再删报 404；他人收藏它的 `BgmFavorite` 行保留，但列表不再显示 |
| `POST /api/bgm/favorite/:id` | — | `{ ok: true }` | 幂等；目标记录必须存在且未删，否则 404；**可收藏任何人的记录**，不检查可见性 |
| `DELETE /api/bgm/favorite/:id` | — | `{ ok: true }` | 幂等，没收藏过也成功，也不检查记录是否存在 |

这五个接口都没有限流。路径参数不是正整数时 400「参数 id 不合法」。

## 与原版的差异
- 路径 `/putin/campaign/material/bgm/*` → `/api/bgm/*`，去掉 `R<T>` 包装。
- 没有指纹提取、相似检测、AI 起名、`fileHash` 过滤、全局引用数；`media-workflow` 里的 BGM 内部接口（`extract-fingerprint / probe-duration / select / test-mix`）不需要。
- 个人 / 全局列表语义见上。分页响应是 `{ rows, total }`，不是 `TableDataInfo`。
- 系统 BGM 用 `userId = 1 + isSystem` 表达，原版靠系统用户。
- 详情的权限在原版「非管理员只能看自己的」之上放开了系统 BGM。

## 测试
`scripts/lightedit-api-test.ts` 的 BGM 段：上传、md5 去重（本人拒绝、他人复用）、替换（版本冲突）、重命名、收藏、删除。

## 排查
- 上传 400「仅支持 mp3、wav、aac、m4a 格式」→ 只看文件名扩展名；把非音频文件改名成 mp3 能过这一关，会在后一步被 ffprobe 拒绝（「无法解析媒体文件：…」）。
- 上传 400「检测到该 BGM 与《x》重复」→ 本人已有同 md5 的未删除记录，文案里的 ID 就是那条，直接用它。删除的记录不算重复。
- 上传返回 413 → 超过 100MB（常量，不可配）。
- 个人列表里看不到刚收藏的系统 BGM → 收藏的目标记录已被删除，或请求带了过滤条件（`systemOnly` 之类）。
- 列表顺序和预期不一致 → 个人列表收藏永远在最前面，排序字段只在组内生效。
- 按「使用次数」排序没有效果 → `usageCount` 没有写入方，恒为 0。
- 替换总是 409 → 前端传的 `version` 是旧的；先重新拉列表或详情再替换。
- 全局列表能看到、详情 403 → 设计如此：详情只放开本人和系统。
- 种子 BGM 播放没声音 / 没有 → 种子是 `seed-media` 合成的，FFmpeg 不可用时整个 BGM 种子被跳过，见 [种子数据](seed-data.md)。
