# 轻加工 + 确认入库 + AI 视频编排：一期地基设计

一期只做地基：表结构、共用类型、媒体与 FFmpeg 工具、真实媒体种子、权限与菜单入口、三个独立开发环境。业务接口和页面由二期三个子代理（S1/S2/S3）并行开发。

分析依据：`docs/analysis/lightedit-frontend.md`、`lightedit-backend.md`、`aivideo.md`；原版只读副本在 `extracted/lightedit|aivideo|recreate/`。

---

## 1. 已定决定

| # | 决定 | 落地位置 |
|---|---|---|
| 1 | 媒体全部是真实文件，统一存储在 `MEDIA_DIR`，按 `yyyy/mm/<uuid>.<ext>` 存放，每个文件一行 `MediaFile`，对外地址 `/media/<key>`（支持 Range） | `server/utils/media.ts`、`server/routes/media/[...path].ts`、`server/api/media/upload.post.ts` |
| 2 | 渲染、合成、探测都用本地 FFmpeg。本机用 gyan.dev 9.1 essentials，Docker 用 Debian 的 ffmpeg 5.1 | `verify/fetch-runtime.mjs`（`ffmpeg` 项）、`web/Dockerfile`、`server/utils/ffmpeg.ts` |
| 3 | mock 生成器、种子、二期的 AI 视频 mock 共用一个合成器，视频的音频按「人声中置、音乐两侧」构造，可完全分离 | `server/utils/media-synth.ts` |
| 4 | 二创画布的 mock 生成结果改为真实 PNG / mp4（旧 `/mock-media/*.svg` 路由保留兼容旧数据） | `server/recreate/generate.ts` |
| 5 | 种子数据改为真实媒体，按内容哈希缓存，第二次 seed 不重新合成 | `prisma/seed.ts`、`seed-media.ts`、`seed-context.ts`，空桩 `seed-lightedit.ts`、`seed-aivideo.ts` |
| 6 | 全部新表一次建好，一个新迁移，不改旧迁移 | `prisma/schema.prisma`、`prisma/migrations/20261222000000_lightedit_aivideo_foundation` |
| 7 | 新权限码与菜单：「素材二创」`/material-recreation`、「前贴库」`/patch-library`（占位页）。轻加工、确认入库是二创工作台的页签，不加菜单 | `prisma/seed-data.ts`、`app/layouts/default.vue`、`app/pages/material-recreation`、`app/pages/patch-library` |
| 8 | 共用契约 | `shared/lightedit.ts`、`shared/aivideo.ts` |

另外在一期定下、二期必须遵守的约定：

- **转场不缩短成片**：非交叠布局，切点 k 的转场时长 d 以切点为中心（左段多取 d/2、右段多取 d/2，源里没有帧时 `tpad` 补），`xfade offset = 切点 − d/2`；音频不交叉，按 `[start, end]` 拼接。前端预览按同一口径（`TRANSITION_TIMELINE`）。
- **文字全部烘焙成 PNG**：新前端把所有文字（含花字）烘焙成透明 PNG，走 `pictures[]`，带入场 / 出场动画字段；`titles[]` 只为兼容保留。渲染端不用 drawtext 渲染用户文字。
- **退回重做靠 `editorState`**：导出请求里带完整时间线（含视频轨、人声轨），存在 `ExportTask.editorState`，退回时原样返回，前端完整还原。
- **片段地址**：所有 `segmentRanges[]` 都带 `videoUrl`（正片也带来源剧地址）；本站媒体是 `/media/...`，后端用 `resolveMediaPath()` 还原本地路径直接读，外部地址必须 http(s)。
- **百分比统一 0~100**：模糊区域 `x/y/width/height` 是数字，不再把 ≤1 当比例（修原版缺陷）。
- **ID**：轻加工接口的 ID 是数字；AI 视频接口响应里的 ID 都是字符串（与原版一致）。
- **错误**：业务错误用 `createError({ statusCode: 4xx, statusMessage: 中文文案 })`，前端 `errorText()` 展示；文案常量在两个契约文件里。

### 1.1 时间列约定

沿用 `generate.ts` 注释里的约定：列是不带时区的 `timestamp(3)`，Prisma 按 UTC 读写。`createdAt @default(now())` / `updatedAt @updatedAt` 由 Prisma 客户端写入，可以用。**raw SQL 里比较或写入时间一律由应用传参**（如 `"leaseUntil" < $1`，`$1 = new Date()`），不用数据库 `now()`，否则数据库时区不是 UTC 时会差 8 小时。没有默认值的时间列（如 `AiVideoTask.nextPollTime`）由应用写。

---

## 2. 表结构

迁移 `20261222000000_lightedit_aivideo_foundation` 只新增表和可空列 / 带默认值的列，对已有数据无影响。字段注释见 `schema.prisma`，这里说明用途和关键约束。

### 2.1 通用

| 表 | 用途 | 关键点 |
|---|---|---|
| `MediaFile` | 所有媒体文件 | id 为 uuid；`kind` image/video/audio/subtitle/other；`storageKey` 相对 `MEDIA_DIR`；`source` upload/generated/seed/render/separation/subtitle/aivideo/cover/other；`meta` 放 `transcript`（台词时间轴 `[{startMs,endMs,text}]`）、`waveform`、`synth`、`style`；`sizeBytes` 是 BigInt，对外用 `toMediaDto()` 转 number |

### 2.2 轻加工

| 表 | 用途 | 关键点 |
|---|---|---|
| `DramaEpisode` | 来源剧正片 | `(dramaId, episodeNum)` 唯一；`Drama.hookEpisode` 新增（付费卡点集） |
| `ExportTask` | 二创导出任务（原 `hi_highlight_export_task` + `highlight_exports` 合并） | `status` 0 待导出 / 1 导出中 / 2 待确认 / 3 失败 / 4 已入库 / 5 已退回；`request`（完整 `RecreateExportSubmitReq`）、`editorState`（完整时间线）；`taskNo` 唯一；`(createById, clientRequestId)` 唯一（防重复提交）；渲染字段 `attempt/progress/renderStage/workerId/leaseUntil/renderStartedAt/renderFinishedAt`；成片 `resultVideoUrl/resultCoverUrl/resultMediaId/resultMeta/errorMessage`；入库 `materialName/materialTag/productLines/languageCode/confirmSnapshot/confirmedById/completeTime`；`returnedAt` |
| `Material`（加列） | 已投放素材 + 二创入库素材 | 新增 `videoUrl/mediaFileId/durationMs/width/height/sizeBytes/fileMd5/source(seed|recreate|highlight)/productLines/appIds/channel/materialTag/languageCode/exportTaskId/createdById/remark/deletedAt`。**入库一次写一行**，`productLines`/`appIds` 存全部产品线（同库可在一个事务里写完，消除原版跨库半成功）；取消入库软删（`deletedAt`），`ExportTask.materialName` 保留 |
| `BgmFile` | BGM 文件 | `fileHash`（md5）唯一，多人上传同一文件共用 |
| `BgmPersonalRecord` | BGM 列表行 | **系统 BGM：`userId = 1`（admin）且 `isSystem = true`**；个人 BGM 归上传人；`deletedAt` 软删 |
| `BgmFavorite` | BGM 收藏 | `(userId, recordId)` 唯一，可收藏他人记录 |
| `FontTemplate` | 字体模板 | **`createById = 1`（admin）视为系统模板**：所有人可见、不可删；`fontStyleJson` = `JSON.stringify(PersonalTemplateStyle)`；`deletedAt` 软删 |
| `FontFavorite` | 字体收藏 | `(userId, fontFile)` 唯一 |
| `SubtitleTask` / `SubtitleItem` | 字幕识别 | `taskNo` 唯一；item `(taskId, itemKey)` 唯一，`cacheKey` 用于 24h 结果缓存，`leaseUntil` 用于 worker 领取 |
| `SeparationTask` | 人声分离 | `taskId = "sep_" + md5(inputUrl|startTime|endTime)[0:16]` 唯一（确定性，天然去重） |
| `Language` | 语言 | 主键 code；`asrCode` 给字幕识别 |
| `ProductLine` | 产品线 | 主键 appId，`code` 唯一；`confirmSelectable`（DramaRush 不可选）；`nameToken`（vibeshort→vbsf 等） |

