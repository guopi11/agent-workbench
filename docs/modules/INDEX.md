# 模块文档索引

> 自动生成于 2026-12-22 07:22，由 `web/scripts/docs-index.mjs` 产出，请勿手改。

共 68 篇。查找方式见 [README](README.md)；按文件、接口、数据表反查见 [LOOKUP](LOOKUP.md)；覆盖情况见 [COVERAGE](COVERAGE.md)。

## aivideo

| 文档 | 类型 | 摘要 | 页面路由 | 文件数 |
|---|---|---|---|---|
| [画布「AI 写前贴」抽屉](aivideo/canvas-preroll-drawer.md) | 组件 | 二创画布工具栏里的抽屉，复用素材二创的前贴文案能力生成候选，选中的候选作为新的前贴文案节点加到画布 |  | 1 |
| [剧目搜索与正片来源（素材二创）](aivideo/drama-search.md) | 模块 | 按剧编码 / 剧名搜索剧目并带出内容理解，按剧目返回各集正片地址；给前贴文案的「短剧信息」和解说的「正片来源」用 |  | 2 |
| [素材二创（AI 视频编排）总览](aivideo/overview.md) | 总览 | 六项 AI 视频能力、任务状态机、每日额度、requestId 幂等、轮询与 mock 约定，以及前后端共用的契约文件和种子数据 |  | 2 |
| [素材二创页面与工作台组件](aivideo/ui-material-recreation.md) | 页面 | /material-recreation 页：前贴三步工作台、虚拟人像库、短剧解说工作台、任务历史抽屉，以及任务创建与轮询的前端封装 | `/material-recreation` | 3 |
| [AI 视频后台 worker](aivideo/worker.md) | 后台任务 | 每 2 秒一轮的任务推进器：SKIP LOCKED 领取 + 5 分钟租约，mock 能力并行 4 个、本地 Qwen 全局 1 个，失败立即退额度，创建后即时派发 |  | 4 |
| [AI 视频六项能力的实现与接口](aivideo/capabilities.md) | 模块 | 前贴文案（本地 Qwen）、分镜图、Seedance 视频、火山 / 腾讯解说、火山擦字幕各自的步骤、产物、mock 规则，以及提示词、文本槽和 14 个创建 / 详情 / 音色接口 |  | 18 |
| [AI 视频任务服务与任务接口](aivideo/task-service.md) | 模块 | 任务创建（幂等 + 额度预占）、详情（owner 隔离）、历史（游标分页）、取消（分阶段规则）、候选 / 分片重试，以及每日额度；含 5 个任务与额度接口 |  | 11 |
| [AI 视频资产与虚拟人像库](aivideo/portraits-assets.md) | 模块 | 输入资产上传与登记、虚拟人像（上传 → CREATING → PROCESSING → ACTIVE）、删除保护与状态机；含资产上传和人像 4 个接口 |  | 5 |

## copilot

| 文档 | 类型 | 摘要 | 页面路由 | 文件数 |
|---|---|---|---|---|
| [数据分析助手 · 对话运行与编排](copilot/chat-runtime.md) | 模块 | 一轮对话的全流程（幂等、会话锁、LangGraph 规划循环、防编造、落库、追问、审计）、系统提示词和用户画像 |  | 4 |
| [数据分析助手 · 工具集与报表查询](copilot/tools-and-report-query.md) | 模块 | 12 个 LangChain 工具的用途、参数与坑；报表取数底座 runReportQuery（白名单维度指标、参数化 SQL、数据权限） |  | 2 |
| [数据分析助手 · 接口组（/api/ai）](copilot/copilot-api.md) | 接口 | 对话（SSE）、取消、会话列表与详情、删除、赞踩、埋点、追问换一换、附件解析、预览与 CSV 下载共 12 个接口 |  | 1 |
| [数据分析助手 · 数据卡片、预览令牌与 CSV 导出](copilot/preview-and-export.md) | 模块 | 数据卡片的结构与行数上限、30 分钟预览令牌（绑定用户）、可重放与不可重放两类卡片、CSV 导出与公式注入防护 |  | 1 |
| [数据分析助手 · 页面与前端](copilot/copilot-page.md) | 页面 | /copilot 对话页：会话列表、SSE 流式回答、步骤与思考过程、数据卡片、预览抽屉与 CSV 下载、赞踩、追问 | `/copilot` | 4 |

## data

| 文档 | 类型 | 摘要 | 页面路由 | 文件数 |
|---|---|---|---|---|
| [数据库总览（模型分组、约定、迁移）](data/database-overview.md) | 总览 | 50 个 Prisma 模型的分组与关系、命名与类型约定、索引与幂等键、两个迁移的内容、怎么出新迁移 |  | 2 |
| [种子数据总览（基础数据与真实媒体）](data/seed-overview.md) | 模块 | prisma/seed.ts 的清表重建顺序、固定随机序列、账号与权限、短剧与投放日报、真实媒体合成缓存，以及各 seed 文件的分工与重新 seed 的办法 |  | 4 |

