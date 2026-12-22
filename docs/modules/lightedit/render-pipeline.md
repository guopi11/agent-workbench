---
title: 渲染管线
type: module
summary: 导出请求 → mp4 的 FFmpeg 流水线：两阶段、非交叠转场与降级、文字 PNG overlay 与动画、模糊、音频混合、进度与警告
files:
  - server/lightedit/render/pipeline.ts
  - server/lightedit/render/anim.ts
  - server/lightedit/render/transitions.ts
tables: []
env: [FFMPEG_PATH, FFPROBE_PATH, MEDIA_DIR, LIGHTEDIT_SEGMENT_CONCURRENCY, LIGHTEDIT_X264_PRESET, LIGHTEDIT_DEBUG_GRAPH, LIGHTEDIT_RENDER_CACHE_HOURS, LIGHTEDIT_RENDER_CACHE_MAX_MB]
keywords: [渲染, 滤镜图, filter_complex, xfade, 转场, 转场降级, fade, overlay, 文字PNG, 烘焙文字, 动画, popIn, geq, gblur, 模糊, amix, alimiter, 音频混合, 阶段缓存, render-cache, 火山, VolcEditResources, HighlightVolcEditVendor, EditParam, 合成, 进度]
related: [lightedit/render-worker.md, lightedit/export-tasks.md, lightedit/backend-common.md, lightedit/shared-contract.md, platform/media-storage.md]
owner: S1
updated: 2026-12-22
---

# 渲染管线

## 职责与边界
- 一个纯函数式入口 `renderExport(req, opts)`：输入规范化后的导出请求，输出一个 mp4 和一份报告（`warnings`、耗时、缓存命中数）。**不访问数据库**，所以 worker 和调试脚本（`scripts/lightedit-render-try.ts`）共用同一份代码。
- 不做：任务领取、租约、重试（见 [后台 worker](render-worker.md)）；入库、封面（worker 调 `saveFile` / `extractCover`）；**渲染用户文字**。
- 文字全部由前端烘焙成透明 PNG，走 `pictures[]`，后端只做定位、叠加和动画。`titles[]`（原生文字）被忽略并写一条 warning。花字也由前端用 Canvas 烘焙，不再依赖火山 SDK。
- 原版用火山引擎的 `SubmitDirectEditTaskAsync` 提交 `EditParam`，由云端合成。这里改成本机 FFmpeg，转场、动画只能用 `xfade` / `overlay` / `geq` 近似，差异见下文。

## 文件地图
| 文件 | 职责 |
|---|---|
| `render/pipeline.ts` | 探测 → 阶段 A（逐段归一化，带缓存）→ 阶段 B（单次 `filter_complex` 合成）；`fitFilter`、`blurSigma`、`cleanRenderCache` |
| `render/transitions.ts` | 11 个转场 key → `xfade` 参数；`custom` 表达式；降级与 warning |
| `render/anim.ts` | 图片 / 文字 PNG 的入场出场动画 → 逐帧滤镜 + overlay 坐标表达式 |

## 两阶段与进度
| 阶段 | `renderStage` | 进度 | 做什么 |
|---|---|---|---|
| 探测 | `probe` | 1 | 解析每个片段、图片、音频地址，ffprobe，算转场与叠加层计划 |
| 阶段 A | `segments` | 5 → 45 | 每个片段产出两个中间文件，按内容哈希缓存 |
| 阶段 B | `compose` | 45 → 95 | 一条 ffmpeg 命令合成所有轨道 |
| 收尾 | `finalize` | 96 | 由 worker 补：落盘到 `MEDIA_DIR`、写 `MediaFile`、抽封面 |
| 完成 | `done` | 100 | worker 写 |

`report()` 取历史最大值并封顶 95，进度不会回退。阶段 A 内按片段时长加权；阶段 B 按 ffmpeg 的 `out_time / 总时长`。**为什么拆两阶段**：阶段 A 的结果和图片、文字、模糊、BGM 都无关，退回重做后只改了叠加层时，片段不用重新编码。