### 2.3 AI 视频与前贴库

| 表 | 关键点 |
|---|---|
| `AiVideoTask` | owner = `userId`；`(userId, capabilityType, requestId)` 唯一（幂等）；`requestHash` = canonical JSON SHA-256；索引 `(userId, createdAt, id)`（历史分页）、`(status, nextPollTime)`（调度）；`processingUntil` 简化租约；`warnings` JSON 数组；`cancelResult` 存首次取消结果（重复取消幂等返回）；`quotaRefundStatus` |
| `AiVideoTaskItem` | `(taskId, itemType, itemIndex)` 唯一；文本 / 图片候选、解说分片 |
| `AiVideoProviderAttempt` | `submitIntentKey` 唯一；mock 用 `dueAt` 记预定完成时间；provider `QWEN_LOCAL` / `MOCK_MEDIA` |
| `AiVideoAsset` | 输入 / 输出资产，`storageType` LOCAL（有 `mediaFileId`）/ URL / MOCK |
| `AiVideoVirtualPortrait` / `AiVideoVirtualPortraitUsage` | 人像与任务引用（删除保护），usage `(portraitId, taskId)` 唯一 |
| `MaterialPreroll` | 前贴库；新增 `dramaId`（前贴参考按剧查）、`sourceTaskId`（保存自 AI 视频任务的回链）、`mediaFileId`、`coverUrl`；`patchCode` 唯一；索引 `(fileMd5, patchType, productLine)`（同文件覆盖更新规则） |
| `PatchTag` / `MaterialPrerollTag` | 标签 `tagName` 唯一（≤7 字）；关联表复合主键 |
| `MaterialPrerollAiVideoGroup` / `MaterialPrerollAiVideo` | AI 视频组与视频 |

外键删除策略：用户拥有的子记录用 `Cascade`（任务 → item / attempt），引用媒体的列用 `SetNull`。

---

## 3. 媒体存储与工具

### 3.1 目录与地址

- `MEDIA_DIR`：相对路径按进程工作目录（`web/`）解析。主库 `.data/media`，开发库 `.data/media-s1|s2|s3`，Docker `/app/.data/media`（命名卷 `media`）。`.data` 已在 `.gitignore`、`.dockerignore`。
- `MEDIA_SEED_CACHE_DIR`：种子合成缓存（本机四个库共用 `.data/media-seed-cache`）。入库时硬链接到各自 `MEDIA_DIR/seed/<hash>.<ext>`，所以每个库的媒体目录是自包含的。
- 对外地址 `/media/<key>`。`/media` 路由不要求登录（与原版 OSS 公网地址一致，`<video>`、`<img>`、ffmpeg 都能直接读）；上传 key 含随机 uuid，不可枚举。

### 3.2 `server/utils/media.ts`（Nitro 自动导入；种子脚本可直接 import，先 `setMediaDb(prisma)`）

| 函数 | 说明 |
|---|---|
| `saveBuffer(buf, opts)` / `saveFile(fromPath, opts)` / `saveStream(stream, { maxBytes, ...opts })` | 保存并写 `MediaFile`，返回 `MediaFileDto`（`{ id, url, storageKey, kind, mime, ext, sizeBytes, md5, durationMs, width, height, hasAudio, originalName, source, ownerId, meta, createdAt }`）。`opts`：`ext`、`ownerId`、`source`、`originalName`、`kind`、`mime`、`meta`、`storageKey`（指定 key）、`probe`（默认 true）、`probed`、`md5`、`move`（saveFile 移动源文件）、`db`（事务客户端）。视频 / 音频解析失败会删文件并抛错；`saveStream` 超限抛 `statusCode=413` |
| `probeAndRecord(absPath, opts)` | 对已在 `MEDIA_DIR` 里的文件 ffprobe + md5 + 写行 |
| `resolveMediaPath(urlOrKey)` | `/media/...`（可带 query、`http://localhost[:port]/media/...`）或 key → 本地绝对路径；外部 http 地址、非法 key 返回 null。渲染 worker 用它判断「本地文件直接读，外部地址拉流」 |
| `publicUrl(key)` / `keyToPath(key)` / `isValidStorageKey(key)` / `isLocalMediaUrl(url)` | 地址与路径换算。key 只允许 `[A-Za-z0-9._-]`，每段不能以 `.` 开头 |
| `findMedia(idOrUrl)` / `toMediaDto(row)` | 查行、转 DTO |
| `mediaDir()` / `seedCacheDir()` / `uploadMaxBytes()` / `newStorageKey(ext)` / `mediaTypeOf(ext)` / `extOf(name)` / `UPLOAD_EXTS` / `MEDIA_TYPES` | 配置与类型 |
| `withTempDir(prefix, fn)` | 系统临时目录里的工作目录，结束后删除（渲染中间文件放这里） |
| `md5File(path)` / `linkIntoMedia(src, key)` | 工具 |

### 3.3 `/media/<key>`（`server/routes/media/[...path].ts`）

GET / HEAD；单段 Range（`bytes=a-b`、`a-`、`-n`）→ 206 + `Content-Range`，越界 → 416；`Content-Type` 按扩展名；`ETag` / `Last-Modified` / `If-None-Match` → 304；`Cache-Control: public, max-age=31536000, immutable`；`X-Content-Type-Options: nosniff` + 严格 CSP。防穿越：key 白名单 + 解析后路径必须在 `MEDIA_DIR` 内 + `realpath` 复核。

### 3.4 上传 `POST /api/media/upload`

登录即可；multipart，只收第一个文件，流式写盘（busboy，不整包进内存），写入时算 md5；白名单 `mp4/mov/webm/png/jpg/jpeg/webp/gif/mp3/wav/aac/m4a/srt/json`；上限 `MEDIA_UPLOAD_MAX_MB`（默认 500）；保存后 ffprobe，内容与扩展名不符（如 png 改名 mp3）→ 400；json 必须能解析、srt 必须含 `-->`；限流 60 次 / 分钟。