## lightedit

| 文档 | 类型 | 摘要 | 页面路由 | 文件数 |
|---|---|---|---|---|
| [导出任务接口](lightedit/export-api.md) | 接口 | 二创导出的 6 个接口：创建、分页、详情、确认入库 / 退回、取消入库、批量下载链接 |  | 1 |
| [导出任务与确认入库](lightedit/export-tasks.md) | 模块 | 二创导出任务的创建（幂等）、状态机、可见范围、默认素材名、确认入库、退回重做、取消入库 |  | 2 |
| [来源素材接口](lightedit/source-materials.md) | 模块 | 剪辑器素材面板的三个数据源：来源剧正片、已投放素材（近 7 天消耗榜）、画布上已完成的 AI 视频 |  | 2 |
| [轻加工 · 编辑器 store 与时间线内容模型](lightedit/editor-store.md) | 模块 | 时间线内容的唯一写入口：撤销重做、覆盖层跟随视频轨、选中、分割、转场、音频排布 |  | 6 |
| [轻加工 · 播放引擎与预览画面](lightedit/editor-playback.md) | 模块 | 双缓冲 video 的预览引擎、转场预览、BGM 同步、音量放大，以及画面上的文字图片模糊覆盖层 |  | 3 |
| [轻加工 · 参数面板与参数行组件](lightedit/ui-params-panel.md) | 组件 | 右侧参数面板：随选中对象切换，含数值行、dB 音量行与音量换算 |  | 3 |
| [轻加工 · 导出请求构建与提交前校验](lightedit/editor-export.md) | 模块 | 把时间线换算成导出请求（片段、文字图片、BGM、模糊、editorState）及提交前校验 |  | 1 |
| [轻加工 · 剪辑器总览与生命周期](lightedit/editor-overview.md) | 组件 | 剪辑器外壳：挂载顺序、本地草稿、退回恢复、画布导入、快捷键、导出弹窗 |  | 3 |
| [轻加工 · 前端接口封装与本地 mock](lightedit/editor-api-client.md) | 模块 | leApi：前端调用的全部轻加工接口清单，以及 localStorage 开关控制的本地 mock |  | 2 |
| [轻加工 · 确认入库界面](lightedit/ui-confirm-storage.md) | 组件 | 导出任务列表与确认入库弹窗：状态页签、自动刷新、命名校验、退回重做、取消入库 |  | 2 |
| [轻加工 · 时间线](lightedit/ui-timeline.md) | 组件 | 底部时间线：刻度尺缩放、各轨道、拖动裁剪排序、分割模式、框选、转场接缝、右键菜单 |  | 2 |
| [轻加工 · 文字渲染、花字与动画](lightedit/editor-text-render.md) | 模块 | 文字如何变成预览 CSS 和导出 PNG：样式换算、Canvas 烘焙、花字、字体、动画规则 |  | 6 |
| [轻加工 · 转场预览（WebGL 近似着色器）](lightedit/editor-transitions.md) | 模块 | 11 种转场的 WebGL 近似预览，只保证时机和时长与成片一致，效果与 xfade 不同 |  | 2 |
| [轻加工 · 字幕识别与写入文字轨](lightedit/editor-subtitle.md) | 模块 | 识别字幕的前端逻辑：分批提交与轮询、结果整理、写入文字轨 |  | 2 |
| [轻加工 · 左侧工具面板（素材 / 文字 / 音频 / 特效 / 转场 / 模板）](lightedit/ui-panels.md) | 组件 | 左侧六个页签：素材、文字与花字、BGM 库、图片与模糊、转场选择、字体模板 |  | 1 |
| [轻加工共享契约 shared/lightedit.ts](lightedit/shared-contract.md) | 模块 | 前后端共用的轻加工类型、常量、文案与纯函数：单位约定、导出请求、任务状态、BGM / 字体 / 字幕 / 分离的请求响应 |  | 1 |
| [轻加工后端公共工具](lightedit/backend-common.md) | 工具 | 轻加工后端共用的权限与校验封装、multipart 上传接收、业务时区与编号工具、媒体地址解析与 SSRF 过滤、调试素材 |  | 5 |
| [轻加工后端总览](lightedit/backend-overview.md) | 总览 | 轻加工后端的文档地图、一次导出的完整链路、权限与限流、环境变量、Redis key、测试方法和已知限制 |  | 0 |
| [轻加工后台 worker](lightedit/render-worker.md) | 后台任务 | Nitro 插件每 2 秒推进渲染、字幕识别、人声分离三类任务；渲染 worker 的领取、租约、心跳、重试、超时与卡死回收 |  | 2 |
| [轻加工种子数据](lightedit/seed-data.md) | 模块 | seed-lightedit.ts 目前是空桩；轻加工用到的语言、产品线、字体模板、BGM、正片、已投放素材视频实际由 seed.ts / seed-media.ts 写入，本篇说明数据长什么样和依赖 |  | 1 |
| [人声分离（mock provider）](lightedit/vocal-separation.md) | 模块 | 把视频 / 音频拆成人声轨和 BGM 轨并算 RMS 波形：确定性 taskId 去重，mock 用中置 / 两侧公式，BGM 轨必须同相 |  | 2 |
| [渲染管线](lightedit/render-pipeline.md) | 模块 | 导出请求 → mp4 的 FFmpeg 流水线：两阶段、非交叠转场与降级、文字 PNG overlay 与动画、模糊、音频混合、进度与警告 |  | 3 |
| [语言与产品线字典](lightedit/dictionaries.md) | 接口 | 语言字典与产品线字典两个只读接口，供确认入库、字幕识别、前贴库表单的下拉使用 |  | 2 |
| [字幕识别（mock provider）](lightedit/subtitle-recognition.md) | 模块 | 提交 1~20 个视频片段做字幕识别：mock 读台词时间轴并按「过半保留」规则截取，Redis 缓存 24 小时，后台 worker 推进 |  | 2 |
| [字体模板与字体收藏](lightedit/font-templates.md) | 模块 | 个人字体样式模板（含系统模板）的分页、详情、保存、软删，以及字体收藏，共 7 个接口 |  | 3 |
| [BGM 库](lightedit/bgm.md) | 模块 | BGM 上传（md5 去重、文件全局复用）、个人 / 全局列表、详情、替换、重命名、软删、收藏，含 9 个接口 |  | 2 |