## 时间轴：转场不缩短总时长
这是本模块最重要的约定（前端预览按同一口径画）。成片总时长 = Σ 片段时长，不因转场而缩短，**视频以切点为中心做转场，音频不交叉**。

```
片段A [a0 ────────── a1]        切点 = A 的结尾 = B 的开头
片段B            [b0 ────────── b1]

转场时长 d，则：
  A 的视频多取尾部 d/2   → [a0, a1 + d/2]
  B 的视频多取头部 d/2   → [b0 - d/2, b1]
  xfade offset = 切点 - d/2，重叠 d 秒；输出时长不变
  音频：A [a0, a1] 与 B [b0, b1] 直接拼接，不展宽，不交叉淡化
```

要点：
- 源里没有那 d/2 帧（片段贴着源开头或结尾）时，用 `tpad` 克隆首 / 尾帧补。
- 多个切点依次折叠：第 k 次 `xfade` 的 `offset = 已累计时长 − d/2`。无转场的切点用 `concat`。
- 渲染期转场时长再夹一次：`min(3, 左段时长, 右段时长)`，**小于 0.1 秒直接改硬切**。所以一个短于 0.1 秒的片段（渲染允许的最短片段是 0.05 秒）旁边的转场会静默变成硬切，没有 warning；0.15 秒的片段旁边转场时长被压到 0.15 秒，仍然保留。
- 最后一个片段上的转场忽略。
- 原版（火山云端合成）的转场是否交叠在分析文档里没有确认；这是新项目定下的口径（设计文档 §1 与 `TRANSITION_TIMELINE`），别改成交叠，否则前端预览会和成片对不上。

## 阶段 A：逐段归一化与缓存
每个片段产出两个文件，放在 `MEDIA_DIR/.render-cache/`（`.` 开头，`/media` 路由不会暴露它）：

| 文件 | 内容 | 缓存键包含 |
|---|---|---|
| `v_<md5>.mkv` | 视频，无音轨。截取窗口含转场补帧，统一 fps 与画布尺寸，H.264 `crf 15 -preset veryfast -g F -bf 0` | `RENDER_VERSION`、源（本地用 路径 + 大小 + mtime，外链用 URL）、窗口、画布尺寸、fps、`tpad` 长度 |
| `a_<md5>.wav` | 音频，`[start, end]`，48kHz 立体声 float WAV，已套音量与淡入淡出 | `RENDER_VERSION`、源、起止、音量、淡入淡出、源是否有音轨 |

- **改音量只会让音频缓存失效**，视频缓存不受影响，因为两者键不同。
- **改滤镜图逻辑要把 `RENDER_VERSION` 加 1**，否则会命中旧缓存；种子成片缓存也靠它失效。
- 画布适配 `fitFilter`：源与画布宽高比相差 ≤ 5% 直接拉伸铺满，否则等比缩小居中补黑边（letterbox）；源尺寸未知时拉伸。ffprobe 报告的宽高已经处理过旋转。
- 没有音轨的源用 `anullsrc` 补静音；音频用 `apad` + `atrim` 保证长度正好是 `[start, end]`，源比标称时长短也不会让整条时间线错位。
- 音量 > 1 时额外加 `alimiter`。
- 并发 `LIGHTEDIT_SEGMENT_CONCURRENCY`（默认 2，1~8）个片段同时处理。
- 外链源加 `-reconnect` 系列参数，并重试 3 次；本地源不重试。
- 缓存命中数写进 `resultMeta.cacheHits`（一个片段最多 2 次：视频 + 音频）。
- **缓存没有自动清理**：`cleanRenderCache()`（默认删 48 小时没用到的，总量超 5GB 从最旧的删）已实现，但代码里没有任何地方调用它。长期运行要自己定期调。

## 阶段 B：合成滤镜图
滤镜图写进工作目录的 `graph.txt` 再交给 ffmpeg，避免 Windows 命令行长度限制。参数名随版本：FFmpeg 主版本 ≥ 7 用 `-/filter_complex`，否则用 `-filter_complex_script`。版本取自 `ffmpeg -version` 的首行；识别不出来（例如日期命名的 git 构建）按 7 处理。