响应：`{ id, url, kind, mime, durationMs, width, height, sizeBytes, md5, hasAudio, originalName }`。

二期的 BGM 上传、贴片上传、虚拟人像上传等专用接口内部直接调 `saveStream`，不要求前端先走这个接口。

### 3.5 FFmpeg：`server/utils/ffmpeg.ts`

| 函数 | 说明 |
|---|---|
| `ffmpegPath()` / `ffprobePath()` | `FFMPEG_PATH` → `runtimeConfig.ffmpegPath` → PATH；ffprobe 缺省取 ffmpeg 同目录 |
| `runFfmpeg(args, { onProgress, totalDurationMs, timeoutMs, signal, cwd, logLevel })` | 自动加 `-hide_banner -nostdin -progress pipe:1 -nostats -loglevel`；解析 `out_time_us` 回调 `{ outTimeMs, ratio, frame, speed, state }`；stderr 保留最后 4KB；超时（默认 30 分钟）/ 取消杀进程；失败抛 `FfmpegError`（`code`、`stderrTail`、`reason` exit/timeout/aborted/spawn） |
| `probe(pathOrUrl)` | `{ durationMs, width, height, fps, hasVideo, hasAudio, videoCodec, audioCodec, audioChannels, sampleRate, rotation, formatName, bitRate, sizeBytes }`；图片 `durationMs = null`；旋转 90° 时宽高已交换 |
| `listXfadeTransitions()` / `listFilters()` / `hasFilter(name)` | 解析当前构建能力（进程内缓存）。本机 9.1 有 58 种 xfade（不含 custom）；Docker 5.1 少 cover / reveal / wind 等，按 `TRANSITIONS[].xfade` 的候选顺序降级，都没有用 `fade` |
| `fontFile()` | `MEDIA_FONT_FILE` → `C:\Windows\Fonts\msyh.ttc` → `/usr/share/fonts/truetype/wqy/wqy-microhei.ttc` → 其他常见 CJK 字体 |
| `filterArgs(opts)` / `filterValue(v)` / `filterPath(p)` / `drawtextText(text, keepExpansion?)` | 滤镜参数两层转义（选项层 `\ ' :`，filtergraph 层 `\ ' [ ] , ;`）。Windows 盘符冒号自动转义。拼滤镜一律用 `filterArgs`，示例：`` `drawtext=${filterArgs({ fontfile: fontFile(), text: "He said: 'go'", expansion: 'none', x: '(w-text_w)/2', y: 80 })}` `` |
| `measureRmsDb(input, { startSec, durationSec, pan })` | 测 RMS（dBFS），人声分离 mock 自检用 |
| `ffTime(sec)` | 秒 → `12.345` |

gyan 9.1 构建已验证：libfreetype、libharfbuzz、fontconfig、drawtext、xfade、gblur、boxblur、alimiter、loudnorm、gradients、aevalsrc、amix、adelay、afade、tpad、colorchannelmixer、geq、alphamerge、subtitles，编码器 libx264、aac、libmp3lame、png、mjpeg 都在，不需要备选源。

### 3.6 媒体合成：`server/utils/media-synth.ts`

| 函数 | 说明 |
|---|---|
| `synthVideo({ width, height, durationSec, title, subtitle?, colors?, backgroundImage?, voiceLines?, music?, musicStyle?, fps?, voiceFreq?, timecode? }, save?)` | H.264 + AAC 立体声 mp4；渐变背景（或背景图）+ 标题 + 时间码 + 按时间出现的台词字幕。`voiceLines` 可以是字符串数组（自动排时间）或 `[{startMs,endMs,text}]`。返回 `MediaFileDto`，`meta.transcript` = 台词时间轴 |
| `synthImage({ width, height, title, subtitle?, colors? }, save?)` | PNG |
| `synthAudio({ durationSec, style, format? })` | BGM（mp3 默认 / m4a）；`style` 8 种：calm、tense、upbeat、sad、epic、romantic、suspense、electronic（和弦进行、小节长度、节拍强度、泛音、颤音各不相同） |
| `extractCover(videoPathOrUrl, save?, atSec = 1)` | 抽第 1 秒帧存 jpg（`source=cover`） |
| `renderVideo / renderImage / renderAudio / renderCover(outPath, …)` | 只写文件不入库（种子缓存用） |
| `layoutTranscript`、`wrapText`、`voiceExpr`、`musicExpr`、`paletteFor` | 辅助 |

**可分离音频**：人声 V = 随台词起落的调制音（每句一个音高，4.5Hz 音节起伏），两声道同相；音乐 M = 和弦，两声道反相：`L = V + M`、`R = V − M`。人声分离 mock 用 `pan=mono|c0=0.5*c0+0.5*c1` 得到人声、`pan=mono|c0=0.5*c0-0.5*c1` 得到音乐（实测中置路音乐残留比原混音低 62.7dB，见 §9）。字幕识别 mock 直接读 `MediaFile.meta.transcript`，按片段 `[startMs, endMs]` 截取（SUB-05 规则）即可。

性能：12 秒 540×960 视频约 0.8 秒；首次 seed（109 个文件）51 秒。

### 3.7 mock 生成器（`server/recreate/generate.ts`）

`finishResult` 成功时调用 `produceMockMedia`：图片 → PNG；视频 → mp4（时长 = 任务参数 duration，尺寸 = `mockMediaSize(ratio, resolution)`，短边 = 分辨率，如 9:16 + 720p → 720×1280；台词 = `linesFromPrompt` 从提示词切出的短句）+ 第 1 秒 jpg 封面。url / cover 写真实 `/media/...`，个人资产同步。媒体生成在 worker 里（1~3 秒），生成完再用 `status='generating'` 复核，避免多实例重复落结果。FFmpeg 不可用时退回 SVG。保留「失败测试」和原有耗时模拟。

### 3.8 配置项

| 进程环境变量（开发 / 运行时优先读） | Nuxt runtimeConfig 键 | 生产覆盖变量（`NUXT_`） | 默认 |
|---|---|---|---|
| `MEDIA_DIR` | `mediaDir` | `NUXT_MEDIA_DIR` | `.data/media` |
| `MEDIA_UPLOAD_MAX_MB` | `mediaUploadMaxMb` | `NUXT_MEDIA_UPLOAD_MAX_MB` | 500 |
| `FFMPEG_PATH` | `ffmpegPath` | `NUXT_FFMPEG_PATH` | PATH 里的 ffmpeg |
| `FFPROBE_PATH` | `ffprobePath` | `NUXT_FFPROBE_PATH` | ffmpeg 同目录 / PATH |
| `MEDIA_FONT_FILE` | `mediaFontFile` | `NUXT_MEDIA_FONT_FILE` | 见 `fontFile()` |
| `MEDIA_SEED_CACHE_DIR` | —（只给种子用） | — | `MEDIA_DIR/.seed-cache` |
| `SEED_MEDIA_CONCURRENCY` | — | — | min(4, CPU/2) |
| `MEDIA_PUBLIC_HOST` | — | — | 可选：`resolveMediaPath` 额外认可的本站主机名 |

