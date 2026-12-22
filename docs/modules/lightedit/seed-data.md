---
title: 轻加工种子数据
type: module
summary: seed-lightedit.ts 目前是空桩；轻加工用到的语言、产品线、字体模板、BGM、正片、已投放素材视频实际由 seed.ts / seed-media.ts 写入，本篇说明数据长什么样和依赖
files:
  - prisma/seed-lightedit.ts
tables: [Language, ProductLine, FontTemplate, FontFavorite, BgmFile, BgmPersonalRecord, BgmFavorite]
env: [MEDIA_DIR, MEDIA_SEED_CACHE_DIR, SEED_MEDIA_CONCURRENCY]
keywords: [种子数据, seed, 测试数据, designer, designer2, 系统 BGM, 系统字体模板, 正片, 台词时间轴, transcript, seedLightedit, db:seed, 清空, TRUNCATE]
related: [lightedit/bgm.md, lightedit/font-templates.md, lightedit/dictionaries.md, lightedit/source-materials.md, lightedit/subtitle-recognition.md, lightedit/vocal-separation.md, platform/media-storage.md]
owner: S1
updated: 2026-12-22
---

# 轻加工种子数据

## 职责与边界
- `prisma/seed-lightedit.ts` 导出 `seedLightedit(prisma, ctx)`，在 `seed.ts` 里排在 `seedMedia` 之后、`seedAivideo` 之前调用。**函数体目前是空的**（`void prisma; void ctx`），轻加工后端没有往里加任何数据，文件头注释里「示例导出任务、已入库素材、字幕识别缓存」只是预留位置。
- 轻加工要用的数据在别处写入，由其他模块的文档主讲：
  - `prisma/seed.ts`：`Language`、`ProductLine`、系统与个人 `FontTemplate`、`FontFavorite`、带已完成视频的示例画布。
  - `prisma/seed-media.ts`：正片 `DramaEpisode`、已投放素材视频（`Material.videoUrl`）、BGM 库。
  - `prisma/seed-data.ts`：上面这些的原始常量。
- 想加「示例导出任务」之类，加在 `seedLightedit` 里，函数签名里的 `ctx` 带 `users / dramaIds / adminId / designerId / projectId / media`（带缓存的合成器）。

## 轻加工相关的种子内容
| 数据 | 内容 | 来源 |
|---|---|---|
| 语言 12 种 | `en zh es pt id th vi ja ko fr de ar`，含 `asrCode` | `seed-data.ts` `LANGUAGES` |
| 产品线 11 条 | 直接取共享契约 `PRODUCT_LINES`，`sort` = 下标 + 1 | `seed.ts` |
| 系统字体模板 6 个 | 白字黑边字幕、黄色大标题、黑底白字、红色警示、花字-落日、渐显柔和；`createById` = admin | `seed.ts` + `SYSTEM_FONT_TEMPLATES` |
| 个人字体模板 1 个 | 小周常用-粉色描边，归 `designer` | 同上 |
| 字体收藏 | `designer`：`SY_Black`、`zcoolKuaiLe` | `seed.ts` |
| 系统 BGM 8 首 | 清晨咖啡 62s、暗流涌动 45s、阳光街道 38s、雨夜独白 75s、王者归来 52s、心动瞬间 58s、迷雾疑云 90s、霓虹节拍 30s；归 admin，`isSystem = true`，mp3，风格各不相同 | `seed-media.ts` |
| 个人 BGM 2 首 | 小周的复仇鼓点 34s、小周的婚礼钢琴 41s，归 `designer` | 同上 |
| BGM 收藏 | `designer` 收藏了第 2、3 首系统 BGM（暗流涌动、阳光街道），用来测收藏置顶 | 同上 |
| 来源剧正片 12 集 | 860282《闪婚总裁的替身新娘》6 集（英文台词，48 / 55 / 42 / 60 / 51 / 45 秒，卡点集 4）；861010《重生之复仇千金》6 集（中文台词，52 / 44 / 58 / 47 / 40 / 56 秒，卡点集 3）；540×960，立体声可分离 | 同上 |
| 已投放素材视频 19 条 | 860282、861010 各取消耗最高的前 4 条，其余 11 部有投放的剧各前 1 条；15~30 秒；`channel`、`productLines = ['shortmax']` | 同上 |
| 示例画布 | designer 的「替身新娘-前贴二创」，里面有 2 个已完成的 5 秒视频（`seed-video-0/1`），供「导出到轻加工」 | `seed.ts` |