输入顺序固定：所有片段视频 → 所有片段音频 → 图片 / 文字 PNG → BGM / 人声。

节点命名：
| 标签 | 含义 |
|---|---|
| `sv{i}` | 第 i 个片段视频（`setpts`、`fps`、`yuv420p`） |
| `vx{k}` | 第 k 个切点合并后的视频 |
| `mb/mm/mk/mo{i}` | 第 i 个模糊区域的 split、裁剪、模糊、叠回 |
| `pp{j}` / `po{j}` | 第 j 个图片处理后的流 / 叠加后的视频 |
| `vout` | 最终视频 |
| `am` | 片段原声拼接结果 |
| `bg{k}` | 第 k 条 BGM / 人声处理后的流 |
| `aout` | 最终音频 |

编码：视频 `libx264 -b:v {bitrate}k -maxrate 1.25×  -bufsize 2×  -r F -g 2F -pix_fmt yuv420p`，`-preset` 取 `LIGHTEDIT_X264_PRESET`（默认 `veryfast`）；音频 AAC 128k 48kHz 立体声；`-t 总时长 -movflags +faststart`。调试时设 `LIGHTEDIT_DEBUG_GRAPH=<文件路径>`，每次渲染会把输入参数和完整滤镜图写进去。

## 转场（`transitions.ts`）
11 个 key（`alternateExit`、`rotateZoom`、`spreadOpen`、`hexagon`、`glitchTransition`、`flyingEye`、`dreamZoom`、`cubeTransition`、`lensTransition`、`sunsetTransition`、`circleAlternate`）对应火山的 11 种转场。选择顺序：

1. **custom 表达式**：只有 `hexagon`（六边形距离场展开）和 `sunsetTransition`（交叉淡化 + 中段暖橙叠加）有，且当前 FFmpeg 的 `xfade` 支持 `expr` 才用（启动后第一次探测，结果缓存在进程里）。表达式按 YUV 4:4:4 逐像素算，所以前后两路先转 `yuv444p`，合成后转回 `yuv420p`。表达式里**不能用 `st()/ld()`**，`xfade` 是切片多线程，变量会被多个线程同时写。
2. **候选列表**：取 `shared/lightedit.ts` 里 `TRANSITIONS[].xfade` 候选里第一个当前构建支持的（`listXfadeTransitions()`）。
3. **兜底 `fade`**，并写 warning：`第k个切点：转场「名称」在当前 FFmpeg 构建里没有可用的 xfade 实现（候选 a/b），已降级为 fade`。

| 环境 | 差异 |
|---|---|
| 本机 gyan.dev 9.1 | 58 种 `xfade`，候选基本都命中 |
| Docker 里 Debian 的 5.1 | 缺 `cover / reveal / wind` 等，部分转场降级为 `fade`；`custom` 是否可用由运行时探测决定 |

降级是**静默成功**：任务仍是 2，只在 `resultMeta.warnings` 里留痕。要确认线上到底降了几个，看 `ExportTask.resultMeta.warnings`。

## 图片与文字 PNG overlay
每个 PNG 经过：`format=rgba` → `scale` → （透明度 < 1 时 `colorchannelmixer=aa`）→ `loop=-1:size=1`（单帧无限循环）→ `setpts=N/F/TB+起点/TB`（挪到成片时间轴）→ `trim=end` → 动画滤镜 → `overlay`（`enable=between(t,起,止)`，`eof_action=pass`）。

坐标口径：
- `xPos / yPos` 是**中心点**，画布百分比，缺省 50；左上角 = 中心 − 宽高 / 2，取整。
- `width` 是画布宽度的百分比（缺省 30，夹到 0.1~400）；`height` 给了就按画布高度的百分比，没给按图片自身宽高比算。
- 叠放顺序按 `zIndex` 升序，同值按数组顺序。缺省：文字（`source = 'text'`）100，图片 0。
- 起止时间夹到 `[0, 总时长]`，时长不足 1 帧的跳过并写 warning。
- 外链图片先下载到工作目录（≤ 50MB，3 次重试）；本站图片直接读。