`nuxt.config.ts` 里的 `process.env.X` 在构建时求值，生产容器只能用 `NUXT_` 变量覆盖；工具函数里一律先读 `process.env`，再回退 runtimeConfig（`readMediaConfig`）。`docker-compose.yml` 两种都设了。二期新增配置也照此办理并写进本表（通过「待办」）。

---

## 4. 共用契约

### 4.1 `shared/lightedit.ts`

- 约定（文件头）：视频片段用秒，覆盖层和音频用百分比；画面位置百分比左上角原点；像素值以 480px 画面高为基准；音量百分比 100 = 0dB；`/media/` 地址。
- 常量：`LIGHTEDIT_LIMITS`（字号 8~120、字间距 -20~80、行距 0~80、描边 0~8、阴影 / 背景范围、音量 -60~+20dB 与 0~1000%、淡入淡出 ≤10s、裁剪最短 0.5s、分割最短 0.1s、缩放 2~200px/s 默认 8、转场 0.2~3s 默认 0.5、文字动画步长 0.1、图片 5~100% 默认 30、模糊 0~20 默认 5、撤销 50 步、已投放素材 7 天 / 50 条 / 前 20 名）、`OUTPUT_RESOLUTIONS`、`TRANSITION_TIMELINE`。
- 转场 `TRANSITIONS`（11 种：key、中文名、预览着色器、xfade 候选）；花字 `FLOWER_TEXTS`（26 款）；字体 `BUILTIN_FONTS`、`DEFAULT_FONT`、`SUBTITLE_FONT`、`FONT_FILE_RE`；文字动画 `TextAnimationPreset`（全部 37 个）、`TEXT_ANIM_IN/OUT_CARDS`（界面卡片）、`TEXT_ANIM_IN/OUT_PRESETS`（含中文名）。
- 编辑器模型：`VideoSegment`、`TextClip`（单组，含 `TextStrokeStyle/TextShadowStyle/TextBackgroundStyle/TextAnimation/TextRegion`）、`BgmClip`（BGM 与人声共用）、`ImageClip`、`MosaicClip`、`TransitionClip`、`ProjectVideoItem`、`PlacedMaterialItem`、`EpisodeSourceItem`、`EditorState`（`version: 1`）、`PersonalTemplateStyle`。
- 导出：`RecreateExportSubmitReq`（`recreateProjectId`、`clientRequestId`、`returnedTaskId`、`resolution`、`segmentRanges`、`pictures`（含动画、`source`、`zIndex`）、`titles`（保留）、`bgmList`（含 `track`）、`mosaics`、`editorState`、`fontStyleJson`、`bitrate`、`fps`）、`RecreateExportCreateResp`。
- 任务：`EXPORT_STATUS`、`EXPORT_STATUS_TEXT`、`EXPORT_TABS`（「处理中」= 0/1/3/5）、`RenderStage`、`ExportPageReq`、`PageResp<T>`、`ExportTaskRow`、`ExportTaskDetail`、`ExportConfirmReq`（actionType 1/2）、`ExportConfirmResp`、`ExportReturnResp`、`ExportCancelConfirmResp`、`BatchDownloadUrlsResp`、`CONFIRM_MESSAGES`、`EXPORT_MESSAGES`、`MATERIAL_TAGS`、`applyMaterialTag()`。
- 字典：`PRODUCT_LINES`（appId ↔ code）、`PRODUCT_LINE_ALIAS`、`DEFAULT_PRODUCT_LINES`、`ProductLineItem`、`LanguageItem`。
- BGM / 字体 / 字幕 / 人声分离 / 来源素材的请求与响应类型及文案、限额（`SUBTITLE_LIMITS`、`SEPARATION_LIMITS`）。
- 纯函数：`volumePercentToGain`、`dbFromPercent`、`percentFromDb`、`totalDuration`、`percentSpanToSeconds`、`transitionMaxDuration`。

### 4.2 `shared/aivideo.ts`

- 能力 `CAPABILITIES`（是否计额度、item 类型）、状态 `TaskStatus`（12 个）与文案、`TERMINAL_STATUSES`、`TASK_TRANSITIONS`、各类枚举（Attempt、Item、AssetRole、ProviderCancelStatus…）。
- 阶段与进度节点 `STAGES`、`STAGE_TEXT`；mock 耗时 `MOCK_DURATION_MS`、`MOCK_FAIL_KEYWORD`（失败测试）、`MOCK_FAIL_ONCE_KEYWORD`（失败一次，只让第 1 次尝试失败，测重试）。
- 公共结构：`Asset`、`MediaInput`、`Shot` + `SHOT_LIMITS` + `targetShotCount()` + `narrationWordRange()` + `ENGLISH_WORD_RE`、`TaskDetailBase`。
- 六项能力的创建 DTO 与详情、限额：`CreatePreRollTextTaskDto`（模型白名单）、`CreateStoryboardImageTaskDto` + `storyboardLayout()`、`CreateSeedanceVideoTaskDto`（模型、音色、参考图 / 视频四选一 / 三选一、`SEEDANCE_LIMITS`、`seedanceMaxDuration()`）、`CreateVolcanoNarrationTaskDto`（新增旁路字段 `probedDurationMs`）、`CreateTencentNarrationTaskDto`（自动 / 脚本两种模式互斥）、`CreateVolcanoSubtitleEraseTaskDto`。
- 重试、取消（`CancelTaskResult`）、历史（游标分页）、额度（`QuotaResp`、`QUOTA_ROUTE_OF`、`QUOTA_DEFAULTS`）、虚拟人像、剧目搜索、正片来源、保存到前贴库。
- 错误码文案 `AI_VIDEO_ERROR_TEXT`、能力兜底 `CAPABILITY_FALLBACK_ERROR`、原版数字码 `AI_VIDEO_NUMERIC_CODES`、服务端校验文案 `AI_VIDEO_MESSAGES`、轮询间隔 `POLL_INTERVAL_MS`。
- 前贴库：`PATCH_CONTENT_TYPES`、`USAGE_LEVELS`、`DurationLevel`、`PATCH_LIBRARY_LIMITS`、列表 / 详情 / 创建 / 编辑 / AI 视频组类型、`PATCH_LIBRARY_MESSAGES`。

腾讯解说的 12 个静态音色在原版 `extracted/aivideo/frontend/views/content/deliver/material-recreation/config.ts`，S3 搬进自己的前端配置。

---

## 5. 接口清单

统一约定：全部需要登录（`requireUser`），写接口按需加权限码与限流（`rateLimit`）；分页接口返回 `PageResp<T> = { rows, total }`（AI 视频历史除外，用游标）。类型名均指契约文件里的类型。

### 5.1 通用（一期已实现）

| 方法 路径 | 请求 | 响应 |
|---|---|---|
| GET/HEAD `/media/<key>` | Range 可选 | 文件流（200 / 206 / 304 / 416） |
| POST `/api/media/upload` | multipart `file` | `{ id, url, kind, mime, durationMs, width, height, sizeBytes, md5, hasAudio, originalName }` |

### 5.2 轻加工（S1 实现；权限 `putin:recreate:lightedit`）

导出与确认入库 `/api/recreate/export/*`（原 `/putin/recreate/export/*`）：

