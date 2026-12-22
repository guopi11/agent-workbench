---
title: 来源素材接口
type: module
summary: 剪辑器素材面板的三个数据源：来源剧正片、已投放素材（近 7 天消耗榜）、画布上已完成的 AI 视频
files:
  - server/lightedit/sources.ts
  - server/api/recreate/light-edit/
apis:
  - GET /api/recreate/light-edit/source-episodes
  - GET /api/recreate/light-edit/placed-materials
  - GET /api/recreate/light-edit/project-videos
tables: []
env: []
keywords: [来源素材, 素材面板, 正片, 来源剧, 已投放素材, 消耗, 近7天, 排名, 画布视频, AI 视频, 导出到轻加工, source-episodes, placed-materials, project-videos, hookEpisode, 付费卡点]
related: [lightedit/shared-contract.md, lightedit/export-tasks.md, lightedit/seed-data.md, lightedit/backend-common.md]
owner: S1
updated: 2026-12-22
---

# 来源素材接口

权限码 `putin:recreate:lightedit`（管理员绕过）。三个接口都是 `GET`，没有限流，对应剪辑器素材面板的三个页签：「正片」「已投放素材」「AI 视频」。设计文档 §5.2 把它们标为新接口：原版前端是分别调投放系统和来源剧接口再自己拼，这里合成三个后端接口。

## 职责与边界
- 只读。给前端提供可以拖进时间线的视频：地址、时长、封面、宽高。
- 响应里的 `videoUrl` 就是导出请求 `segmentRanges[].videoUrl` 要用的地址，导出时后端会校验它可读、不超出时长（见 [导出任务](export-tasks.md)）。
- 类型 `SourceEpisodesResp / PlacedMaterialsResp / ProjectVideosResp` 在 [共享契约](shared-contract.md)。

## 怎么确定是哪部剧
前两个接口接受 `?projectId=` 或 `?shortPlayCode=`（`sourceQuerySchema`，`projectId` 用 `z.coerce`，所以字符串数字也行；`shortPlayCode` 1~40 字符）。两个都没给，400「请提供 projectId 或 shortPlayCode」。**两个都给时只看 `projectId`**。

| 方式 | 校验 | 错误 |
|---|---|---|
| `projectId` | 必须是**本人**的项目且关联了剧目 | 404「项目不存在或不是本人创建」；400「项目未关联短剧」 |
| `shortPlayCode` | 只要剧存在（`Drama.code`），**不做任何归属或可见性检查** | 404「短剧不存在」 |

用 `shortPlayCode` 时任何有轻加工权限的用户都能看到任何剧的正片列表和投放榜。投放榜里的消耗是业务数据，要收紧权限时从这里改。

## GET /api/recreate/light-edit/source-episodes
响应 `SourceEpisodesResp`：`shortPlayCode`、`shortPlayName`、`totalEpisodes`、`hookEpisode`、`episodes[]`（`episodeNum / videoUrl / duration / coverUrl / width / height`），按集号升序。

- `totalEpisodes` 取 `Drama.episodes`（剧的总集数），**不是 `episodes.length`**。数据库里只有真正有视频文件的集（种子里 860282、861010 各 6 集），其余集没有行，前端不要用总集数去循环取集。
- `hookEpisode` 是付费卡点集（`Drama.hookEpisode`），没有为 `null`。
- `duration` 单位是秒（2 位小数），库里是毫秒 `durationMs`；为 0 / 空时字段缺省。

## GET /api/recreate/light-edit/placed-materials
响应 `PlacedMaterialsResp`：`shortPlayCode`、`startDate`、`endDate`、`items[]`。

窗口与排名规则：
- 取本剧**近 7 天**（`LIGHTEDIT_LIMITS.placedQuery.days`）的 `MaterialDailyReport.spend` 合计，按消耗降序，同消耗按素材 id 升序，最多 **50** 条；前 **20** 条 `rank` 为 1~20，其余为 0。
- 只含 `Material.videoUrl` 不为空且未软删的素材。二创入库的素材（`source = 'recreate'`）只要有日报消耗也会出现。
- **窗口终点是今天（北京时间）；如果这部剧最新的日报日期比今天旧，终点改成日报最新日期**，起点 = 终点 − 6 天。种子数据的日报是历史数据，不这样处理的话榜永远是空的。真实环境日报按日更新时终点就是今天。实际用的窗口通过响应里的 `startDate / endDate` 告诉前端。
- `statDate` 是 `date` 列，SQL 里按「日期字符串转 `::date`」比较，不涉及时区换算；起点终点的日期字符串用北京时间算。
- SQL 用 Prisma 的 `$queryRaw` 模板，值全部是参数。

