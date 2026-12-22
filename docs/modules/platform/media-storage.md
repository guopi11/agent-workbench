---
title: 媒体存储与 /media 路由
type: module
summary: 所有图片、视频、音频的统一落盘、访问（支持 Range）与上传；用 ffprobe 补全时长和宽高
files:
  - server/utils/media.ts
  - server/routes/media/
  - server/api/media/
tables: [MediaFile]
apis:
  - POST /api/media/upload
  - ANY /media/*
  - ANY /mock-media/:file
env: [MEDIA_DIR, MEDIA_SEED_CACHE_DIR]
keywords: [上传, 媒体, 视频, 图片, 音频, Range, 断点, ffprobe, 存储, MediaFile, 封面]
related: [platform/ffmpeg-synth.md]
owner: 集成
updated: 2026-12-22
---

# 媒体存储与 /media 路由

## 职责与边界
- 把图片、视频、音频、字幕文件存到 `MEDIA_DIR`，登记成 `MediaFile`，对外给出 `/media/<storageKey>` 地址。
- 上传、渲染产物、mock 生成的成品、种子数据都走同一套，所以剪辑器、AI 视频、个人资产里看到的地址形式一致。
- 不做：转码、缩略图（封面用 `extractCover`，见 [FFmpeg 与媒体合成](ffmpeg-synth.md)）、对象存储。

## 文件地图
| 文件 | 职责 |
|---|---|
| `server/utils/media.ts` | `saveBuffer` / `saveFile` / `saveStream`、`resolveMediaPath`（把 `/media/...` 还原成本地路径，外部 http 地址返回 null）、`publicUrl`、`probeAndRecord` |
| `server/routes/media/[...path].ts` | 提供文件：支持 HTTP Range（206 / 416）、304 重验证、Content-Type、缓存头、防目录穿越 |
| `server/api/media/upload.post.ts` | multipart 单文件上传，类型白名单，大小上限，ffprobe 补字段 |

## 核心流程
1. 上传：校验登录 → 校验扩展名和魔数（改了扩展名的文件会被拒）→ 流式写入临时文件并计算 md5 → 移到 `yyyy/mm/<uuid>.<ext>` → `ffprobe` 补时长、宽高、是否有音轨 → 写 `MediaFile` → 返回 `{ id, url, kind, mime, durationMs, width, height, sizeBytes, md5 }`。
2. 访问：`/media/<key>` → 路径规范化后必须落在 `MEDIA_DIR` 内，否则 404 → 有 `Range` 头返回 206，范围越界 416 → `If-None-Match` / `If-Modified-Since` 命中返回 304。

## 数据
| 表 | 读 / 写 | 说明 |
|---|---|---|
| `MediaFile` | 读写 | `storageKey` 即 `/media/` 后面的部分；`meta` 里可放 `transcript`（台词时间轴，字幕识别 mock 会用）、波形等 |

## 配置
| 环境变量 | 默认值 | 作用 |
|---|---|---|
| `MEDIA_DIR` | `web/.data/media` | 文件根目录。Docker 里是 `/app/.data/media`，挂命名卷 `media` |
| `MEDIA_SEED_CACHE_DIR` | `web/.data/media-seed-cache` | 种子数据合成缓存，硬链接进各环境的 `MEDIA_DIR`，第二次 seed 不重新合成 |
| `MEDIA_MAX_UPLOAD_MB` | 500 | 单文件大小上限 |

## 规则与约束
- 类型白名单：mp4 / mov / webm / png / jpg / jpeg / webp / gif / mp3 / wav / aac / m4a / srt / json。
- 访问 `/media/` 不需要登录（`<video>` 标签不带 Cookie 的场景多），所以文件名是不可猜的 uuid；敏感内容不要放这里。
- 生产环境（Docker）只有 `NUXT_` 开头的变量能覆盖构建时求值的 `runtimeConfig`。读 `MEDIA_DIR` 时优先读 `process.env`，见 [配置约定](../README.md)。

## 排查
- 视频能播但拖不动进度条 → 响应没有 206：看反向代理有没有吞掉 `Range` 头。
- 上传返回 400「文件类型与扩展名不符」→ 魔数检查，别把图片改名成 mp3。
- 容器里 `/media/...` 404 → 命名卷 `media` 没挂上，或种子没在容器里跑过。
- 旧数据里的 `/mock-media/*.svg` 是旧 mock 路由，仍然可用，但剪辑器不能把它当视频。
