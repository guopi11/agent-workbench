---
title: 种子数据总览（基础数据与真实媒体）
type: module
summary: prisma/seed.ts 的清表重建顺序、固定随机序列、账号与权限、短剧与投放日报、真实媒体合成缓存，以及各 seed 文件的分工与重新 seed 的办法
files:
  - prisma/seed.ts
  - prisma/seed-data.ts
  - prisma/seed-media.ts
  - prisma/seed-context.ts
env: [DATABASE_URL, SEED_ON_START, MEDIA_DIR, MEDIA_SEED_CACHE_DIR, SEED_MEDIA_CONCURRENCY]
keywords: [种子, seed, 调试数据, 初始化, db:seed, 账号, 测试账号, 随机种子, mulberry32, 投放日报, 短剧, 正片, 已投放素材, BGM, 前贴库, 媒体缓存, SYNTH_VERSION, SEED_ON_START, reset, 清表]
related: [data/database-overview.md, lightedit/seed-data.md, aivideo/overview.md, platform/media-storage.md, platform/ffmpeg-synth.md, platform/auth-and-permissions.md]
owner: 集成
updated: 2026-12-22
---

# 种子数据总览

## 谁做什么
| 文件 | 内容 |
|---|---|
| `prisma/seed.ts` | 入口。**清空业务表**后重建：账号、组织、短剧、投放日报、素材、知识库、生成模型、助手技能、个人资产、示例画布；再依次调用下面三个 |
| `prisma/seed-data.ts` | 静态数据：账号与权限、短剧列表、知识库、生成模型、技能、字体模板、BGM、前贴示例、正片台词脚本 |
| `prisma/seed-context.ts` | 类型：`SeedContext`（用户、剧目 ID、媒体合成器）和 `SeededMedia`，在三个 seed 之间传递 |
| `prisma/seed-media.ts` | 真实媒体：带缓存的合成器 `createSeedMedia`，以及 `seedMedia`（来源剧正片、已投放素材视频、BGM、前贴库示例） |
| `prisma/seed-lightedit.ts` | 轻加工的种子（见 [轻加工种子](../lightedit/seed-data.md)） |
| `prisma/seed-aivideo.ts` | AI 视频的预留入口，目前是空函数（见 [AI 视频总览](../aivideo/overview.md)） |

顺序：`seed.ts` 基础数据 → `seedMedia` → `seedLightedit` → `seedAivideo`。

## 可重复执行
- 命令：`npm run db:seed`（`web/` 下）；开发环境用 `node scripts/dev-env.mjs <s1|s2|s3|main> seed`（只 seed）或 `all`（迁移 + seed）。容器里 `docker compose exec web npx tsx prisma/seed.ts`。
- **每次先清表**（`reset()`，按外键依赖顺序，langgraph 检查点表也清掉）。所以重新 seed 会丢掉库里的一切业务数据，包括手工创建的项目、导出任务、会话。生产数据不要在这个库上跑。
- 容器入口脚本的 `SEED_ON_START`：`if-empty`（默认，`User` 表为空才 seed）/ `always`（每次启动重置）/ 其它值不 seed。已有旧数据的库升级后要手动 seed 一次才有新种子（BGM、字体、前贴库、正片）。

## 固定随机序列
投放日报用 `mulberry32`（种子 `20261201`）生成，覆盖最近 90 天，**每次结果一致**，方便对照验证数据分析助手的回答。设计文档里的基准：投放日报 28233 行、素材 78 个、总消耗 $1,381,233.88。日期以「今天」往前推，所以「最近 7 天」的具体数字会随执行日期变，但相对关系不变。

## 账号与权限
密码统一写在 `seed-data.ts` 的 `SEED_PASSWORD`（仅调试用）。账号：`admin`（`*`）、投放者 `zzj` / `cpy` / `lhm`（福州春风组）和 `wjt` / `zxy`（杭州三组，只有 `putin:ai:chat`）、观察者 `ops`、设计师 `designer`（全部二期权限，积分 5000）和 `designer2`（没有 `content:patchLibrary:edit`，积分 300，用来测越权）。二期新增权限码 `NEW_PERMISSIONS`：`putin:recreate:lightedit`、`putin:aivideo:use`、`content:patchLibrary:view / edit`。密码用 scrypt 加盐哈希存储。

## 短剧与报表
- `DRAMAS`：12 部左右，含同 IP 多语言版本（860282 / 860283 / 860284 是同一个 IP）；每部带上线距今天数、基础日消耗、基础 ROI，用来生成日报。
- 日报维度：日期 × 短剧 × 优化师 × 渠道（tt / fb / gg / snap）× 国家；`jitter` 在基础值上下浮动。

## 真实媒体（`seed-media.ts`）
- 为轻加工和 AI 视频准备**真实可播放**的素材：来源剧正片（860282 EP1~6 英文台词、`hookEpisode = 4`；861010 EP1~6 中文台词、`hookEpisode = 3`，540×960、立体声可分离）、已投放素材视频、BGM、前贴库示例（3 条，第一条带一组 AI 视频）。
- 合成器带缓存：合成参数 + `SYNTH_VERSION` 的哈希 → `MEDIA_SEED_CACHE_DIR/<hash>.<ext>`（旁边的 `.json` 存探测结果、md5、台词）。入库时硬链接（失败则复制）进 `MEDIA_DIR/seed/`，再写 `MediaFile`。**首次约 50 秒，之后约 5 秒**。
- **改了合成逻辑要让缓存失效，就把 `SYNTH_VERSION` 加 1**；只清 `MEDIA_DIR` 不会重新合成（缓存还在）。并发度 `SEED_MEDIA_CONCURRENCY`（默认 `min(4, CPU 核数 / 2)`）。
- FFmpeg 不可用时 `ready = false`：视频、图片退回 SVG 占位地址，音频直接抛错。种子里的音频是「人声在中置、音乐反相」构造的，所以人声分离 mock 的效果很好。
- Docker 里媒体目录是命名卷 `media`，缓存目录在卷里的 `.seed-cache`，容器内第一次 seed 会重新合成。

## 排查
- seed 报 FFmpeg 找不到：设置 `FFMPEG_PATH` / `FFPROBE_PATH`，或装系统 ffmpeg（见 [FFmpeg 与媒体合成](../platform/ffmpeg-synth.md)）。
- seed 后页面里视频打不开：`/media/seed/...` 文件不在 `MEDIA_DIR`（换了目录没重新 seed，或容器卷是空的）。
- 种子数据变了但页面没变：缓存命中了旧合成，调大 `SYNTH_VERSION`。
- 想只重置某类数据：没有这个开关，`seed.ts` 总是全表清空；需要时手写 SQL，不要改 `reset()`。