| 方法 路径 | 请求 | 响应 | 规则 |
|---|---|---|---|
| POST `create` | `RecreateExportSubmitReq` | `RecreateExportCreateResp` | 本人项目且关联剧目；片段非空、`0 ≤ start < end ≤ 源时长 + 0.5`、地址为 `/media/` 或 http(s)、sourceType 仅 episode/project/placed；同一 `clientRequestId` 返回同一任务；`returnedTaskId` 只记录来源；建任务 status=0，worker 领取后 1→2/3 |
| POST `page` | `ExportPageReq` | `PageResp<ExportTaskRow>` | 可见范围 = 本人 + 同设计组（`OptimizerGroup` 相同）创建的任务；默认近 7 天 |
| GET `detail/[id]` | — | `ExportTaskDetail` | 未入库时算默认名（§5.1 规则，二创结尾 `_ec-{seq}-ztec`）；`canReturn` = 任务所属项目是本人的 |
| POST `confirm` | `ExportConfirmReq` | 入库 `ExportConfirmResp`；退回 `ExportReturnResp` | 仅 status=2；名称非空、含 ztec（忽略大小写）、全局唯一（排除本任务，查 `Material.name` 与 `ExportTask.materialName`）；`materialTag` ∈ aiyp/aiqt；产品线非空，`dramacove→dramadrop`；有成片；一个事务内写 `Material`（`source='recreate'`、`exportTaskId`、`createdById`）并 CAS 2→4；退回 CAS 2→5 并返回 `request`（含 `editorState`） |
| POST `cancel-confirm/[id]` | — | `ExportCancelConfirmResp` | 仅 status=4 且入库人是本人；软删 Material，CAS 4→2，清 `confirmSnapshot`、保留 `materialName` |
| POST `batch-download-urls` | `{ ids: number[] }` | `BatchDownloadUrlsResp` | 只返回 status=2；不可见的静默跳过 |

来源素材 `/api/recreate/light-edit/*`（新接口）：

| 方法 路径 | 请求 | 响应 |
|---|---|---|
| GET `source-episodes` | `?projectId=` 或 `?shortPlayCode=` | `SourceEpisodesResp`（来自 `DramaEpisode`、`Drama.hookEpisode`） |
| GET `placed-materials` | 同上 | `PlacedMaterialsResp`（本剧近 7 天按消耗降序 50 条、`videoUrl` 非空、前 20 标名次） |
| GET `project-videos` | `?projectId=` | `ProjectVideosResp`（画布上 status=succeeded 的视频结果，按画布顺序、同地址去重） |

BGM `/api/bgm/*`（原 `/putin/campaign/material/bgm/*`）：

| 方法 路径 | 请求 | 响应 |
|---|---|---|
| POST `upload` | multipart `file` + `name` + `category?` | `BgmUploadResp`（md5 个人去重报 `BGM_MESSAGES.duplicate`，全局复用 `BgmFile`） |
| POST `list` | `BgmListReq` | `PageResp<BgmItem>`（个人：本人记录，收藏置顶） |
| POST `global/list` | `BgmListReq` | `PageResp<BgmItem>`（全部含系统；`uploaderUserId` 过滤） |
| GET `detail/[id]` | — | `BgmItem`（非 admin 只能看自己的和系统的） |
| POST `replace/[id]` | multipart `file` + `version` + `replaceReason?` | `BgmUploadResp` |
| PUT `rename/[id]` | `{ newName, category? }` | `{ ok: true }` |
| DELETE `delete/[id]` | — | `{ ok: true }`（软删，仅本人） |
| POST / DELETE `favorite/[id]` | — | `{ ok: true }`（幂等） |

字体 `/api/font-template/*`、`/api/font-favorite/*`（原 `/putin/highlight/fontTemplate|fontFavorite`）：

| 方法 路径 | 请求 | 响应 |
|---|---|---|
| POST `/api/font-template/page` | `FontTemplatePageReq` | `PageResp<FontTemplateItem>`（本人 + 系统） |
| GET `/api/font-template/[id]` | — | `FontTemplateItem` |
| POST `/api/font-template/save` | `FontTemplateSaveReq` | `{ id }`（同名、同样式报错） |
| DELETE `/api/font-template/[id]` | — | `{ ok: true }`（系统模板、他人模板不可删） |
| POST `/api/font-favorite/favorite` | `{ fontFile }` | `{ ok: true }` |
| DELETE `/api/font-favorite/favorite` | body `{ fontFile }` | `{ ok: true }` |
| GET `/api/font-favorite/favorite/list` | — | `FontFavoriteItem[]`（收藏时间倒序） |

字幕识别 `/api/subtitle/task/*`、人声分离 `/api/separation/task/*`：

| 方法 路径 | 请求 | 响应 | mock |
|---|---|---|---|
| POST `/api/subtitle/task/submit` | `SubtitleSubmitReq` | `SubtitleTaskResp` | 本站媒体读 `MediaFile.meta.transcript` 按片段截取（台词落在片段内超过一半才保留并截到边界）；没有 transcript 的按 2.5 秒一句生成占位句；无音轨 → empty；几秒后 success |
| GET `/api/subtitle/task/get?taskNo=` | — | `SubtitleTaskResp` | 只能查本人 |
| POST `/api/separation/task/create` | `SeparationCreateReq` | `SeparationTaskResp` | 确定性 taskId；worker 用中置 / 两侧公式导出人声、BGM（aac），算 0.04s RMS 波形 |
| GET `/api/separation/task/get?taskId=` | — | `SeparationTaskResp` | |

字典：GET `/api/languages` → `LanguageItem[]`；GET `/api/product-lines` → `ProductLineItem[]`（前端确认入库下拉过滤 `confirmSelectable`）。

渲染 worker（S1）：新插件 `server/plugins/lightedit-worker.ts`，每 2 秒 tick，用 `UPDATE "ExportTask" SET status=1, "leaseUntil"=$2, "workerId"=$3, attempt=attempt+1 WHERE id IN (SELECT id … WHERE status=0 OR (status=1 AND "leaseUntil" < $1) … FOR UPDATE SKIP LOCKED) RETURNING id` 领取（时间由应用传参），并发 1（可配），进度节流写库，单任务超时 40 分钟。渲染流水线按 `lightedit-backend.md §8`（两阶段、非交叠转场、`amix normalize=0`、`alimiter`），中间文件放 `withTempDir`，成片 `saveFile(..., { source: 'render' })` + `extractCover`。

### 5.3 AI 视频（S3 实现；权限 `putin:aivideo:use`）

`/api/ai-video/**` 与原版 `/campaign/ai-video/*` 一一对应，请求响应类型见 `shared/aivideo.ts`：

