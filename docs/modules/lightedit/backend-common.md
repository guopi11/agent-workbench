---
title: 轻加工后端公共工具
type: util
summary: 轻加工后端共用的权限与校验封装、multipart 上传接收、业务时区与编号工具、媒体地址解析与 SSRF 过滤、调试素材
files:
  - server/lightedit/http.ts
  - server/lightedit/multipart.ts
  - server/lightedit/util.ts
  - server/lightedit/media-src.ts
  - server/lightedit/dev-assets.ts
tables: []
env: [LIGHTEDIT_ALLOW_PRIVATE_URLS]
keywords: [公共工具, 权限, requireLightedit, 可见范围, visibleCreatorIds, multipart, busboy, 上传, SSRF, 内网地址, 业务时区, 北京时间, taskNo, resolveSource, probeSource, downloadTo, 文字PNG, parseBody, fail]
related: [lightedit/export-tasks.md, lightedit/bgm.md, lightedit/render-pipeline.md, platform/media-storage.md]
owner: S1
updated: 2026-12-22
---

# 轻加工后端公共工具

## 职责与边界
被 `server/lightedit/*` 的各个服务和 `server/api` 下的轻加工接口共用的小零件。不含业务规则。

## 文件地图
| 文件 | 职责 | 依赖方式 |
|---|---|---|
| `http.ts` | 权限码、`fail()`、请求体 / 查询参数的 zod 解析、`visibleCreatorIds` | 用 Nitro 自动导入（`requireUser`、`readBody`、`prisma`…），只能在服务端运行 |
| `multipart.ts` | 用 busboy 接收「一个文件 + 若干文本字段」的上传，`discardMedia` | 同上 |
| `util.ts` | 时区、编号、md5、百分比解析、URL 判断、环境变量读取 | **显式 import，不依赖自动导入**，种子和测试脚本能直接用 |
| `media-src.ts` | 媒体地址 → 本地文件 / 远程地址，带缓存的 ffprobe，下载 | 显式 import |
| `dev-assets.ts` | 生成带透明通道的文字 PNG，模拟前端烘焙结果 | 显式 import，只给种子 / 脚本用 |

## http.ts
- 权限码 `LIGHTEDIT_PERM = 'putin:recreate:lightedit'`；`requireLightedit(event)` 就是 `requireUser(event, 该码)`。管理员（`role = admin` 或权限含 `*`）绕过。**字典接口（语言、产品线）不用它，只要登录**。
- `fail(status, message)`：抛 `createError`，`message` 作为 `statusMessage`，前端 `errorText()` 展示。返回类型是 `never`，可以写在表达式位置。
- 解析：`parseBody / parseQuery / parseWith`。zod 校验失败取**第一条**问题，问题文案含中文就原样返回，否则 `参数不合法：路径（英文原因）`（逻辑在 `export-schema.ts` 的 `zodMessage`）。请求体读取失败是 400「请求体不是合法的 JSON」；**空请求体按 `{}` 处理**，所以全部字段可选的 POST 接口不带 body 也能调用。
- `POST /api/recreate/export/create` 没用 `parseBody`，而是读原始 body 交给服务层自己 `safeParse`，因为它还要在校验之前做幂等检查。
- `visibleCreatorIds(user)`：管理员返回 `null`（不限）；没有 `groupId` 返回 `[自己]`；否则同组所有用户 id（现查 `User`）。用法与限制见 [导出任务](export-tasks.md)。

## multipart.ts
只给 BGM 上传 / 替换用（[BGM 库](bgm.md)）。`receiveUpload(event, { exts, badExtMessage, maxBytes, source, ownerId })` 返回 `{ media, fields }`。

行为细节：
- 要求 `Content-Type` 是 `multipart/form-data`，否则 400「请用 multipart/form-data 上传文件」。`Content-Length` 超过 `maxBytes + 1MB` 在读流之前就 413「文件超过大小上限 NMB」。
- busboy 限制：1 个文件、20 个字段、每个字段 ≤ 8KB、文件 `maxBytes + 1`（多出的 1 字节让 `saveStream` 能检测到超限）。只处理**第一个**文件，后面的文件被丢弃。文件名按 UTF-8 解码，路径分隔符换成 `_`，只留最后 200 个字符。
- 扩展名按文件名判断，**在写盘前**；不合格时丢弃该文件流并报 `badExtMessage`。内容是否真的是音频要等 `saveStream` 里的 ffprobe。
- 文本字段可能在文件之后到达，所以字段在整个请求结束（busboy `close`）后一起交出，调用方不用关心顺序。
- 错误映射：带 `statusCode` 的错误原样抛出（如 413）；其他错误（ffprobe 失败等）变成 400，文案取错误首行；busboy 自身错误是 400「上传解析失败：…」；没有文件是 400「没有收到文件」。
- 不能在调用 `receiveUpload` 之前读过请求体，它直接 `pipe` 原始请求流。
- `discardMedia({ id, storageKey })`：删 `MediaFile` 行和磁盘文件，任何失败都忽略。BGM 用它丢弃重复文件的新副本。

