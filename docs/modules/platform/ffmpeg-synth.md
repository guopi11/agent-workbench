---
title: FFmpeg 工具与媒体合成
type: module
summary: FFmpeg 路径探测、runFfmpeg / probe、xfade 转场与字体探测、滤镜转义，以及用 FFmpeg 合成视频 / 图片 / BGM 的 mock 生成器
files:
  - server/utils/ffmpeg.ts
  - server/utils/media-synth.ts
  - server/routes/mock-media/
apis:
  - ANY /mock-media/:file
env: [FFMPEG_PATH, FFPROBE_PATH, MEDIA_FONT_FILE]
keywords: [FFmpeg, ffprobe, drawtext, 中文字体, fontFile, xfade, 转场, listXfadeTransitions, gradients, aevalsrc, 媒体合成, mock 生成, 种子, 人声分离, 可分离音频, filterArgs, 滤镜转义, runFfmpeg, 封面, 占位图, SVG, mock-media, 微软雅黑, 文泉驿]
related: [platform/media-storage.md, data/seed-data.md, platform/platform-overview.md]
owner: 集成
updated: 2026-12-22
---

# FFmpeg 工具与媒体合成

## 职责与边界
- `ffmpeg.ts`：找到 FFmpeg / ffprobe、运行它们、探测当前构建的能力（滤镜、xfade 转场）、找中文字体、转义滤镜参数。
- `media-synth.ts`：不依赖任何外部服务，用 FFmpeg 合成「像真的一样」的视频、图片、BGM 和封面。二创生成（mock 生成器）、种子数据、字幕识别与人声分离的 mock 都靠它提供带台词、可分离音轨的真实媒体。
- 两个文件**不依赖 Nitro 运行时**，种子脚本（tsx）直接 import。`media.ts` 的落盘与入库见 [媒体存储](media-storage.md)，转场与渲染流水线在轻加工自己的文档里。
- `/mock-media/:file`（`server/routes/mock-media/[file].ts`）是更早的占位图路由，输出 SVG；找不到 FFmpeg 时种子数据也退回它。

## 文件地图
| 文件 | 职责 |
|---|---|
| `server/utils/ffmpeg.ts` | `ffmpegPath()` / `ffprobePath()`、`runFfmpeg`、`probe`、`listFilters` / `hasFilter`、`listXfadeTransitions`、`fontFile`、`filterValue` / `filterPath` / `filterArgs` / `drawtextText`、`measureRmsDb`、`ffTime` |
| `server/utils/media-synth.ts` | `renderVideo` / `renderImage` / `renderAudio` / `renderCover`（写到指定路径，不入库）；`synthVideo` / `synthImage` / `synthAudio` / `extractCover`（渲染后落盘并写 `MediaFile`） |
| `server/routes/mock-media/[file].ts` | `/mock-media/<id>.svg?kind=&label=`，按 ID 生成固定配色的 SVG |

## FFmpeg 路径探测
| 项 | 顺序 |
|---|---|
| ffmpeg | `process.env.FFMPEG_PATH` → `runtimeConfig.ffmpegPath` → PATH 里的 `ffmpeg` |
| ffprobe | `FFPROBE_PATH` → `runtimeConfig.ffprobePath` → **与 ffmpeg 同目录的 ffprobe**（只在 `FFMPEG_PATH` 是完整路径且那个文件存在时） → PATH 里的 `ffprobe` |

- 本机开发用 `node verify/fetch-runtime.mjs ffmpeg` 下载（gyan.dev 9.1，放在 `.runtime/ffmpeg`），把 `paths.json` 里的路径填进 `web/.env`。Docker 镜像用 apt 的 FFmpeg（Debian bookworm 为 5.1），在 PATH 上，路径留空即可。
- 读取 `process.env` 优先于 `runtimeConfig`（种子脚本里没有 `useRuntimeConfig`），详见 [平台总览](platform-overview.md)。
- 没有 FFmpeg 时：`spawn` 失败会抛 `FfmpegError`（`reason: 'spawn'`，文案「无法启动 ffmpeg（路径）」）；种子脚本先探测，探测不到就退回 SVG 占位图并**跳过**正片、素材视频、BGM、前贴库示例，见 [种子数据](../data/seed-data.md)。