| 方法 | 路径 | 请求 → 响应 |
|---|---|---|
| GET | `/api/ai-video/quota` | → `QuotaResp` |
| GET | `/api/ai-video/dramas/search?q=&quick=` | → `DramaSearchData`（数据来自 `Drama` + `Material.aiAnalysis`） |
| POST | `/api/ai-video/dramas/episode-sources?includeAllSources=` | `string[]`（≤5 个剧目 code）→ `DramaEpisodeSourceResult[]`（来自 `DramaEpisode`） |
| POST | `/api/ai-video/pre-roll/save-to-library` | `SavePreRollToLibraryDto` → `SavePreRollToLibraryResult`（写 `MaterialPreroll.sourceTaskId`） |
| POST | `/api/ai-video/assets/upload` | multipart `file` → `Asset` |
| POST | `/api/ai-video/virtual-portraits/upload` | multipart `file` 或 `{ sourceUrl }` + `name` → `VirtualPortrait` |
| GET | `/api/ai-video/virtual-portraits?pageNo=&pageSize=&status=&assetType=` | → `VirtualPortraitListResult` |
| GET / DELETE | `/api/ai-video/virtual-portraits/[id]` | → `VirtualPortrait` / `true` |
| POST / GET | `/api/ai-video/pre-roll/text-tasks`、`text-tasks/get?taskId=` | `CreatePreRollTextTaskDto` → `CreateTaskResult` / `PreRollTextTaskDetail` |
| POST / GET | `/api/ai-video/pre-roll/image-tasks`、`/get` | `CreateStoryboardImageTaskDto` → … / `StoryboardImageTaskDetail` |
| POST / GET | `/api/ai-video/pre-roll/seedance-tasks`、`/get` | `CreateSeedanceVideoTaskDto` → … / `SeedanceVideoTaskDetail`（计额度） |
| POST / GET | `/api/ai-video/drama-recap/volcano-narration-tasks`、`/get` | `CreateVolcanoNarrationTaskDto` → … / `VolcanoNarrationTaskDetail`（计额度） |
| POST / GET | `/api/ai-video/drama-recap/tencent-narration-tasks`、`/get` | `CreateTencentNarrationTaskDto` → … / `TencentNarrationTaskDetail`（计额度） |
| POST / GET | `/api/ai-video/drama-recap/volcano-subtitle-erase-tasks`、`/get` | `CreateVolcanoSubtitleEraseTaskDto` → … / `VolcanoSubtitleEraseTaskDetail` |
| POST | `/api/ai-video/tasks/items/retry` | `RetryTaskItemDto` → `RetryTaskItemResult` |
| POST | `/api/ai-video/tasks/cancel` | `CancelTaskDto` → `CancelTaskResult` |
| GET | `/api/ai-video/pre-roll/seedance/voice-options` | → `SeedanceVoiceOption[]` |
| GET | `/api/ai-video/pre-roll/seedance/voice-options/[voiceId]/preview` | → `audio/wav`（用 `synthAudio` 或 aevalsrc 生成的试听音） |
| GET | `/api/ai-video/tasks` | `TaskHistoryParams` → `TaskHistoryResult` |
| GET | `/api/ai-video/tasks/get?taskId=` | → `TaskDetail` |

本地替代按 `aivideo.md §8.5`：PRE_ROLL_TEXT 走本地 Qwen（`createChatModel`，单候选逐个生成 + 修复重试），其余 mock 用 `media-synth`（分镜图 `synthImage` 按 `storyboardLayout()` 尺寸、Seedance / 解说 / 擦字幕 `synthVideo`），worker 插件 `server/plugins/aivideo-worker.ts`，额度用 Redis（key 见 `QUOTA_DEFAULTS` 注释，前缀用 `rk`）。

### 5.4 前贴库（S3 实现；查看 `content:patchLibrary:view`，增删改 `content:patchLibrary:edit`）

`/api/patch-library/**` 对应原 `/campaign/material/preroll/*`：

| 方法 路径 | 请求 → 响应 |
|---|---|
| GET `list` | `PrerollListParams` → `PageResp<PrerollListItem>` |
| GET `[id]/detail` | → `PrerollDetail` |
| POST `create` | `PrerollCreateReq` → `{ id }`（同 md5 + patchType + productLine 覆盖更新） |
| POST `upload` | multipart `file` → `{ url, videoDuration, videoSize, fileMd5, coverUrl }`（替代原 COS 直传） |
| PUT `edit` | `PrerollEditReq` → `{ ok: true }`（本人或管理员） |
| DELETE `[id]` | → `{ ok: true }` |
| GET `list-by-product-line?productLine=` | → `PrerollListItem[]` |
| GET `uploader/search?keyword=` | → `[{ id, nickname }]` |
| GET `tag/list` / POST `tag/add` / DELETE `tag/[id]` | → `PatchTagItem[]` / `PatchTagItem` / `{ ok }` |
| POST `ai-video/group` / GET `ai-video/groups?prerollId=` / PUT `ai-video/group` / DELETE `ai-video/group/[id]` / DELETE `ai-video/[videoId]` | `PrerollAiVideoGroupCreateReq` → `{ id }` / `PrerollAiVideoGroupItem[]` / … |
| POST `[id]/analysis` / GET `[id]/analysis/latest` / GET `analysis/task/[taskId]` | 前贴分析（见待办 T3） |

---

## 6. 种子数据清单

`npm run db:seed`（或 `node scripts/dev-env.mjs <s1|s2|s3|main> seed`）。原有数据不变（同一随机序列：投放日报 28233 行、素材 78 个、总消耗 $1,381,233.88），新增：

| 内容 | 数量 | 说明 |
|---|---|---|
| 来源剧正片 `DramaEpisode` | 12 | 860282《闪婚总裁的替身新娘》EP1~6（英文台词，48/55/42/60/51/45 秒，`hookEpisode=4`）；861010《重生之复仇千金》EP1~6（中文台词，52/44/58/47/40/56 秒，`hookEpisode=3`）。540×960，立体声可分离，`meta.transcript` 有台词时间轴 |
| 已投放素材视频 `Material.videoUrl` | 19 | 860282、861010 各取消耗最高的前 4 条，其余 11 部有投放的剧各前 1 条；15~30 秒、540×960、可分离音频、jpg 封面；`channel`、`productLines=['shortmax']` |
| 个人资产 | designer 8（6 张 PNG + 2 段 12 秒 mp4）、designer2 1 张 PNG | |
| 人物资产 | 5 人 × 2 张 PNG | |
| 示例画布「替身新娘-前贴二创」 | 2 张已完成图片 + **2 个已完成视频**（`seed-video-0/1`，5 秒 720×1280，任务 `seed-task-video`） | 供「导出到轻加工」测试 |
| BGM | 系统 8 首（admin、`isSystem`）：清晨咖啡 62s 舒缓 / 暗流涌动 45s 紧张 / 阳光街道 38s 欢快 / 雨夜独白 75s 伤感 / 王者归来 52s 史诗 / 心动瞬间 58s 甜蜜 / 迷雾疑云 90s 悬疑 / 霓虹节拍 30s 电子；designer 个人 2 首（小周的复仇鼓点 34s、小周的婚礼钢琴 41s）；designer 收藏了暗流涌动、阳光街道 | mp3，风格各不相同 |
| 字体模板 | 系统 6 个（白字黑边字幕、黄色大标题、黑底白字、红色警示、花字-落日、渐显柔和）+ designer 个人 1 个 | `fontStyleJson` = `PersonalTemplateStyle` |
| 字体收藏 | designer：SY_Black、zcoolKuaiLe | |
| 语言 | 12：en、zh、es、pt、id、th、vi、ja、ko、fr、de、ar | |
| 产品线 | 11（`PRODUCT_LINES`） | |
| 前贴库 | 3 条（替身新娘-婚礼反转 12s AI前贴通用、复仇千金-重生开场 15s AI前贴 shortmax、影帝邻居-甜宠原片切片 10s vibeshort），标签 反转 / 婚礼 / 重生 / 复仇 / 甜宠；第一条带一组 2 条 5 秒 AI 视频 | 上传人 designer |
| 媒体文件 | 109 个 `MediaFile` | |