## util.ts
- **业务时区固定北京时间**（`BIZ_TZ_OFFSET_MIN = 480`）：`bizParts`、`bizDay(offset)`、`bizDayStart('yyyy-MM-dd')`（该日北京时间 0 点对应的 UTC `Date`）。素材名里的 `MMdd`、任务号、列表的日期筛选、已投放素材窗口都靠它。与「数据库时间列是不带时区的 UTC、时间由应用传入」配合使用，不要在 raw SQL 里写 `now()`。
- 编号：导出任务号 `EXP` + 14 位北京时间 + 4 位 `[A-Z0-9]` 随机；字幕任务号 `SR` + 14 位 + 8 位十六进制。随机取自 `randomBytes`。
- `parsePercent('50.00%' | '50' | 50)` → 数字，不能解析返回 `NaN`；`round`、`clamp`、`md5`、`stripQuery`、`isUniqueViolation`（Prisma `P2002`）、`envInt`（读整数环境变量并夹范围，空串或非数字返回默认值，会四舍五入）。
- `isAllowedExternalUrl(url)`：外链最小 SSRF 过滤。

### 外链过滤（SSRF）规则
| 拒绝 | 说明 |
|---|---|
| 不是 `http(s)://` | |
| 主机名 `localhost`、`*.localhost`、`*.local`、`*.internal` | |
| IPv4 字面量：`10/8`、`127/8`、`0/8`、`169.254/16`、`172.16/12`、`192.168/16`、`100.64/10` | |
| IPv6 字面量：`::1`、`::`、`fc…`、`fd…`、`fe80…`、`::ffff:…` | |

局限：**只看 URL 字面量，不做 DNS 解析**。解析到内网地址的普通域名能通过；`downloadTo` 默认跟随重定向，重定向到内网也不会拦；ffmpeg 直接读远程地址也不经过这层。设 `LIGHTEDIT_ALLOW_PRIVATE_URLS=true` 完全放行（内网部署、调试用）。本站 `/media/...` 地址在此之前已经按本地文件处理，不受影响。

## media-src.ts
- `resolveSource(url)`：返回 `{ kind: 'local' | 'remote', url, path }` 或 `null`。本站媒体（`resolveMediaPath` 能还原的）文件**必须存在**，否则 `null`；以 `/media/` 开头但还原不了也是 `null`；其余走外链过滤。所以「地址无效或文件不存在」是同一个 `null`，调用方没法区分。
- `isAcceptableUrl(url)`：只看格式（`/media/` 开头或 `http(s)://` 开头），不查文件、不过滤内网。创建任务时先用它再用 `resolveSource`。
- `probeSource(src)`：ffprobe，进程内缓存 **10 分钟**、最多 500 条，key 是本地路径或外链 URL；失败的不缓存。本地超时 30 秒、不重试；外链超时 20 秒、重试 2 次（间隔 1 秒、2 秒）。缓存意味着同一路径的文件在 10 分钟内被原地替换，时长还是旧的；本站文件名带 uuid，一般不会被替换。
- `remoteInputArgs(src)`：外链输入的 ffmpeg 参数（20 秒读超时，断线重连，最多等 5 秒），本地返回空。
- `downloadTo(url, dest, maxBytes = 200MB)`：每次尝试 30 秒超时，最多 3 次（间隔 1、2、4 秒），先看 `Content-Length` 再在流里计数，失败删半成品文件。渲染里图片限 50MB。

## dev-assets.ts
`renderTextPng(outPath, { text, width, height, boxColor, fontColor, fontSize })`：用 ffmpeg 的 `drawbox` + `drawtext` 画一张透明底、带色块和文字的 PNG，**模拟前端烘焙出来的文字图**，让渲染管线在没有前端的情况下也能测叠加和动画。目前只有 `scripts/lightedit-render-try.ts` 用它。它依赖 `fontFile()` 找到系统中文字体，找不到字体时 `drawtext` 会失败。

## 数据
不直接拥有表。`visibleCreatorIds` 读 `User`，`discardMedia` 删 `MediaFile`。

## 排查
- 接口返回 403「缺少权限：putin:recreate:lightedit」→ 账号没有该权限码。种子里 `designer`、`designer2` 有，`ops` 没有。
- 400「请求体不是合法的 JSON」→ 请求头或 body 有问题；GET 接口不会走这里。
- 上传报「没有收到文件」→ 表单字段名不重要（busboy 取第一个文件），但必须是 `multipart/form-data` 且带了文件；经过代理被改写 `Content-Type` 也会这样。
- 外链图片 / 音频报「地址无效或文件不存在」→ 外链是 localhost / 内网 IP，设 `LIGHTEDIT_ALLOW_PRIVATE_URLS=true` 再试；或本站文件被删。
- 同一个文件刚被替换，时长 / 尺寸还是旧值 → `probeSource` 的 10 分钟进程内缓存；重启服务或等过期。
- `util.ts` 里的日期和预期差 8 小时 → 有地方用了服务器本地时区或数据库 `now()`，应改用 `bizDay` / `bizParts`。
- `renderTextPng` 报字体错误 → 本机没有 `fontFile()` 能找到的中文字体，设 `MEDIA_FONT_FILE`。