### 动画（`anim.ts`）
语义对齐原版前端预览的 CSS keyframes。

| 预设 | 实现 |
|---|---|
| `fadeIn / gradualIn`、`fadeOut / gradualOut` | `fade=alpha=1`。`gradual*` 是 `fade*` 的别名 |
| `slideIn*`、`slideOut*` | overlay 坐标表达式：从自身宽 / 高的 100% 偏移处滑入，入场用二次缓出，出场用二次缓入，同时淡入淡出 |
| `zoomIn / zoomOut` | `scale eval=frame` 以中心缩放 + `pad` 补回固定尺寸，同时淡入淡出 |
| `popIn / popOut` | 缩放曲线 0.3 → 1.12 → 0.96 → 1（入）、1 → 1.12 → 0.2（出），外框 `pad` 到 1.12 倍并反向挪 overlay 坐标保证中心不动；透明度只在入场前 60% / 出场后 70% 变化 |
| `wipe*`、`featherWipe*`、`circle*` | `geq` 逐像素改 alpha 的蒙版（近似），羽化宽度占 30% |
| `dissolve*` | 透明度渐变（近似，和原版预览一致） |

规则：
- 只给了预设没给时长，**后端缺省 1.0 秒**（界面上的缺省 0.5 秒是前端的事）；时长下限 0.05。
- 入场 + 出场 ≥ 展示时长时，两者按 `0.9 × 展示时长` 等比压缩，并写 warning。
- 在入场位置给了出场预设（或反过来）按「无」处理，**没有 warning**。不认识的预设名在 schema 层就变成 `undefined`，同样没有提示。
- 近似实现的 20 个预设（`circle*`、`dissolve*`、`wipe*`、`featherWipe*`）每个用到的都会写 `<标签> 的动画「x」为近似实现（…）`。
- `scale`、`overlay` 表达式里的时间变量是 `t`，`geq` 里是 `T`；两者都是帧时间戳，因为图片流已经 `setpts` 到成片时间轴上。

## 模糊
区域按画布百分比换算后取偶数并裁进画布；`crop` 出区域 → `gblur` → 在 `enable=between(t,起,止)` 内叠回原位。`sigma = 强度 × 0.4 × (输出高 / 480)`，对应前端预览的 `blur(强度 × 0.4px)`（以 480px 画面高为基准）。强度 0、区域为空、时间段为空的会跳过，空区域和空时间段写 warning。

坐标一律是 0~100 的数值，**不再像原版那样把 ≤ 1 的值当比例**（原版 `x = 0.5` 会被当成 50%）。

## 音频混合
1. 片段原声（阶段 A 的 WAV）`concat` 成 `am`。
2. 每条 BGM / 人声：`aresample=48000` → 立体声 → `apad` + `atrim` 到精确时长 → `volume` → 淡入淡出 → `adelay` 到成片时间轴上的起点。素材内偏移 `audioStartTime` 通过输入参数 `-ss` 实现。
3. `amix inputs=N+1 duration=first dropout_transition=0 normalize=0`，再 `alimiter limit=0.98`。

要点：
- `normalize=0`：默认的 `amix` 会把每路除以路数并在某路结束时重新抬升音量，音量会在时间线上忽高忽低。关掉后音量就是各轨 `volume` 的线性叠加，靠最后的限幅器防爆音。
- `duration=first`：以片段原声为准，BGM 超出的部分不会拖长成片。
- 实际时长 = `min(duration, 总时长 − 起点, 素材剩余时长)`。**不循环**：BGM 比请求的短就在末尾静音（契约里 `loop` 恒为 false，渲染端也不读它）。
- BGM 与人声轨在渲染端完全等价（`track` 只影响警告里的名称），分轨只是前端的概念。
- 没有音轨的 BGM / 人声素材报错（不可重试）。

## 警告与错误
`warnings` 去重后写进 `ExportTask.resultMeta.warnings` 和成片 `MediaFile.meta.warnings`。目前会产生的：转场降级、转场 key 不支持、动画近似、动画压缩、`titles[]` 被忽略、叠加层时间段为空被跳过。