测试账号（密码 `Agent@123`）：

| 账号 | 新权限 |
|---|---|
| admin | `*`（全部；系统 BGM / 系统字体模板的归属人，id = 1） |
| designer | `putin:recreate:assistant`、`putin:recreate:lightedit`、`putin:aivideo:use`、`content:patchLibrary:view`、`content:patchLibrary:edit` |
| designer2 | `putin:recreate:assistant`、`putin:recreate:lightedit`、`putin:aivideo:use`、`content:patchLibrary:view`（无 edit，测前贴库越权） |
| ops | `putin:ai:chat`、`content:patchLibrary:view` |
| 优化师 zzj 等 | 不变（`putin:ai:chat`） |

二期往 `prisma/seed-lightedit.ts`（S1/S2）、`prisma/seed-aivideo.ts`（S3）里加数据，函数签名 `seedXxx(prisma, ctx: SeedContext)`；`ctx.media.video/image/audio` 是带缓存的合成器。要清空的新表加进 `seed.ts` 的 `reset()` 属于共享文件改动，走待办。

---

## 7. 二期分工与文件归属

### 7.1 S1：轻加工后端

负责导出（create / page / detail / confirm / cancel-confirm / batch-download-urls）、渲染 worker、确认入库、BGM、字体模板与收藏、字幕识别（mock）、人声分离（mock）、来源素材接口、语言与产品线接口。

拥有：

- `server/api/recreate/export/**`、`server/api/recreate/light-edit/**`、`server/api/bgm/**`、`server/api/font-template/**`、`server/api/font-favorite/**`、`server/api/subtitle/**`、`server/api/separation/**`、`server/api/languages.get.ts`、`server/api/product-lines.get.ts`
- `server/lightedit/**`（服务层、渲染计划、FFmpeg 滤镜图、命名规则、可见范围）
- `server/plugins/lightedit-worker.ts`
- `prisma/seed-lightedit.ts`（与 S2 共用，S1 为主）
- `scripts/lightedit-*.ts`（后端测试脚本）

### 7.2 S2：轻加工前端

负责剪辑器、二创工作台页签改造（任务列表 / AI制作 / 轻加工 / 确认入库）、AI制作「导出到轻加工」、确认入库页。

拥有：

- `app/components/light-edit/**`、`app/composables/light-edit/**`、`app/utils/light-edit/**`（`volume-db`、`text-animation`、`segment-anchor`、`combo-switch`、`subtitle-recognition`、`apng-encoder`、`word-art` 等纯计算模块的移植）
- `app/components/recreate/confirm-storage/**`
- `app/pages/recreate/[id].vue`（改为页签壳）及 `app/components/recreate/*` 里为页签改造新增的组件；`app/components/recreate/CanvasNode.vue` 只允许加「选中 / 导出到轻加工」相关改动
- `public/light-edit/**`（字体、花字纹理等静态资源）

S2 在 S1 接口完成前可以先按契约类型写 mock（放 `app/composables/light-edit/mock-api.ts`），联调时删掉。

### 7.3 S3：AI 视频全栈 + 前贴库

拥有：

- `server/api/ai-video/**`、`server/api/patch-library/**`、`server/aivideo/**`、`server/plugins/aivideo-worker.ts`
- `app/pages/material-recreation/**`、`app/pages/patch-library/**`（替换占位页）、`app/components/material-recreation/**`、`app/components/patch-library/**`、`app/composables/aivideo/**`
- `prisma/seed-aivideo.ts`
- `scripts/aivideo-*.ts`

### 7.4 共享文件（只读，改动走待办）

| 文件 | 规则 |
|---|---|
| `prisma/schema.prisma`、`prisma/migrations/**` | 只由一期修改。二期要加字段 / 表 / 索引，写进 §8 待办，集成阶段统一出一个新迁移 |
| `shared/lightedit.ts` | S1、S2 共读；要改先登记待办，经双方确认后由集成阶段改。允许各自在自己的目录里扩展类型（`interface X extends …`） |
| `shared/aivideo.ts` | S3 读；同上 |
| `server/utils/media.ts`、`ffmpeg.ts`、`media-synth.ts` | 只读；缺功能时在自己目录写辅助函数，通用的登记待办 |
| `server/routes/media/[...path].ts`、`server/api/media/upload.post.ts` | 只读 |
| `server/recreate/generate.ts`、`server/recreate/canvas-ops.ts`、`shared/canvas.ts` | 只读（S2 需要的画布字段走待办） |
| `prisma/seed.ts`、`seed-data.ts`、`seed-media.ts`、`seed-context.ts` | 只读 |
| `app/layouts/default.vue`、`nuxt.config.ts`、`package.json`、`Dockerfile`、`docker-compose*.yml`、`.env*` | 只读；要加依赖或配置写进待办（新依赖先在自己环境 `npm i --no-save` 验证） |
| `server/utils/redis.ts`（`rk`） | 只读；新 key 在自己模块里用 `agent:lightedit:*` / `agent:aivideo:*` 前缀 |

---

## 8. 开发环境

Docker（WSL2）里跑着 `agent-postgres-1`（127.0.0.1:5432，用户 / 密码 / 库 agent）和 `agent-redis-1`（127.0.0.1:6379）；本机模型服务 `127.0.0.1:11434`。不要删容器和卷，不要停模型服务。

| 子代理 | 端口 | 数据库 | Redis 库 | env 文件 | MEDIA_DIR |
|---|---|---|---|---|---|
| 主库（Docker web 在用） | 3000 | `agent` | 0 | `web/.env` | `web/.data/media` |
| S1 | 3101 | `agent_s1` | 1 | `web/.env.s1` | `web/.data/media-s1` |
| S2 | 3102 | `agent_s2` | 2 | `web/.env.s2` | `web/.data/media-s2` |
| S3 | 3103 | `agent_s3` | 3 | `web/.env.s3` | `web/.data/media-s3` |

媒体目录选的是「各自独立的 `MEDIA_DIR`（上传、渲染产物互不干扰）+ 共用种子合成缓存 `web/.data/media-seed-cache`（`MEDIA_SEED_CACHE_DIR`）」：种子文件硬链接进各自目录，第二次 seed 约 5 秒。

