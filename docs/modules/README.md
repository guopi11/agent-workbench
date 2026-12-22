# 模块文档约定

目标：改一个功能、查一个 bug、接一个接口时，**30 秒内找到该看哪几个文件、它依赖什么、有什么坑**。每个页面、组件、服务模块、接口组、后台任务都有一篇文档，随代码一起提交。

## 怎么找

| 想做的事 | 做法 |
|---|---|
| 不知道从哪看起 | 打开 [INDEX.md](INDEX.md)，按目录分区浏览，一行摘要判断是不是它 |
| 有关键词 | `node web/scripts/docs-index.mjs --find 转场`，按标题、关键词、摘要、文件、接口、路由、数据表、正文打分排序 |
| 有一个文件，想知道它属于哪篇文档 | 在 [LOOKUP.md](LOOKUP.md) 里搜文件名（`grep`、编辑器搜索都可以） |
| 前端报了某个接口的错 | 在 LOOKUP.md 的「按接口」里找，得到接口文档，里面写着请求、响应、校验、错误文案 |
| 想知道某张表被谁读写 | LOOKUP.md 的「按数据表」 |
| 想知道哪些地方还没写文档 | [COVERAGE.md](COVERAGE.md) |

INDEX、LOOKUP、COVERAGE 是脚本生成的，不要手改。

## 目录

```
docs/modules/
  README.md  INDEX.md  LOOKUP.md  COVERAGE.md
  _templates/          模板（页面、组件、模块、接口、后台任务）
  platform/            登录、权限、布局、媒体存储、FFmpeg、LLM、Redis、Prisma
  copilot/             数据分析助手
  recreate/            二创工作台：任务列表、AI 制作画布、创作助手、生成与积分
  lightedit/           轻加工：剪辑器、播放引擎、渲染、确认入库、BGM、字体、字幕、人声分离
  aivideo/             素材二创：六项能力、前贴三级链路、虚拟人像、额度
  patch-library/       前贴库
  data/                数据库表说明、种子数据
```

文件名用英文短横线（`light-edit-timeline.md`），标题用中文。

## 每篇文档的结构

开头必须有一段元数据，后面按模板写正文。元数据决定它能不能被检索和校验到。

```yaml
---
title: 轻加工 · 时间线
type: component            # page | component | module | api | worker | util | overview
summary: 一句话说明它是什么、解决什么问题（60 字以内，会出现在索引表里）
files:                     # 这篇文档覆盖的源码，相对 web/；可写目录（以 / 结尾）或 * 通配
  - app/components/light-edit/timeline/
  - app/composables/light-edit/useTimelineZoom.ts
routes: [/recreate/:id]    # 页面路由（对应 app/pages 下的文件），没有就省略
apis:                      # 接口，格式「METHOD 路径」，没有就省略
  - POST /api/recreate/export/create
tables: [ExportTask]       # 读写的 Prisma 模型，必须在 schema.prisma 里存在
env: [FFMPEG_PATH]         # 用到的环境变量
keywords: [时间线, 分割, 吸附, 缩放]   # 别名、同义词、原版名称（原版里叫什么也写上，方便从旧文档对照）
related: [lightedit/playback-engine.md]
owner: S2                  # 谁维护
updated: 2026-12-22        # 最后一次与代码对齐的日期
---
```

规则：

1. **一个源码文件只归一篇文档主讲**（可以被别的文档引用）。目录粒度优先，别一个文件写一篇。
2. `files` 里的路径必须存在；`apis`、`routes`、`tables` 必须真实存在。`docs-index.mjs --check` 会逐项校验。
3. 改了代码就改文档，并更新 `updated`。校验脚本会提示「文档声明的文件在 updated 之后又被改过」。
4. 写**代码里看不出来的东西**：为什么这样设计、坑、与原版的差异、约束、边界情况。不要把函数逐个翻译成中文。
5. 每篇文档的最后一节是「排查」：出了问题先看哪里、常见现象对应哪里。
6. 中文书写。命令、路径、代码标识符保持原文。

## 与上下文压缩的关系

对话变长（估计超过一半）时，先更新两处，再继续：

1. `docs/modules/` 里本次改动涉及的文档，然后跑 `node web/scripts/docs-index.mjs --check`；
2. [`docs/design/PROGRESS.md`](../design/PROGRESS.md)：已完成、进行中、接下来、关键决定、环境坑。

压缩由系统自动执行，之后靠这两处恢复现场。所以这里记下来的内容要自足，不要写「见上文」「如前所述」。

## 校验

```powershell
cd C:\project2\agent\web
node scripts/docs-index.mjs            # 生成 INDEX / LOOKUP / COVERAGE
node scripts/docs-index.mjs --check    # 只校验（死路径、不存在的接口、未知数据表、缺元数据）
node scripts/docs-index.mjs --check --strict   # 还要求源码、接口、页面全部有文档，且没有过期告警
```

交付前必须 `--check` 通过；集成阶段要求 `--strict` 通过。