抛 `RenderError`（文案是中文，直接展示在 `errorMessage`），`retryable = false` 的不会重试：片段为空、地址无效或文件不存在、没有视频画面、时间超出 / 不合法、图片无法解析、音频无音轨、已取消。可重试的（默认）：片段探测失败、图片下载失败、阶段 A 的 ffmpeg 失败。

**阶段 B 的 ffmpeg 失败抛的是 `FfmpegError`，不是 `RenderError`，worker 把它当可重试处理**。所以一个确定性的滤镜图错误会白白重试 3 次，每次都要重走阶段 B；排查时看最后一次的 stderr 尾部即可。

## 与原版的差异
| 项 | 原版（火山） | 这里 |
|---|---|---|
| 合成位置 | 云端，轮询回调 | 本机 FFmpeg，同进程 |
| 转场时长 | 云端语义，未确认是否交叠 | 非交叠，总时长不变，音频不交叉 |
| 转场效果 | 11 种原生 | `xfade` 近似，其中 2 种有 custom 表达式，缺失时降级 `fade` |
| 文字 | 部分原生文字 + 部分烘焙 PNG | 全部烘焙 PNG，后端不画字 |
| 动画 | 原生 | 20 个预设是近似实现 |
| 模糊坐标 | ≤ 1 当比例 | 统一 0~100 |
| 音频 | 云端混音 | `amix normalize=0` + `alimiter` |

## 测试
- `scripts/lightedit-api-test.ts` 会真的触发两条渲染。
- `scripts/lightedit-render-try.ts [envName=s1]`：不连库、不起服务，用 `MEDIA_DIR/seed` 里的素材拼一条带转场、文字动画、图片、模糊、BGM 的时间线，输出到 `.data/lightedit-try.mp4`。
- `scripts/lightedit-frames.ts <video> <out.png> <t1,t2,...>`：按时间点抽帧拼成横排缩略图，用来肉眼检查转场与动画。
- `scripts/lightedit-debug.ts`：单独验证某段 overlay 滤镜写法。

## 排查
- 成片没有转场效果或转场不对 → 看 `resultMeta.warnings` 有没有「已降级为 fade」；Docker 里 FFmpeg 5.1 少一部分 `xfade`。
- 动画「不对」→ 先看是不是 20 个近似预设之一；再看入场、出场时长是否被 0.9 倍压缩；再看是不是把出场预设放在了入场位置（被静默当成无）。
- 文字位置偏 → 确认前端传的 `xPos / yPos` 是中心点百分比，`width` 是画布宽百分比；PNG 自身尺寸只用来算宽高比。
- 文字或图片没出现 → 时间段落在成片之外会被跳过并写 warning；`zIndex` 被别的叠加层盖住；PNG 的 `startTime / endTime` 是成片时间轴，不是片段内时间。
- 改了滤镜图逻辑但成片没变 → 命中了阶段 A 缓存，`RENDER_VERSION` 没加 1；或者删 `MEDIA_DIR/.render-cache`。
- 磁盘被 `.render-cache` 占满 → 没有自动清理，手动调 `cleanRenderCache()` 或直接删目录（安全，只是下次重新编码）。
- 渲染报「第N个片段处理失败：ffmpeg 退出码 …」→ 错误后面带 stderr 尾部。外链源多半是网络或防盗链，本地源多半是文件损坏。
- 所有带 BGM 的任务都失败、没有 BGM 的正常 → 看 stderr 里是不是 `amix` 或 `alimiter` 选项不被当前 FFmpeg 识别。
- 成片比时间线总长短几十毫秒 → 某个片段的 `endTime` 超出源时长（≤ 0.5 秒才允许）时被截到源时长，成片总长和叠加层的时间夹取范围都按截断后的总长算。
- 文字乱码或字体不对 → 本模块不画字，去前端烘焙文字 PNG 的地方查；`dev-assets.ts` 里的 `drawtext` 只用来造测试 PNG。