`items[]` 字段：`key = placed-<id>`、`materialId`、`materialCode`、`appId`（`appIds[0]`，可空）、`name`、`shortName`（名字按 `_` 切后的最后一段）、`channel`、`spend`（美元，2 位小数）、`rank`、`videoUrl`、`duration`（秒，优先 `durationMs`，否则 `durationSec`，都没有为 0）、`coverUrl`、`width`、`height`。前端「已投放素材默认截取前 60 秒」的口径在契约常量 `placedDefaultMaxSec`，后端不处理。

## GET /api/recreate/light-edit/project-videos
`?projectId=` 必填（正整数，否则 400「参数 projectId 不合法」），项目必须是本人的（404「项目不存在或不是本人创建」）。

读 `RecreateProject.canvas.production`，按画布顺序收集**已完成**的视频结果（`nextGenerateVideos[]` 里 `status = 'succeeded'` 且有 `url`）：
1. 各文案节点（`copies[]`）下的素材组，依次；
2. 最后是没有连线的素材组（`unboundMaterials`）。

同一个地址只出现一次（先到先得）。每项：`key = project-<节点 id>`、`nodeId`、`videoUrl`、`cover`、`duration`、`name`（节点 `label`，没有则「AI 视频 N」，N 从 1 起）、`copyText`（所属文案内容，没有连线的为空）、`width`、`height`。

- 时长和宽高来自 `MediaFile`（`findMedia(url)`）。地址不是本站媒体、或者 `MediaFile` 里没有时，这三个字段缺省，前端要在加载后用 `<video>` 的元数据补，导出时后端会在创建任务时用 ffprobe 再校验。
- 项目没有画布或画布里没有 `production`，返回 `items: []`，不是错误。
- 每个视频一次 `findMedia`，串行执行；画布上视频很多时响应会变慢。画布上限见 `shared/canvas.ts` 的 `CANVAS_LIMITS`（文案 5、素材组数有限），实际不会很多。

## 数据
本模块不拥有表，读：

| 表 | 用途 |
|---|---|
| `RecreateProject` | 归属校验、取剧目、读画布 JSON |
| `Drama` | 剧编码、名称、总集数、付费卡点集 |
| `DramaEpisode` | 正片 |
| `Material`、`MaterialDailyReport` | 已投放素材与消耗 |
| `MediaFile` | 画布视频的时长宽高 |

## 与原版的差异
原版前端（`docs/analysis/lightedit-frontend.md` §4）的取数方式：
- 已投放素材：`fetchGetCampaignList` 取本剧近 7 天、汇总粒度、按 `spend` 降序 50 条，前端再过滤汇总行、图片素材（`materialType = 20` 或名称含 `_tp`）、没有素材 ID 的行，取前 20 标名次；列表没给地址时再按素材 ID 补查一次视频地址。这里由 `Material` + `MaterialDailyReport` 直接聚合：没有「汇总行」概念，图片素材因为没有 `videoUrl` 自然被排除（名称含 `_tp` 但有视频的不会被过滤），地址在列表里一次给全。排名口径与原版一致，常量在 `LIGHTEDIT_LIMITS.placedQuery`。
- 正片：原版 `source-play/episodes?shortPlayCode=` 返回来源剧，来源剧的 code 可能和本剧不同（优先同 code，否则取第一条），卡点集另调 `queryDrama`。这里直接取本剧自己的 `DramaEpisode`，没有「来源剧与本剧不同」的情况，卡点集合并在同一响应里。
- AI 视频：原版在前端从画布节点里挑 `status === 'done'` 且是 http(s) 地址的结果；这里由后端读画布 JSON，判断条件是 `status === 'succeeded'` 且有地址（本站 `/media/...` 地址也算）。

## 测试
`scripts/lightedit-api-test.ts` 的来源素材段：正片列表、已投放榜（排序、`rank`）、画布视频、权限与参数校验。

## 排查
- 已投放素材为空 → 这部剧没有带 `videoUrl` 的、在窗口内有日报的素材。种子里只有有消耗的头部素材有视频（860282、861010 各 4 条，其余 11 部剧各 1 条）；FFmpeg 不可用时种子不生成视频。
- 已投放素材的日期窗口不是「最近 7 天」→ 日报最新日期早于今天，窗口退到了日报最新日期，看响应里的 `startDate / endDate`。
- 榜里缺少某个素材 → 它的 `videoUrl` 为空，或被软删，或窗口内没有日报。
- 正片只有 6 集但剧有几十集 → 种子只造了 6 集；`totalEpisodes` 是剧的总集数，两者本来就不等。
- 「AI 视频」页签为空 → 画布上没有 `status = 'succeeded'` 的视频结果；生成中、失败的不会出现。
- 404「项目不存在或不是本人创建」→ 项目不是当前登录用户的；查别人项目要改用 `shortPlayCode`（只对前两个接口有效）。