**没有**预置的：`ExportTask`、`SubtitleTask`、`SeparationTask`。导出任务列表一开始是空的，要自己提交。

## 数据为什么长这样
- **正片、素材视频的音频是「可分离」的**：人声在左右声道同相（中置），音乐反相（两侧），即 `L = V + M`、`R = V − M`。这是人声分离 mock 能工作的前提，见 [人声分离](vocal-separation.md)。用户自己上传的、渲染出来的视频不满足这个结构。
- **正片和素材视频写了台词时间轴**：`MediaFile.meta.transcript = [{ startMs, endMs, text }]`，字幕识别 mock 读它，见 [字幕识别](subtitle-recognition.md)。所以只有种子媒体能识别出有意义的句子，其他的是占位句。
- **系统用户必须是 id 1**。字体模板和 BGM 的「系统」判定写死 `createById / userId === 1`（`font-service.ts` 的 `SYSTEM_USER_ID`、`bgm-service.ts` 的 `userId = 1 + isSystem`）。种子靠两点保证：`USERS` 数组里 `admin` 排第一，`reset()` 用 `TRUNCATE … RESTART IDENTITY`。在已有数据的库里手工建 admin 或改变用户创建顺序，系统模板就会失效。
- **designer 与 designer2 同属「设计一组」**，所以彼此能看到对方的导出任务，也能替对方确认入库；他们的 `optimizerCode` 为空，默认素材名里的设计师段是用户名 `designer` / `designer2`。`admin` 没有分组但不受可见范围限制。
- 权限：`designer`、`designer2` 有 `putin:recreate:lightedit`；`ops`、优化师（`zzj` 等）没有，访问轻加工接口返回 403。

## 怎么跑
```powershell
cd C:\project2\agent\web
node scripts/dev-env.mjs s1 seed     # 只 seed；s1 / s2 / s3 / main 是不同的库与端口
node scripts/dev-env.mjs s1 all      # migrate deploy + seed
```
- **seed 会先 `TRUNCATE` 全部业务表（含 `ExportTask`、BGM、字体、字幕、分离任务）**，不是增量。别在有真实数据的库上跑。
- 媒体用 FFmpeg 合成并按内容哈希缓存在 `MEDIA_SEED_CACHE_DIR`，再硬链接进 `MEDIA_DIR/seed/`。首次约 50 秒（109 个文件），之后约 5 秒。合成逻辑变了要调大 `seed-media.ts` 的 `SYNTH_VERSION`。
- 并发合成数 `SEED_MEDIA_CONCURRENCY`（默认 `min(4, CPU 核数 / 2)`）。
- **找不到 FFmpeg 时，`seedMedia` 直接返回**：没有正片、没有素材视频、没有 BGM、没有前贴示例；图片 / 视频改用 SVG 占位。语言、产品线、字体模板仍会建，因为它们在 `seed.ts` 里。

## 与原版的差异
原版没有等价物，种子是新项目为了联调自己造的。

## 排查
- BGM 列表是空的，或正片 / 已投放素材面板是空的 → 种子时没有 FFmpeg（看 seed 日志里「找不到 FFmpeg」），设置 `FFMPEG_PATH` 后重新 seed。
- 系统字体模板 / 系统 BGM 对非 admin 看不到 → 它们的所有者不是 id 1，库里 admin 不是第一个用户；重新 seed。
- 种子正片识别字幕得到的是「[mock] 第N句」→ `MediaFile.meta` 里没有 `transcript`，旧缓存没带台词时间轴，调大 `SYNTH_VERSION` 重新合成。
- 跑完测试脚本后列表里多了很多任务 / BGM → 测试脚本直接写库，重新 seed 清空。
- 第二次 seed 仍然很慢 → 缓存目录没有命中：`MEDIA_SEED_CACHE_DIR` 变了，或 `SYNTH_VERSION` 变了。
