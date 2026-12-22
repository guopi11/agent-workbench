---
title: 语言与产品线字典
type: api
summary: 语言字典与产品线字典两个只读接口，供确认入库、字幕识别、前贴库表单的下拉使用
files:
  - server/api/languages.get.ts
  - server/api/product-lines.get.ts
apis:
  - GET /api/languages
  - GET /api/product-lines
tables: [Language, ProductLine]
env: []
keywords: [语言, 语言字典, 产品线, 字典, appId, confirmSelectable, nameToken, dramacove, dramadrop, dramarush, shortmax, vibeshort, Language, ProductLine, 下拉]
related: [lightedit/export-tasks.md, lightedit/shared-contract.md, lightedit/seed-data.md, lightedit/subtitle-recognition.md]
owner: S1
updated: 2026-12-22
---

# 语言与产品线字典

两个接口都只要求**登录**，不要求轻加工权限码 `putin:recreate:lightedit`：前贴库表单、保存到前贴库弹窗也在用语言字典（`PatchFormModal.vue`、`SaveToLibraryModal.vue`），这些页面的用户不一定有轻加工权限。没有限流，没有分页，没有缓存头。

## GET /api/languages
响应 `LanguageItem[]`：

| 字段 | 来源列 | 说明 |
|---|---|---|
| `languageCode` | `Language.code` | 主键，如 `en`、`zh` |
| `languageName` | `Language.name` | 中文名，如「英语」 |
| `nameEn` | `Language.nameEn` | 英文名，可空 |

只返回 `enabled = true` 的，按 `sort` 升序再按 `code` 升序。`asrCode`（whisper 语种码）和 `sort`、`enabled` 不返回。

种子里的 12 种（`prisma/seed-data.ts` 的 `LANGUAGES`）：`en` 英语、`zh` 中文、`es`、`pt`、`id`、`th`、`vi`、`ja`、`ko`、`fr`、`de`、`ar`。

## GET /api/product-lines
响应 `ProductLineItem[]`：`appId`、`code`、`name`、`confirmSelectable`、`nameToken`。只返回 `enabled = true` 的，按 `sort` 升序再按 `appId` 升序。

**接口返回的是全部启用的产品线，包括 `confirmSelectable = false` 的**。确认入库下拉要由前端再过滤 `confirmSelectable`；后端在 `confirm` 时也会拒绝不可选的，所以前端漏过滤的后果是用户选了之后收到 400「产品线不支持: dramarush」。

种子值来自 `shared/lightedit.ts` 的 `PRODUCT_LINES`（`seed.ts` 直接用它建表，`sort` = 下标 + 1）：

| appId | code | 名称 | 确认入库可选 | 素材名 token |
|---|---|---|---|---|
| 1 | `shortmax` | ShortMax | 是 | — |
| 3 | `dramarush` | DramaRush | **否** | — |
| 4 | `dramadrop` | H5 | 是 | — |
| 7 | `vibeshort` | VibeShort | 是 | `vbsf` |
| 16 | `storyreel` | StoryReel | 是 | `srsf` |
| 17 | `blinkdrama` | BlinkDrama | 是 | `bdsf` |
| 18 | `dramaticreel` | DramaticReel | 是 | — |
| 34 | `dramacove` | DramaCove | 是 | — |
| 42 | `dramabloom` | DramaBloom | 是 | — |
| 43 | `shortelle` | Shortelle | 是 | — |
| 44 | `dramaciel` | DramaCiel | 是 | — |

## 谁在用、怎么用
| 使用方 | 用法 |
|---|---|
| 确认入库（[导出任务](export-tasks.md)） | `productLines` 里每个 code 必须在 `ProductLine` 里且 `enabled` 且 `confirmSelectable`；`languageCode` 必须在 `Language` 里；列表行的 `languageName` 由 `Language` 翻译 |
| 字幕识别 | 提交时的 `language` **不校验**是否在 `Language` 里；`Language.asrCode` 留给真实 ASR，目前没有代码用 |
| 前贴库、保存到前贴库 | 只用语言字典的下拉 |

## 容易踩的点
- **`dramacove` 入库后变成 `dramadrop`**。下拉里同时有 DramaCove 和 H5（`dramadrop`），选 DramaCove 确认后 `Material.productLines` 和 `ExportTask.productLines` 里存的是 `dramadrop`；两个都选则合并成一个 `dramadrop`。映射表 `PRODUCT_LINE_ALIAS` 在共享契约里，后端只在入库时用它，字典接口不体现。
- `nameToken` 后端没有使用。默认素材名里的 `srsf-own` 是写死的，不会按所选产品线换成 `vbsf` 等。
- 字典存在数据库而不是代码里，但种子和契约常量是同一份数据的两个副本：改了 `shared/lightedit.ts` 的 `PRODUCT_LINES` 不会自动同步数据库，要重新 seed（`seed.ts` 会清空重建）或手动改表。没有后台管理界面，也没有写接口。
- `Language.code` 是 `varchar(16)` 主键，而 `Drama.language` 是自由字符串。剧的语言不在 `Language` 表里时，默认素材名照用剧的语言，但确认入库如果沿用剧语言（没传 `languageCode`）不会校验它在不在字典里。

## 排查
- 下拉是空的 → 种子没跑（两张表都由 `seed.ts` 建，不依赖 FFmpeg），或全部 `enabled = false`。
- 确认入库报「产品线不支持: x」→ x 不在表里、被停用、或 `confirmSelectable = false`；注意 x 是映射之后的 code（选 `dramacove` 而 `dramadrop` 被停用时，报的是 `dramadrop`）。
- 确认入库报「语言不支持: x」→ 前端传的 `languageCode` 不在 `Language` 表里；不传则用剧语言，不报这个错。
- 前贴库页面语言下拉请求 401 → 没登录；这两个接口不要权限码，只要登录。
- 列表里的 `languageName` 为空 → 任务还没入库（`languageCode` 为空），或语言被删除。