## patch-library

| 文档 | 类型 | 摘要 | 页面路由 | 文件数 |
|---|---|---|---|---|
| [前贴库后端（贴片、标签、AI 视频组、前贴分析、保存到前贴库）](patch-library/patch-library-backend.md) | 模块 | 前贴库 CRUD 与同视频覆盖更新、标签、AI 视频组、前贴分析（复用 AiVideoTask 的 PREROLL_ANALYSIS）、从 AI 视频任务保存到前贴库；含 20 个接口 |  | 4 |
| [前贴库页面与组件](patch-library/patch-library-page.md) | 页面 | /patch-library 页：列表筛选、上传 / 编辑前贴、详情（前贴分析与 AI 视频组）、上传 AI 视频、标签管理，及接口封装 usePatchLibrary | `/patch-library` | 3 |

## platform

| 文档 | 类型 | 摘要 | 页面路由 | 文件数 |
|---|---|---|---|---|
| [登录、会话与权限码](platform/auth-and-permissions.md) | 模块 | Redis 会话 + HttpOnly Cookie 登录，scrypt 口令哈希，权限码清单与前后端校验方式 | `/login` | 5 |
| [健康检查接口](platform/health-check.md) | 接口 | GET /api/health 并行检查数据库、Redis、本地模型（含模型是否已下载），总是返回 200 |  | 1 |
| [媒体存储与 /media 路由](platform/media-storage.md) | 模块 | 所有图片、视频、音频的统一落盘、访问（支持 Range）与上传；用 ffprobe 补全时长和宽高 |  | 3 |
| [平台总览](platform/platform-overview.md) | 总览 | 目录结构、runtimeConfig 与 NUXT_ 变量约定、Redis key 前缀、限流、参数校验工具、Docker 启动流程 |  | 6 |
| [应用外壳、布局与菜单](platform/layout-and-menu.md) | 页面 | app.vue 全局 Provider、默认布局顶栏菜单（按权限码过滤）、首页 / 的按权限跳转 | `/` | 3 |
| [FFmpeg 工具与媒体合成](platform/ffmpeg-synth.md) | 模块 | FFmpeg 路径探测、runFfmpeg / probe、xfade 转场与字体探测、滤镜转义，以及用 FFmpeg 合成视频 / 图片 / BGM 的 mock 生成器 |  | 3 |
| [LLM 封装（本地 Ollama / Qwen）](platform/llm.md) | 模块 | createChatModel 按用途给出 ChatOllama 配置；think 参数、format:json 的取舍、JSON 提取与 think 标签清理 |  | 1 |
| [Prisma 客户端与启动初始化](platform/prisma-client.md) | 模块 | 用动态 import 延迟加载 Prisma 7 客户端，prisma 代理对象同步可用，插件和中间件保证初始化完成 |  | 3 |
| [SSE 工具（服务端写入器与前端读取器）](platform/sse.md) | 工具 | 服务端 openSse 逐帧 flush 并带心跳，前端 readSse 用 fetch 读 SSE（支持 POST）；两个助手的帧约定差异 |  | 2 |

## recreate

