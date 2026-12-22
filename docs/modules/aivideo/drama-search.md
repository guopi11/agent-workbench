---
title: 剧目搜索与正片来源（素材二创）
type: module
summary: 按剧编码 / 剧名搜索剧目并带出内容理解，按剧目返回各集正片地址；给前贴文案的「短剧信息」和解说的「正片来源」用
files:
  - server/aivideo/drama-search.ts
  - server/api/ai-video/dramas/
apis:
  - GET /api/ai-video/dramas/search
  - POST /api/ai-video/dramas/episode-sources
tables: [Drama, DramaEpisode, Material]
keywords: [剧目搜索, 剧目, 剧编码, dramaId, 内容理解, 正片来源, episode-sources, 短剧信息, aiAnalysis, DramaSearchItem, cmsLabels]
related: [aivideo/overview.md, aivideo/capabilities.md, aivideo/ui-material-recreation.md, lightedit/source-materials.md]
owner: S3
updated: 2026-12-22
---

# 剧目搜索与正片来源

原版从本地 CMS 库搜剧、从 media-workflow 取「内容理解」。新项目没有这两个系统，数据来自 `Drama`（剧）、`Material.aiAnalysis`（素材的 AI 分析）和 `DramaEpisode`（正片）。

## 搜索 `GET /api/ai-video/dramas/search`
- query：`q`（≤ 100 字，空 = 最近上线的前 20 部）、`quick`（`true` 只返回 `{ dramaId, title }`，给下拉候选用）。
- 匹配 `Drama` 的 `code` / `name` / `nameEn` / `ipName` / `genre`（忽略大小写，包含匹配），按上线日期倒序最多 20 条。
- 完整模式额外取内容理解：每部剧取**第一条有 AI 分析的素材**的 `aiAnalysis` 放进 `understanding.drama_features`，`overall_summary` 用剧梗概。前端 `formatDramaInfo()` 把它拼成多行文本填进「短剧信息」，用户可继续改。
- **`dramaId` 一律是剧编码 `Drama.code`**，不是数据库 id。前端、`episode-sources` 的入参都用它。

## 正片来源 `POST /api/ai-video/dramas/episode-sources`
- body：剧编码数组，**最多 5 个**（每个 ≤ 40 字符）；query `includeAllSources=true` 时每集多带 `cdnMp4Url` 等字段（本站只有一个地址，其余为 null）。
- 返回每部剧 `{ shortPlayCode, shortPlayId, languageCode, totalEpisodes, episodes: [{ episodeNum, url, hls: false, durationMs }] }`；剧不存在时该项 `episodes: []` 并带 `error: '短剧不存在'`，不让整批失败。
- 本站没有 HLS，`hls` 恒为 false。地址是 `/media/…`，可直接给解说能力当输入。

## 权限
`putin:aivideo:use`。接口不做数据范围限制：剧目和正片是全站共享的参考数据。

## 排查
- 搜不到剧：种子里只有 860282《闪婚总裁的替身新娘》和 861010《重生之复仇千金》等有正片的剧；确认库已 seed（见 [种子数据](../lightedit/seed-data.md)）。
- `understanding.drama_features` 为 null：这部剧没有任何带 `aiAnalysis` 的素材，短剧信息里只有剧名和梗概。
- episode-sources 返回 400「一次最多查询 5 部剧」：前端分批请求。
