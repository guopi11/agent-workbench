---
title: 字体模板与字体收藏
type: module
summary: 个人字体样式模板（含系统模板）的分页、详情、保存、软删，以及字体收藏，共 7 个接口
files:
  - server/lightedit/font-service.ts
  - server/api/font-template/
  - server/api/font-favorite/
apis:
  - POST /api/font-template/page
  - GET /api/font-template/:
  - POST /api/font-template/save
  - DELETE /api/font-template/:
  - POST /api/font-favorite/favorite
  - DELETE /api/font-favorite/favorite
  - GET /api/font-favorite/favorite/list
tables: [FontTemplate, FontFavorite]
env: []
keywords: [字体模板, 文字样式, 个人模板, 系统模板, 字体收藏, 花字, fontStyleJson, PersonalTemplateStyle, /putin/highlight/fontTemplate, /putin/highlight/fontFavorite, HighlightFontTemplateController, HighlightFontFavoriteController, fontFile]
related: [lightedit/shared-contract.md, lightedit/seed-data.md, lightedit/backend-common.md]
owner: S1
updated: 2026-12-22
---

# 字体模板与字体收藏

权限码 `putin:recreate:lightedit`（管理员绕过）。

## 职责与边界
- 剪辑器文字面板里的「个人模板」：用户把一套文字样式存下来，之后一键套用。再加上「字体收藏」：把喜欢的字体标识放进常用列表。
- **后端不解析样式**。`fontStyleJson` 是前端 `JSON.stringify(PersonalTemplateStyle)` 的结果（类型见 [共享契约](shared-contract.md)），后端只校验它是合法 JSON，查重按字符串比较。要加样式字段只改前端即可，不用动后端和表。
- 字体收藏只存 `fontFile` 字符串，不校验它是不是内置字体（`BUILTIN_FONTS`）或某个真实文件。

## 系统模板与权限规则
`FontTemplate.createById = 1`（admin 账号的 id）的模板就是系统模板，没有单独的标记列。

| 操作 | 本人模板 | 系统模板 | 他人模板 |
|---|---|---|---|
| 列表 / 详情可见 | 是 | 是 | 否（详情 403） |
| 保存（带 `id` 更新） | 可以 | 非 admin 账号 403 | 403 |
| 删除 | 可以 | **任何人都不行，包括 admin** | 403 |

- 用 admin 账号（id 1）保存的新模板**自动成为系统模板**，所有人可见，之后连 admin 也删不掉（只能带 `id` 继续改）。想要「admin 的私人模板」做不到。
- 删除是软删（`deletedAt`），名称和样式的查重只比较未删除的记录，所以删掉之后可以用同名重建。
- 两处错误文案和场景对不上，前端要照字面展示时注意：非 admin 更新系统模板返回「系统模板不可删除」；删除他人模板、查看他人模板返回「无权查看他人的模板」。

## 接口

### POST /api/font-template/page
请求：`pageNum`（缺省 1）、`pageSize`（1~100，缺省 20）、`templateName`（可选，不区分大小写的包含匹配）。响应 `PageResp<FontTemplateItem>`。

- 范围：本人 + 系统模板，未删除。
- 排序：`createById` 升序（系统的 id 最小所以排最前，实际上就是「系统在前」）→ `createdAt` 降序 → `id` 降序。
- `isSystem` = 创建人是 1；`canDelete` = 非系统且是本人。

### GET /api/font-template/:id
响应 `FontTemplateItem`。404「模板不存在」（含已删除）；他人的 403「无权查看他人的模板」。

### POST /api/font-template/save
请求：`{ id?, templateName, fontStyleJson }`。响应 `{ id }`。限流 60 次 / 分钟（桶 `lightedit-font-save`）。

| 条件 | 状态码 | 文案 |
|---|---|---|
| `templateName` 去空白后为空 | 400 | 请输入模板名称 |
| 超过 100 字 | 400 | 模板名称不能超过 100 个字符 |
| `fontStyleJson` 少于 2 个字符 | 400 | 样式不能为空 |
| 超过 200,000 字符 | 400 | 样式数据过大 |
| 不是合法 JSON（`JSON.parse` 失败） | 400 | 样式数据不是合法的 JSON |
| 本人另一个未删除模板同名 | 400 | 已存在同名模板，请修改模板名称 |
| 本人另一个未删除模板样式字符串完全相同 | 400 | 已存在相同样式的模板，请勿重复保存 |
| 带 `id` 但模板不存在 / 已删 | 404 | 模板不存在 |
| 带 `id` 但不是本人的 | 403 | 系统模板为「系统模板不可删除」，他人为「无权查看他人的模板」 |

- 查重只在**本人的**模板里做，不和系统模板比；更新时排除自己，所以不改名保存同一个模板不会报重名。
- 样式比较是**字符串**比较：键顺序、空格不同就算不同样式。前端每次都应该用同样的方式序列化。
- 查重和写入不是原子的，没有唯一索引，同一用户并发保存同名模板有可能都成功。

### DELETE /api/font-template/:id
响应 `{ ok: true }`。404「模板不存在」；系统模板 403「系统模板不可删除」；他人 403「无权查看他人的模板」。

### POST / DELETE /api/font-favorite/favorite
请求体 `{ fontFile }`，`fontFile` 必须匹配 `^[A-Za-z0-9_-]{1,128}$`，否则 400「字体标识不合法」；`fontFile` 缺失或不是字符串时是 zod 的英文类型错误。响应 `{ ok: true }`。

- 两个方法都幂等：重复收藏不报错（`upsert`），取消没收藏过的也成功。
- **DELETE 带请求体**。有些代理、CDN 或客户端会丢掉 DELETE 的 body，那样会得到 400，后端没有备用的 query 写法。
- 没有限流。

### GET /api/font-favorite/favorite/list
响应 `FontFavoriteItem[]`：`{ fontFile, createTime }`，收藏时间倒序，不分页。

## 数据
| 表 | 读 / 写 | 说明 |
|---|---|---|
| `FontTemplate` | 读写 | `createBy` 是昵称快照；索引 `(createById, deletedAt)` |
| `FontFavorite` | 读写 | `(userId, fontFile)` 唯一 |

## 与原版的差异
- 路径 `/putin/highlight/fontTemplate`、`/putin/highlight/fontFavorite` → `/api/font-template/*`、`/api/font-favorite/*`。校验规则、文案与原版分析一致。
- 分页响应 `{ rows, total }`；原版是 `TableDataInfo`。

## 测试
`scripts/lightedit-api-test.ts` 的字体段：系统模板可见、同名、同样式、权限、收藏幂等。

## 排查
- 保存报「已存在相同样式的模板」但用户觉得不一样 → 样式字符串完全一致才会报；看是不是前端把没改动的样式又存了一次。
- 看不到系统模板 → 种子没跑，或系统模板的 `createById` 不是 1（在别的库里 admin 的 id 不是 1）。系统模板的判定写死 1。
- 删除不了自己刚建的模板 → 用的是 admin 账号（id 1）建的，它是系统模板。
- 取消收藏返回 400 → 请求没带 body，DELETE 的 body 被中间层丢了。
- 收藏列表里有已经不存在的字体 → 后端不校验 `fontFile`，前端要自己过滤。
- 模板套用后样式缺字段 → 老模板是旧版本前端存的，后端没有迁移；让前端读取时补缺省值。