| 文档 | 类型 | 摘要 | 页面路由 | 文件数 |
|---|---|---|---|---|
| [创作助手 · LangGraph 编排与系统提示词](recreate/assistant-graph.md) | 模块 | agent ⇄ tools 两节点图：人在回路 interrupt、重复调用拦截、步数与上下文限制、PostgresSaver 检查点，以及系统提示词的内容和理由 |  | 2 |
| [创作助手（LangGraph 智能体）](recreate/assistant.md) | 模块 | 二创画布上的对话助手：LangGraph 图 + 18 个工具、人在回路的问题卡 / 确认卡、Redis Stream 事件流（断线续传）、运行取消 / 重试、会话与技能；含 14 个接口 |  | 4 |
| [二创工作台 · 任务列表页签](recreate/project-list-page.md) | 页面 | 任务列表：筛选摘要条、项目卡片网格（9:16 封面、剧ID、已消耗积分、设计师与更新时间）、新建 / 编辑 / 复制 / 删除、分页；同设计组成员的项目可见，非创建人只能复制 | `/recreate` | 5 |
| [二创工作台 · 页签壳与项目工作区](recreate/project-page-shell.md) | 页面 | /recreate 的四页签壳（任务列表 / AI制作 / 轻加工 / 确认入库）、?projectId= 与 ?tab= 的地址约定、/recreate/:id 兼容跳转，以及按项目加载画布并承载 AI制作 / 轻加工的 ProjectWorkspace | `/recreate` `/recreate/:` | 3 |
| [二创工作台 · AI 制作页签（画布界面）](recreate/project-page.md) | 组件 | 深色画布 + 五个浮动工具条（项目条、积分条、左侧工具栏、多选条、模式条）+ 右侧可收起的创作助手停靠栏；选择 / 平移模式、缩放、Delete 删除、导出到轻加工、AI 写前贴入口，同组同事打开别人的项目时是只读视图 |  | 7 |
| [二创工作台总览](recreate/overview.md) | 总览 | 二创工作台的四块能力（AI 制作画布、创作助手、生成与积分、轻加工 + 确认入库）怎么串起来，权限码、数据流和各篇文档入口 |  | 0 |
| [二创画布 · 前端渲染与版本同步](recreate/canvas-frontend.md) | 组件 | Vue Flow 画布的节点组件 CanvasNode 与 useRecreateProject：加载、编辑操作、每 2 秒按版本号轮询整块替换、助手改动高亮 |  | 2 |
| [二创画布 · 生成弹窗](recreate/generate-modal.md) | 组件 | 从草稿打开的手动生成面板：选模型、比例、分辨率、时长、数量，预估积分并提交 /api/recreate/generate/tasks |  | 1 |
| [二创画布 · 数据结构与操作集](recreate/canvas-model.md) | 模块 | 画布 JSON 结构、数量限额，以及用户、助手、生成 worker 共用的 canvas-ops：行锁、版本号、变更记录与冲突处理 |  | 2 |
| [二创项目与画布接口](recreate/projects-api.md) | 接口 | 任务列表分页 / 设计师筛选项、项目新建 / 详情 / 改信息 / 复制 / 删除、画布变更补拉与画布操作、短剧下拉；同设计组可只读，写操作只认创建人 |  | 4 |
| [个人资产与人物公共资产](recreate/assets-and-persons.md) | 接口 | 画布参考素材的两个来源：本人资产库（上传 / 生成成品）与人物公共资产库（剧中角色定妆照）的查询接口和使用方式 |  | 2 |
| [画布数据、画布操作与项目接口](recreate/canvas.md) | 模块 | 画布 JSON 结构与限额、applyCanvasOp（行锁 + 版本号 + 变更记录）、前端按版本号补拉、画布节点组件，以及项目 / 资产 / 人物 / 剧目共 9 个接口 |  | 8 |
| [生成服务与积分（createGenerateTask / mock provider）](recreate/generate-service.md) | 模块 | 提交生图 / 生视频：参数校验、积分扣减与流水、任务与结果入库、结果卡放到画布；mock 成品用 FFmpeg 合成并存入个人资产 |  | 1 |
| [生成任务后台 worker](recreate/generate-worker.md) | 后台任务 | Nitro 插件每 2 秒推进一轮：领取排队结果、按模拟耗时判成功 / 失败并结算或退款、补偿放置失败的结果卡 |  | 1 |
| [生成任务与积分](recreate/generation.md) | 模块 | 画布上的生图 / 生视频：校验、积分冻结与结算 / 退回、结果卡放置与补偿、mock provider 产出真实 PNG / mp4、后台 worker；含生成面板与 4 个接口 |  | 5 |
| [生成与积分接口](recreate/generate-api.md) | 接口 | 模型选项、提交生成任务、查任务详情，以及积分余额与最近流水 |  | 2 |