## runFfmpeg
- 自动加 `-hide_banner -nostdin -progress pipe:1 -nostats -loglevel <level>`，调用方只写输入输出；要覆盖输出文件自己加 `-y`。默认日志级别 `warning`。
- 进度来自 `-progress` 的块，约每 0.5 秒一次；`ratio` 只有传了 `totalDurationMs` 才有。取 `out_time_us`，没有再取 `out_time_ms`（历史上这个字段的单位其实也是微秒）。
- 默认超时 30 分钟，到点 `SIGKILL`。`signal`（`AbortSignal`）触发取消。
- 失败统一抛 `FfmpegError`，`reason` 是 `exit` / `timeout` / `aborted` / `spawn`；`message` 里带 stderr 末尾 4KB，可以直接写进任务的 `errorMessage`。
- 成功时也返回 `stderrTail`，`measureRmsDb` 就靠 `-loglevel info` 读 `astats` 的输出。

## probe
`ffprobe -print_format json -show_format -show_streams`，返回 `durationMs`、宽高、帧率、音轨、旋转等。注意：
- **图片的 `durationMs` 为 `null`**（按 `image2` / `png_pipe` 等格式名或 png / mjpeg 单帧判断）。
- 手机竖拍视频带 90° 旋转标记时，返回的宽高已经按旋转互换。
- `pathOrUrl` 可以是 http(s) 地址，默认 30 秒超时。

## 构建能力探测（进程内缓存）
- `listFilters()`：解析 `ffmpeg -filters`。
- `listXfadeTransitions()`：解析 `ffmpeg -h filter=xfade` 里 `transition` 选项下的取值，**不含 `custom`**。本机 FFmpeg 9.x 有 58 种；Docker 里 5.1 少 `cover`、`reveal`、`wind` 等，轻加工渲染按这个列表挑支持的转场，没有就降级成 `fade` 并写 warning，见轻加工渲染文档。
- 解析依赖帮助文本的缩进格式（选项行缩进 2~4 个空格，取值行至少 5 个）。FFmpeg 改了帮助输出格式时，列表会变成空，**所有转场静默降级成 `fade`**。
- 失败不缓存（下次再探测），成功后整个进程生命周期不再变；换了 FFmpeg 需要重启。
- 按 PROGRESS，Docker 里 5.1 的转场降级和 drawtext 中文字体还没有在新镜像里实测，在集成待办里。

## drawtext 的中文字体
`fontFile()` 按顺序找第一个存在的文件：`MEDIA_FONT_FILE` → `C:\Windows\Fonts\msyh.ttc`（微软雅黑）→ `simhei.ttf` → `/usr/share/fonts/truetype/wqy/wqy-microhei.ttc`（Dockerfile 安装 `fonts-wqy-microhei`，compose 里把 `MEDIA_FONT_FILE` 也指过去）→ `wqy-zenhei.ttc` → `NotoSansCJK-Regular.ttc`。
- 找不到返回 `null`，`drawtext` 不传 `fontfile`，用 fontconfig 默认字体，**中文会显示成方框**，FFmpeg 本身不会报错。
- 结果缓存一次，改了 `MEDIA_FONT_FILE` 要重启进程。`MEDIA_FONT_FILE` 指向不存在的文件时不会报错，直接落到后面的候选。
- `.ttc` 是字体集合，FFmpeg 取第一个字体。

## 滤镜转义（最容易出错的地方）
filtergraph 有两层转义：选项层（`\ ' :`）和滤镜图层（`\ ' [ ] , ;`）。手写引号一定会在某个字符上出问题（Windows 路径里的 `C:`、文本里的逗号和冒号）。**一律用这几个函数**：

