---
title: 个人资产与人物公共资产
type: api
summary: 画布参考素材的两个来源：本人资产库（上传 / 生成成品）与人物公共资产库（剧中角色定妆照）的查询接口和使用方式
files:
  - server/api/recreate/assets.get.ts
  - server/api/recreate/persons.get.ts
apis:
  - GET /api/recreate/assets
  - GET /api/recreate/persons
tables: [PersonalAsset, PersonAsset]
keywords: [个人资产, 人物资产, 人物公共资产库, 资产库, PersonalAsset, PersonAsset, actorCode, 参考素材, 定妆照, closeup, three_view, 资产选择器, RecreateAssetController, 素材库, 上传]
related: [recreate/canvas-model.md, recreate/generate-service.md, recreate/assistant-tools.md, platform/media-storage.md]
owner: 集成
updated: 2026-12-22
---

# 个人资产与人物公共资产

权限：只要求登录。个人资产按 `userId` 隔离，人物公共资产对所有登录用户可见。

## 两类资产
| | 个人资产 `PersonalAsset` | 人物公共资产 `PersonAsset` |
|---|---|---|
| 归属 | 本人（`userId`） | 公共，按短剧（`dramaId`）归类 |
| 内容 | 图片 / 视频，`url` 是 `/media/<key>`（见 [媒体存储](../platform/media-storage.md)），视频有 `cover` 和 `durationSec` | 一个角色一行：`actorCode`（唯一）、`roleName`、`images`（JSON 数组 `[{ imageId, imageType, url }]`，`imageType` 为 `closeup` / `three_view` / `supplement`） |
| 怎么来的 | **只有两条路**：生成成功的结果自动入库（`source = generated`，见 [生成服务](generate-service.md)），以及种子数据 | 只有种子数据 |
| 怎么用 | 画布「加素材」选择器；操作 `material.create.assetIds`、`material.addResources.assetIds`；助手工具 `list_personal_assets` | 操作 `material.addResources.personActorCodes`；助手工具 `search_person_assets` |

**没有上传、改名、删除个人资产的接口，页面也没有入口**（原版有 `RecreateAssetController`：登记、改名、删除、列表，并有对象存储的临时凭证）。想让用户自己的图片进画布，目前没有路径：`/api/media/upload` 能存文件，但没有把它登记成 `PersonalAsset` 的接口。`PersonAsset` 同样没有维护接口。

## GET /api/recreate/assets
- 查询：`type`（`image` / `video`，其它值忽略）、`limit`（默认 60，上限 200，非数字按 60）。
- 响应：本人的 `PersonalAsset` 数组，按 `createdAt` 倒序，是整行：`id / userId / type / name / url / cover / durationSec / source / createdAt`。
- 无分页、无搜索。项目页的选择器直接调用且不带参数，所以**只能选到最近 60 个**；轻加工素材面板也用这个接口（`app/composables/light-edit/mock-api.ts`），同样受限。

## GET /api/recreate/persons
- 查询：`keyword`（trim 后按 `roleName` 包含匹配，区分大小写）、`dramaCode`（按短剧编码过滤）。
- 响应：`PersonAsset` 数组（含 `images`）+ `drama: { code, name }`，最多 50 条，无排序。
- **页面没有调用这个接口**。人物资产目前只能通过助手（工具直接查库）或直接发 `material.addResources` 操作加入画布。

## 加入画布时发生了什么
- 个人资产：校验 `assetIds` 全部属于本人（否则 400 `部分个人资产不存在或不属于你`），把 `url / cover / name / type / assetId` **复制**成画布里的参考素材（新 ID `res_…`）。之后资产被改动不影响画布；画布节点被删也不影响资产。
- 人物资产：取 `images` 里 `imageType = closeup` 的一张，没有就取第一张，生成一个图片类参考素材，名称 `<角色名>（人物）`，并带 `person: { actorCode, roleName }`。**不存在的 `actorCode` 会被静默丢弃**，不报错。
- 一个素材组最多 9 个参考素材（含两类来源）。同一资产可以重复加，不去重。
- 用作视频生成参考时，只检查素材组里“有没有参考素材”，不区分类型，见 [生成服务](generate-service.md)。

## 数据
| 表 | 读 / 写 | 说明 |
|---|---|---|
| `PersonalAsset` | 读（这里）/ 写（生成服务） | 种子里 `designer` 有 8 个（6 张图片 + 2 个视频），`designer2` 有 1 个用于越权测试 |
| `PersonAsset` | 读 | 种子里 5 个角色，分属两部短剧 |

## 排查
- 选择器里看不到刚生成的成品 → 选择器的数据在页面加载时取一次，之后每次画布版本变化会刷新；成品入库要等 worker 完成，稍等或刷新页面。
- 选择器里没有更早的资产 → 只取最近 60 个。
- 加人物资产后画布上没出现 → `actorCode` 拼错被丢弃；到 `GET /api/recreate/persons?keyword=` 确认编码。
- 图片裂开 → `url` 指向 `/mock-media/*.svg`（FFmpeg 不可用时的占位）或 `/media/...` 文件丢失，见 [媒体存储](../platform/media-storage.md) 的排查。