```powershell
cd C:\project2\agent\web
npx nuxt dev --dotenv .env.s1 --port 3101          # 开发服务器（长时间运行，请放后台）
node scripts/dev-env.mjs s1 all                     # migrate deploy + seed（也可 migrate / seed 单独执行）
node scripts/dev-env.mjs s1 smoke                   # SKIP_LLM=1 冒烟测试（服务需已启动）
node scripts/dev-env.mjs s1 check                   # 一期地基验证
npx tsx scripts/media-selftest.ts                   # FFmpeg / 合成 / 分离自检（不连库）
node scripts/dev-db-status.mjs                      # 四个库的迁移与行数
```

注意：

- PowerShell 5.1 会拦 `npm.ps1` / `npx.ps1`，请用 `npm.cmd` / `npx.cmd`，或在 `cmd /c` 里执行；含中文的处理写成 Node 脚本。
- 登录接口限流 10 次 / 分钟 / IP，连续跑多个测试脚本时间隔一分钟。
- `nuxt typecheck` 会刷 `vue-router/volar/sfc-route-blocks` 的 MODULE_NOT_FOUND 噪音，以退出码为准。
- `nuxt.config.ts` 的 `process.env.*` 在构建时求值；本地 `nuxt build` 会把 `.env` 里的 Windows FFmpeg 路径写进产物，只影响本地 preview。
- 主库的 Docker web 容器是旧镜像（没有 `/media` 路由），主库重新 seed 后容器里的新媒体地址打不开，集成阶段重建镜像后恢复。主库的媒体文件在宿主机 `web/.data/media`，容器用的是命名卷 `media`，集成后容器首次 seed 会在卷里重新合成。

---

## 9. 待办（二期需要改共享文件时登记在这里）

| # | 提出方 | 内容 | 状态 |
|---|---|---|---|
| T1 | 一期 | Docker 镜像重建与主库容器切换到新代码（含 ffmpeg 5.1 下的转场降级、drawtext 字体验证） | 集成阶段 |
| T2 | 一期 | `scripts/_sample.ts` 是一期调试时生成的临时脚本（终端策略禁止删除文件），集成阶段删除 | 集成阶段 |
| T3 | 一期 | 前贴库「前贴分析」（原 `POST {id}/analysis`）没有专用表：建议复用 `AiVideoTask`（新能力 `PREROLL_ANALYSIS`，结果放 `resultSummary`），需要 S3 确认后改契约 | 待 S3 确认 |
| T4 | 一期 | 已投放素材的消耗统计用 `MaterialDailyReport`，渠道取 `Material.channel`（种子按序分配）；如需按渠道拆分日报要加列 | 观察 |
| T5 | 一期 | `Dockerfile`（apt 装 ffmpeg、fonts-wqy-microhei，复制 `shared/`、`server/utils/` 给种子脚本用）和 compose 的 `media` 卷、`NUXT_MEDIA_*` 变量已改但镜像未重建、未在容器里跑过 seed；容器内是 FFmpeg 5.1，需要验证 `gradients` 源和 drawtext 中文 | 集成阶段 |
| T6 | 集成 | **模块文档**：约定、模板、索引脚本已就绪（`docs/modules/README.md`、`web/scripts/docs-index.mjs`）。S1、S2、S3 完成功能后，由集成阶段启动文档子代理补齐每个页面、组件、模块、接口组、后台任务的文档，验收标准 `node scripts/docs-index.mjs --check --strict` 通过。二期三个子代理开工时指令里没有这条，不要求它们写 | 集成阶段 |

---

## 10. 一期验证记录

（2026-12-22，Windows 本机，FFmpeg 9.1 essentials（gyan.dev），Node 24.13，PostgreSQL 17 / Redis 7 在 Docker）

| # | 项 | 结果 |
|---|---|---|
| 1 | `npx nuxt typecheck` | 退出码 0（只有 `vue-router/volar/sfc-route-blocks` 噪音） |
| 1 | `npx nuxt build` | 退出码 0（Nitro 产物 11.8MB） |
| 2 | 迁移 | `agent`、`agent_s1`、`agent_s2`、`agent_s3` 都已执行 `20261201000000_init` + `20261222000000_lightedit_aivideo_foundation` |
| 2 | seed 耗时 | 首次（缓存为空，合成 109 个媒体文件）**51.3 秒**；之后每个库 **4.7~4.9 秒**（复用缓存 109 个）。四个库数据一致：投放日报 28233 行、正片 12、素材视频 19、BGM 10、字体模板 7、前贴 3、语言 12、产品线 11、MediaFile 109 |
| 3 | dev server | `npx nuxt dev --dotenv .env.s1 --port 3101` 3.6 秒就绪，验证后已关闭 |
| 3 | `/media` Range | `bytes=0-1023` → 206、`Content-Range: bytes 0-1023/1774917`、`video/mp4`、`Accept-Ranges: bytes`、`Cache-Control: public, max-age=31536000, immutable`；开放结尾、后缀范围 → 206；越界 → 416；`If-None-Match` → 304；HEAD → 200 |
| 3 | 防穿越 | `..%2F`、`%2e%2e`、`../`、`..%5C`、`C:%5C…`、`.seed-cache/`、不存在的文件 → 全部 404（用原始 HTTP 路径测试） |
| 3 | 上传 | mp4 → `kind=video, 540×960, durationMs=6000, md5` 正确，可经 `/media` 再 ffprobe；png → `kind=image, 720×1280, durationMs=null`；按 `yyyy/mm/<uuid>.<ext>` 存放；未登录 401、`.exe` 400、png 改名 mp3 400；中文文件名正确 |
| 3 | 种子媒体 ffprobe | 正片 12 集全部立体声、540×960、时长与脚本一致（48/55/42/60/51/45、52/44/58/47/40/56 秒）；素材视频 19 条全部立体声、15~30 秒 |
| 3 | 人声 / 音乐分离（正片 860282 EP1，导出 mid.wav / side.wav 后测 RMS） | 无台词间隙：原混音 -24.5、中置 -87.2、两侧 -24.5 dBFS → **中置路音乐比原混音低 62.7 dB**；台词段：中置 -16.8（比间隙高 70.4 dB）、两侧 -24.4（与间隙相差 0.1 dB，人声不在两侧） |
| 3 | mock 视频任务 | `mock-video-v1`、9:16、720p、5 秒 → 结果 `/media/2026/12/<uuid>.mp4` + jpg 封面；ffprobe：h264 / aac 立体声、720×1280、5000ms；个人资产同步 |
| 3 | 自检 `scripts/media-selftest.ts` | 全部通过：10 个滤镜可用、xfade 58 种、12 秒视频合成 0.8 秒、BGM / PNG / 封面正常 |
| 4 | `scripts/smoke-test.ts`（`SKIP_LLM=1`，`BASE_URL=http://localhost:3101`，`DATABASE_URL` = agent_s1） | 全部通过（基础 7 项、数据分析助手、二创工作台 8 项含 mock 生成与失败退积分、创作助手 3 项） |
| 4 | `scripts/e2e-extra.ts` | 未运行：依赖假模型 `fake-ollama.mjs` 占用 11434，而本机 11434 上跑着真实模型服务（不能停） |

验证脚本：`scripts/foundation-check.ts`（第 3 项，`node scripts/dev-env.mjs s1 check`），`scripts/media-selftest.ts`，`scripts/dev-db-status.mjs`。