| 函数 | 用途 |
|---|---|
| `filterArgs({ k: v, ... })` | 拼成 `k1=v1:k2=v2`，值逐个转义，`undefined` / `null` 跳过；`fontfile`、`textfile` 自动按路径处理；键以 `raw:` 开头表示值已手工转义 |
| `filterValue(v)` | 单个值两层转义（不加引号） |
| `filterPath(p)` | 路径：反斜杠改正斜杠，再转义（`C:/x` 的冒号会被转义） |
| `drawtextText(text, keepExpansion)` | `drawtext` 的 text；要 `%{pts}` 之类展开时传 `true`，文字里的 `%` 会转成 `\%` |

`drawtext` 显示用户文字时必须自己传 `expansion: 'none'`（`filterArgs` 不会自动加），否则文字里的 `%` 和 `\` 会被当成展开语法。`media-synth.ts` 里所有用户文字都传了；只有时间码用 `expansion: 'normal'`。

## 媒体合成

### 视频 `renderVideo`
- 输出 mp4：H.264（`libx264 veryfast crf 27 yuv420p`，GOP = 2 × 帧率）+ AAC 128k 立体声 44.1kHz，`+faststart`。默认 25 帧 / 秒。
- 背景：`gradients` 源（两色，`speed=0.012` 缓慢旋转，所以画面不是静止的），颜色和 `seed` 由标题 + 副标题的 md5 决定，同样的标题永远同样的画面；给了 `backgroundImage` 就改用图片（缩放加居中裁剪）。12 组调色板按同一个哈希选。
- 文字：标题、副标题、每句台词各一个 `drawtext`（台词用 `enable=between(t,开始,结束)` 控制显示），右下角时间码。中英文折行用 `wrapText` 按字宽粗略估算，不是真实排版测量。
- 台词排时间 `layoutTranscript`：从 0.6 秒开始；每句时长按字数估算（中日韩每字 0.22 秒 + 每个英文词 0.38 秒，限制在 1.4~4.5 秒），句间留 0.5 秒；放不下时等比压缩，有富余时均匀铺开。也可以直接传 `{ startMs, endMs, text }` 数组。
- 超时：`max(120 秒, 时长 × 10 秒)`。

### 可分离的音轨（为人声分离和字幕识别的 mock 而设计）
音频是立体声，L = V + M，R = V − M：
- V（人声）：随台词节奏起落的调制音，两个声道**同相**，即「中置」；每句音高轮换。
- M（音乐）：按风格的和弦进行，两个声道**反相**，即「两侧」。

所以人声分离 mock 用中置和两侧就能完全分开：人声 `pan=mono|c0=0.5*c0+0.5*c1`，音乐 `pan=mono|c0=0.5*c0-0.5*c1`。`measureRmsDb(input, { pan })` 用同样的表达式测 RMS，`scripts/media-selftest.ts` 靠它验证分离度。
- 台词时间轴写进 `MediaFile.meta.transcript`（`[{startMs,endMs,text}]`），字幕识别 mock 直接把它当识别结果；`meta.synth` 记合成参数，`separable` 表示是否带音乐。
- 注意与真实人声分离模型的区别：这只对本模块合成的音频有效，上传的真实视频走不通。
- 不带音乐（`music: false`）时 V|V，两个声道完全相同。

### 其他
- `renderImage`：单帧 PNG（`format=rgb24`），超时 60 秒。
- `renderAudio`：8 种风格（`calm`、`tense`、`upbeat`、`sad`、`epic`、`romantic`、`suspense`、`electronic`），两个声道**相同**（BGM 不需要分离），结尾淡出 `min(2, 时长/4)` 秒；`mp3`（`libmp3lame 160k`）或 `m4a`。
- `renderCover` / `extractCover`：抽一帧存 jpg，默认第 1 秒；视频短于 1.2 秒取第 0 秒；`extractCover` 在指定秒数失败时再试第 0 秒。入库时 `source = 'cover'`。
- 高层 `synthVideo` / `synthImage` / `synthAudio`：渲染到临时目录 → `saveFile`（移动而不是复制）→ 写 `MediaFile`，`source` 默认 `generated`。

### 谁在调用
| 调用方 | 用到 |
|---|---|
| `server/recreate/generate.ts`（二创生成 mock） | `synthImage`、`synthVideo`、`extractCover` |
| `server/lightedit/render/worker.ts`（渲染完成后取封面） | `extractCover` |
| `server/lightedit/dev-assets.ts` | `fontFile`、`filterArgs`、`runFfmpeg` |
| `server/lightedit/subtitle-service.ts` | 只引用 `TranscriptLine` 类型 |
| `prisma/seed-media.ts`（种子） | **直接用 `render*`**（不入库，自己做缓存和哈希链接）；`probe`、`ffmpegPath` |

## /mock-media/:file
- 不限方法、不要求登录。`file` 去掉 `.svg` 后取前 64 个字符当 ID，ID 的哈希决定 8 组调色板之一和装饰圆位置。
- 查询参数：`kind=video` 时画播放标记（其他值都按图片）；`label` 最多 20 个字符，会做 XML 转义。
- 没有 `label` 时：ID 是 36 位 uuid 就去查 `GenerateResult`，显示它任务提示词的前 18 个字；否则显示 ID 前 8 位。所以这个路由**凭一个 `GenerateResult.id` 无需登录就能读到那条提示词的前 18 个字**（uuid 不可猜，风险有限）。
- 输出 540×960 的 SVG，`Cache-Control: public, max-age=86400`。
- 现状：种子里已投放素材的 `coverUrl`、FFmpeg 不可用时的所有占位图、旧数据里的 `/mock-media/*.svg` 都走这里。剪辑器不能把它当视频用。

## 与原版的差异
| 原版 | 现在 |
|---|---|
| 生图 / 生视频调用 Seedance 等付费接口；剪辑渲染用火山 SDK | 生成结果用本模块合成，耗时 3~15 秒，无外部依赖；渲染用本机 FFmpeg |
| 字幕识别、人声分离是真实服务 | mock：台词取自 `meta.transcript`，分离靠中置 / 两侧；留 whisper / demucs 桩 |

## 测试
- `npx tsx scripts/media-selftest.ts`：FFmpeg 路径与滤镜、合成视频 / 图片 / BGM / 封面、ffprobe、人声与音乐可分离性；不连数据库，写临时目录，退出码非 0 表示失败。
- `scripts/foundation-check.ts`：需要 dev server，覆盖 `/media` Range、上传、种子媒体的 ffprobe 检查、分离度。

## 排查
- 合成出的视频里中文是方框 → `fontFile()` 返回了 `null` 或字体不含中文：确认 `MEDIA_FONT_FILE` 或系统字体存在；容器里确认安装了 `fonts-wqy-microhei`。
- `无法启动 ffmpeg（ffmpeg）` → PATH 里没有，设 `FFMPEG_PATH`；`ffprobe` 找不到时先看 `FFPROBE_PATH`，再看是否与 ffmpeg 同目录。
- 报错带「No such filter: gradients」之类 → 当前 FFmpeg 构建没有 `gradients` 源（太旧或被裁剪过）；跑一遍 `scripts/media-selftest.ts` 确认，换完整构建。
- 所有转场都变成了淡入淡出 → 看 `listXfadeTransitions()` 返回值是否为空（帮助输出格式变了），再看是不是 5.1 的构建。
- 滤镜报「Error parsing filterchain」→ 手写了引号或路径；改用 `filterArgs` / `filterPath`，Windows 路径尤其要走 `filterPath`。
- 改了合成逻辑，但种子里的视频没变 → 种子缓存按「参数 + `SYNTH_VERSION`」哈希，不看代码；改了画面或音频算法要调大 `prisma/seed-media.ts` 里的 `SYNTH_VERSION`，见 [种子数据](../data/seed-data.md)。
- `/mock-media/...` 返回 SVG 而不是视频 → 这是旧占位路由，真实媒体地址以 `/media/` 开头。
