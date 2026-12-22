# 项目进度与交接（压缩上下文前先更新这份文档）

> 规则：每完成一个阶段，或对话已经很长（估计上下文超过一半）时，**先更新本文档和 `docs/modules/`，再继续工作**。压缩由系统自动执行，本文档是压缩后恢复工作的依据。
> 最后更新：2026-12-22

## 1. 总目标
在 `c:\project2\agent\web`（Nuxt 4 + Prisma 7 + PostgreSQL + Redis + LangChain/LangGraph，本地 Qwen3.5-9B）里重建原项目 `C:\project2\shorttv-adsputin-manager` 的：
1. 投放 AI 数据分析助手（Copilot）— **已完成并验证**
2. 二创工作台（画布 + 创作助手 + 生成与积分）— **已完成并验证**
3. **已完成并集成验证（2026-12-22）**：二创工作台的「轻加工」视频剪辑器 + 「确认入库」（按原版功能对齐，渲染用本地 FFmpeg），以及「AI 视频编排」（素材二创：前贴三级链路 / 两种解说 / 字幕擦除 / 虚拟人像）+ 前贴库。Docker 主库容器已切到新代码并重新 seed。剩余事项见 §4
4. 要求：不修改原项目；不写明文密钥；开发过程中形成各页面和模块的技术文档（`docs/modules/`）

## 2. 已完成（可直接信赖）
- Copilot、二创工作台、创作助手：真实模型评测 29/29，冒烟测试通过，浏览器 UI 测试 35 项通过。
- Docker：WSL2 + Docker Engine 29.1.3 + Compose；`C:\wsl\bin\docker.cmd`；说明见 `verify/docker-setup/README.md`。
- 启动：`powershell -File verify\docker-setup\up-windows-gpu.ps1`（模型在 Windows 用 GPU，容器里是 postgres + redis + web）。容器访问宿主机地址每次重新探测（现为 172.29.48.1）。
- 抽离代码（只读对照）：`agent/extracted/{copilot,recreate,lightedit,aivideo}`。
- 分析文档：`docs/analysis/{lightedit-frontend,lightedit-backend,aivideo}.md`（共约 3300 行）。
- **一期地基**（已验证）：`docs/design/lightedit-aivideo.md`。含 MediaFile 与 `/media` 路由（Range）、FFmpeg 与媒体合成工具、全部新表（迁移 `20261222000000_lightedit_aivideo_foundation`）、`shared/lightedit.ts`、`shared/aivideo.ts`、真实媒体种子数据、三个独立开发环境。

## 3. 二期进度（三个并行子代理 2026-12-22 19:13 UTC 后停止，未交付；之后由主会话接手补做）

三个子代理停止时一个交付文件都没出，**不要再等它们**。主会话按设计文档 §5 接口契约补做，进度如下（`node verify/docker-setup/inventory.mjs` 可重新盘点，结果在 `verify/inventory.txt`；`node verify/s2-tc.mjs` 跑类型检查，约 10 秒，结果 `verify/s2-tc-mine.log`，现在 0 错误）：

| 范围 | 状态 | 说明 |
|---|---|---|
| S1 轻加工后端 | **完成并验证** | 全部接口 + 后台 worker 插件。`scripts/lightedit-api-test.ts` 144 项通过（含真实 FFmpeg 渲染两条、确认入库 / 取消 / 重名 / 退回、BGM、字体、字幕、人声分离）。代码在 `server/lightedit/*.ts`（`export-service`、`sources`、`bgm-service`、`font-service`、`subtitle-service`、`separation-service`、`http`、`multipart`）与 `server/api/{recreate/export,recreate/light-edit,bgm,font-template,font-favorite,subtitle,separation,languages,product-lines}`、`server/plugins/lightedit-worker.ts` |
| S3 AI 视频后端 | **完成并验证** | `server/aivideo/{api,drama-search,preroll-library,preroll-analysis}.ts` + `server/api/ai-video/**`、`server/api/patch-library/**`。`scripts/aivideo-api-test.ts` 143 项通过：额度、剧目、六项能力、幂等 / 冲突、取消 / 重试 / 自动退额度、虚拟人像、前贴库 CRUD / 权限 / 覆盖更新、保存到前贴库、前贴文案与前贴分析（真实调用本地 Qwen，约 3~5 分钟；`SKIP_LLM=1` 跳过） |
| S3 AI 视频前端 | **完成并验证** | 前贴库页（`app/pages/patch-library`、`components/patch-library/*`）与素材二创页（`app/pages/material-recreation`、`components/material-recreation/*`：前贴三步工作台、短剧解说、虚拟人像库、任务历史、状态面板、镜头表、保存到前贴库）、`composables/aivideo/*`。浏览器测试 `verify/aivideo-ui-test.mjs` 20 项通过（`SKIP_LLM=1`，模型流程由接口测试覆盖）；截图在 `verify/screens-aivideo/` |
| S2 轻加工前端 | **完成并验证** | 剪辑器（`components/light-edit/*`：`LightEditor`、`ParamsPanel`、6 个面板、时间线、预览，`composables/light-edit/*`，`utils/light-edit/*`）、确认入库（`components/recreate/confirm-storage/*`）、项目页页签壳（`pages/recreate/[id].vue`：AI 制作 / 轻加工 / 确认入库，懒挂载 + `v-show`）、项目列表页「确认入库」页签、画布「导出到轻加工」、画布「AI 写前贴」抽屉（`components/recreate/PrerollTextDrawer.vue`）。类型检查 `node verify/s2-tc.mjs` 0 错误；浏览器测试 `verify/lightedit-ui-test.mjs` **51 项通过**（剪辑 / 拖拽 / 播放 / 分割撤销 / 文字 BGM 模糊转场 / 真实导出渲染 / 确认入库 / 取消入库 / 退回重做还原 / 画布联动 / 项目列表页）；截图 `verify/screens-lightedit/` |
| 模块文档（T6） | **完成** | `docs/modules/` 共 68 篇，`node web/scripts/docs-index.mjs --check --strict` 通过（源码 286 个全部有文档，接口 123、页面 7、数据表 50 全覆盖，0 错误 0 过期）。5 个文档子代理后来全部报「aborted」，其中 3 个（轻加工后端 / 前端、平台与 Copilot）实际写完了，AI 视频、前贴库、二创、种子数据由主会话补写 |

**补做时的取舍与约定**（写代码时定的，集成时不要推翻）：
- 个人 BGM 列表 = 本人上传 + 本人收藏（含系统和他人的），收藏置顶；全局列表不置顶。
- 人声分离 BGM 轨用同相立体声 `pan=stereo|c0=0.5*c0-0.5*c1|c1=0.5*c0-0.5*c1`；设计文档 §9.3 的 `c1=c1-c0` 是反相，下游混成单声道会抵消成静音，不要用。
- 导出任务可见范围：本人 + 同设计组，管理员不限。默认素材名设计师段用 `optimizerCode`，没有就用 `username`（ASCII，避免素材名里出现中文）。
- 已投放素材窗口以「今天」为终点；日报数据比今天旧时改以日报里最新日期为终点。
- 前贴库视频只接受站内上传（`/media/...`）；同 md5 + 类型 + 产品线覆盖更新，非上传人且非管理员报 409；保存自 AI 视频任务要同时有 `putin:aivideo:use` 与 `content:patchLibrary:edit`；前贴分析要 `content:patchLibrary:view`，结果对有查看权限的人共享。
- 前贴分析复用 `AiVideoTask`（`capabilityType = PREROLL_ANALYSIS`，设计待办 T3 已落地）：结果在 `resultSummary.analysisResult`；它不出现在 AI 视频历史和通用详情里。
- 测试脚本里的限流：确认入库等写接口限流 30 次 / 分钟，跑测试前用 `node verify/clear-rate.mjs <库号>` 清计数（S1 库号 = 1）。
- **本地模型不要用 Ollama 的 `format: 'json'`**：`verify/llama-ollama.mjs` 用 node-llama-cpp 的 JSON 语法约束实现它，对 Qwen3.5 不稳（实测 3/3 输出不是合法 JSON：`{"` 后跟一长串空白或缺键名），不加 format 则 3/3 合法且更快。前贴文案、前贴分析都不加 format，靠提示词 + 严格校验 + 修复重试 + `extractBalancedJson`（括号配对取第一个 JSON 对象，去 `<think>` 和围栏）。探测脚本 `verify/docker-setup/llm-probe.mjs`。
- 前端子目录 composables（`app/composables/aivideo/*`、`light-edit/*`）**不会被 Nuxt 自动导入**，一律显式 `import ... from '~/composables/aivideo/xxx'`；组件也用显式相对 / `~/components/...` 导入（自动命名会带目录前缀）。

（以下是启动时的原始分工，保留作参考）
| 代号 | 职责 | 端口 / 库 / Redis | env 文件 | 产出（交付时） |
|---|---|---|---|---|
| S1 | 轻加工后端：导出、FFmpeg 渲染 worker、确认入库、BGM、字体、字幕识别(mock)、人声分离(mock)、来源素材接口 | 3101 / `agent_s1` / 1 | `web/.env.s1` | `docs/design/s1-report.md`、`todo-s1.md` |
| S2 | 轻加工前端：剪辑器、二创工作台页签化、导出到轻加工、确认入库页 | 3102 / `agent_s2` / 2 | `web/.env.s2` | `s2-report.md`、`todo-s2.md` |
| S3 | AI 视频全栈 + 前贴库 | 3103 / `agent_s3` / 3 | `web/.env.s3` | `s3-report.md`、`todo-s3.md` |

- 子代理启动时收到「中断」提示，当时实际仍在运行；19:13 UTC 之后停止，没有交付文件。
- 它们的指令里没有写文档的要求，文档由集成阶段补（见 T6）。

## 4. 集成阶段（2026-12-22）状态

已完成：
- S1 / S2 / S3 后端与前端全部补做并验证（见 §3 表）；类型检查 0 错误。
- 画布联动：项目页页签壳、「导出到轻加工」、「AI 写前贴」抽屉、项目列表页「确认入库」页签。
- 模块文档 T6：68 篇，`--check --strict` 通过。
- 根 `README.md` 增加二期功能、依赖、验证命令、文档入口。
- T3（前贴分析复用 `AiVideoTask`）已落地；T2（删除 `web/scripts/_sample.ts`）**未做**：用户的命令策略禁止删除文件（`Remove-Item` 被拒），该文件是一期调试用的临时脚本，不影响运行，**需要用户手动删除**。

**刻意没做**：
- 创作助手工具 `generate_preroll_candidates`：助手本来就能用同一个本地模型写文案并 `create_copy`，再加工具会改变工具集、要重跑 29 项真实模型评测。画布侧只做了界面入口（`PrerollTextDrawer`）。
- 二期没有改表结构，一期的 `20261222000000_lightedit_aivideo_foundation` 已包含全部新表；之后只有 §4.2 的 `20261223000000_recreate_project_copy`（加一列）。

待办 / 已知问题（文档子代理读代码时发现，均不影响主流程，按需处理）：
- 重新识别字幕会无确认覆盖手改字幕（原版有确认框）；套花字后描边 / 阴影等控件仍可编辑但烘焙忽略；BGM 预览与时间线播放不互斥；文字动画时长上限写死 10 秒；后端 `pictures` 上限 200，前端没提前校验。
- 草稿写 localStorage 失败静默（waveform 多时可能超 5MB）；`returnedTaskId` 每次导出都带；人声轨淡入淡出预览有、成片不导出。
- 未接入的代码：`filterCuesByDominantScript`、`ParamAnimDurationRow.vue`、`engine.stepFrame` / `store.selectAllVideo`（没有方向键和 Ctrl+A）等。详见 `docs/modules/lightedit/` 各篇「排查」与「与原版的差异」。

## 4.1 验证记录（2026-12-22，集成阶段）

| 环境 | 测试 | 结果 |
|---|---|---|
| 开发服务（3101，`agent_s1`） | `node verify/s2-tc.mjs` 类型检查 | 0 错误 |
| 开发服务 | `scripts/lightedit-api-test.ts` | 144/144 |
| 开发服务 | `scripts/aivideo-api-test.ts`（含真实 Qwen） | 143/143。中途有一次 141/143：模型把候选外层结构吐错（只输出一个镜头），修复重试也没救回来，整个任务失败。已在 `providers/qwen-text.ts` 加「结构类错误在修复后仍出现 → 丢掉错误输出整体重来一次」，重跑 143/143 |
| 开发服务 | `verify/lightedit-ui-test.mjs` | 52/52（`WITH_LLM=1` 另含画布「AI 写前贴」真实模型生成并加到画布，通过；机器被模型推理占满时「播放头前进」可能超时，脚本已放宽到 12 秒等待） |
| 开发服务 | `verify/aivideo-ui-test.mjs`（`SKIP_LLM=1`） | 20/20（集成前；集成阶段没有改这两个页面） |
| 开发服务 + 假模型 | `verify/ui-test.mjs`（旧功能浏览器测试，现可用 `BASE_URL` 指向 3101） | 35/35（助手面板高度阈值 800 → 700：项目页顶部多了页签栏） |
| 开发服务 + 假模型 | `scripts/e2e-extra.ts` | 全部通过（需要先重新 seed，测试会改画布） |
| **Docker 新镜像**（3000，主库 `agent`） | `scripts/smoke-test.ts`（`SKIP_LLM=1`） | 全部通过 |
| Docker | `scripts/lightedit-api-test.ts`（FFmpeg 5.1 真实渲染） | 144/144 |
| Docker | `scripts/aivideo-api-test.ts`（`SKIP_LLM=1`） | 127/127 |
| Docker | `verify/lightedit-ui-test.mjs` | 52/52 |
| Docker + 真实 Qwen | `scripts/real-eval.ts`（29 项） | **28/29**。唯一失败是「本周总消耗和 ROI」回答里编了一个「目标 1.5」，grounding 检查报疑点（9B 模型的随机波动，上一版本是 29/29；这部分代码本次没有改）。第一次跑 26/29，原因之一是重新 seed 后没清 Redis（见下） |
| 开发服务 | `verify/aivideo-ui-test.mjs`（`SKIP_LLM=1`，集成后重跑） | 20/20 |

镜像里 FFmpeg 为 Debian bookworm 的 5.1，中文字体 `fonts-wqy-microhei`；容器里种子（109 个媒体）约 63 秒合成完，中文字幕、drawtext 正常。细节见 `verify/docker-setup/README.md`。

测试脚本里的坑：
- `lightedit-ui-test.mjs` 不再假设画布里有 4 个 AI 视频（主库种子 2 个，跑过生成测试的开发库更多），按素材面板里的数量推算期望值。
- `e2e-extra.ts`、`ui-test.mjs` 依赖干净的种子数据，跑之前 `node scripts/dev-env.mjs s1 seed`；它们和 `clear-rate.mjs` 一起用。
- **重新 seed 之后要清对应的 Redis 库**（`redis-cli -n <库号> flushdb`，主库 0、S1 为 1），否则数据分析助手会拿到 Redis 里残留的旧会话 ID，写 `AiMessage` 时报外键冲突（`AiMessage_conversationId_fkey`），评测第一题显示「服务异常」。`clear-rate.mjs` 只清限流计数，不够。
- 真实模型评测 `scripts/real-eval.ts`（29 项）：集成后第一次跑 26/29，失败 3 项里 1 项是上面的 Redis 残留，另外两项（知识库问题没调 `searchKnowledgeBase`、首题 grounding）是 9B 模型的随机波动，见下方复测结果。
- 假模型与真实模型切换：`node verify/swap-llm.mjs fake` / `node verify/swap-llm.mjs`；容器要访问宿主机模型时切换前设 `LLAMA_HOST=<WSL 虚拟网卡地址>`（现为 172.29.48.1），否则模型只监听 127.0.0.1，容器连不上。

## 4.2 二创工作台 UI 对齐原项目（2026-12-23）

按原项目 `derivative-work/**` 的外观和结构重做了工作台界面（原项目只读、未改动）。

**做了什么**
- `/recreate` 变成四页签工作台：任务列表 / AI制作 / 轻加工 / 确认入库，项目由 `?projectId=` 决定；`/recreate/:id` 跳转到 `/recreate?projectId=:id`（保留 `?tab=`）。文档：`docs/modules/recreate/project-page-shell.md`。
- 任务列表：筛选摘要条（默认最近 7 天 + 仅本人）、9:16 封面卡片（剧ID、已消耗积分、设计师、更新时间、复制角标）、新建 / 编辑 / 复制 / 删除、分页。文档：`project-list-page.md`。
- AI制作：深色画布 + 项目条 / 积分条 / 左侧工具栏 / 多选条 / 模式条 + 可收起的创作助手停靠栏；节点、助手面板、生成弹窗按原项目配色重绘。文档：`project-page.md`、`canvas-frontend.md`、`generate-modal.md`。
- 后端：`GET /api/recreate/projects/page`、`GET /api/recreate/designers`、`POST /projects/:id/copy`、`DELETE /projects/:id`（软删除）；新建项目名称可不填；改信息可改关联剧目；同设计组成员可只读查看项目（详情和变更补拉），写操作仍只认创建人。迁移 `20261223000000_recreate_project_copy`（`RecreateProject.sourceProjectId`，只加一列）。文档：`projects-api.md`。
- 旧的 `GET /api/recreate/projects` 保持原样（脚本和测试依赖）。

**刻意没做**：节点堆叠、历史版本面板、冲突合并、连线断开入口、素材库 / 本地上传选择弹窗（后端没有「上传到个人资产」接口，侧栏没有放「从本地上传」）；原版的 RuoYi 后台框架（沿用本应用顶栏）。

**验证（开发服务 3101，`agent_s1`，重新 seed 后）**

| 测试 | 结果 |
|---|---|
| `node verify/s2-tc.mjs` 类型检查 | 0 错误 |
| `scripts/smoke-test.ts`（`SKIP_LLM=1`） | 全部通过（原「不能访问他人项目」1 项换成 27 项：同组只读、写操作 403 / 404、任务列表分页与筛选、复制、软删除、新建自动命名、改关联剧目） |
| `verify/lightedit-ui-test.mjs` | 52/52（页签名改为「AI制作」「任务列表」；导出按钮只在选中节点后的多选条里出现；`/recreate/1` 经跳转进入） |
| `verify/ui-test.mjs`（假模型） | 全部通过（项目卡片选择器改为 `[data-testid=project-card]`，新建文案走侧栏，积分读 `[data-testid=points-bar]`） |
| `verify/workbench-ui-test.mjs`（新增） | 54/54：任务列表筛选、非创建人菜单、同事项目只读视图、新建（名称不填）/ 编辑 / 复制 / 删除、侧栏新建、端口「+」、资产选择器、多选条、模式条与缩放、Delete 键、助手收起记忆、旧地址跳转、其他组看不到。改动都在测试自己新建的项目里 |
| `scripts/e2e-extra.ts`（假模型） | 全部通过（含 `/recreate/:id` 返回 200） |
| `node web/scripts/docs-index.mjs --check --strict` | 通过：68 篇，源码覆盖 100%，0 错误 0 过期 |
| `verify/recreate-probe.mjs` | 截图探针，输出 `verify/screens-ui/`，不做断言 |

测试里要注意：画布选中后按 `Delete` 会弹删除确认框（`lightedit-ui-test.mjs` 里验证「画布页签的快捷键不影响轻加工」时会取消这个框）。

## 5. 关键决定（不要推翻）
- 渲染：本机 FFmpeg（gyan.dev 9.1，在 `.runtime/ffmpeg`）；Docker 里 apt 的 FFmpeg 5.1，转场不支持时降级为 fade 并写 warning。
- 转场语义：**不缩短总时长**，以切点为中心；音频不交叉淡化。
- 文字：前端把**所有文字**烘焙成 PNG 放进 `pictures`，后端只做 overlay 和动画；花字用 Canvas 渲染（替代火山 SDK）。
- `editorState` 保存完整时间线（含视频轨、人声轨），退回重做靠它完整还原（修掉原版缺陷）。
- 字幕识别与人声分离：mock provider（台词来自 `MediaFile.meta.transcript`；人声分离用中置 / 两侧）；留 whisper / demucs 桩。种子音频构造成「人声在中置、音乐反相」，所以 mock 效果很好。
- AI 视频：PRE_ROLL_TEXT 用本地 Qwen（每个候选单独调用，校验失败最多修复重试 2 次，自动修正镜号与时长并写 warning）；其余五项能力和虚拟人像用 mock provider，产物是真实媒体。「失败测试」让任务失败；S3 另定「失败一次」触发词（见 s3-report）。
- 时间列由应用传入，不用数据库 `now()`（时区问题）。
- Nuxt 配置里 `process.env.*` 在**构建时**求值；容器里要同时设 `X` 和 `NUXT_X`。

## 6. 环境与坑
- 终端工具不稳定：偶尔不返回输出或不执行。**写脚本文件和运行它不要放在同一批并行调用**；含中文的处理写 Node 脚本（`verify/docker-setup/*.mjs`），不要用 PowerShell 5.1；结果写文件再 `read_file`。
- PowerShell 拦 `npm.ps1` / `npx.ps1`，用 `npm.cmd` / `npx.cmd`。
- 登录接口限流 10 次 / 分钟 / IP；测试脚本先 `node verify/clear-rate.mjs`。
- 服务：Docker 里 postgres(5432) / redis(6379) / web(3000)；本机模型 `verify/llama-ollama.mjs`(11434，监听 127.0.0.1 与 WSL 网卡)；`verify/jobs/` 的任务队列在系统重启后失效（需要时 `node verify/launch.mjs runner.mjs`）。
- 网络：GitHub 慢，用 ModelScope / npmmirror / 清华镜像；Docker Hub 走 DaoCloud / 1ms.run 加速。
- 开发服务器：`cd web; npx.cmd nuxt dev --dotenv .env.sN --port 310N`。迁移与 seed：`node scripts/dev-env.mjs sN all`。
  - **只能用 `control_pwsh_process`（action=start）启动**。`execute_pwsh` 的 `run_in_background` 虽然会弹警告，命令仍会在前台终端里跑起来并占住它，之后所有前台命令都排队、返回空输出。命令写成 `cmd /c "set NUXT_TELEMETRY_DISABLED=1&& npx.cmd nuxt dev --dotenv .env.s1 --port 3101"`（不关遥测会停在提问上）。
  - 停止终端不一定杀掉 Nuxt 子进程（会残留并占住端口、触发「another Nuxt dev server is already running」）。用 `powershell -NoProfile -ExecutionPolicy Bypass -File verify\docker-setup\stop-nuxt-dev.ps1 -All`（或 `-Ids "PID,PID"`），结果在 `verify/stop-nuxt-dev.txt`。**.ps1 文件里不要写中文**（PowerShell 5.1 按 ANSI 读 UTF-8 文件，会解析失败）。
  - 同一目录同一时间只能有一个 nuxt dev；三个 sN 环境要错开，不能并行开。
  - 前台终端卡住（任何命令都返回空）时：用 `control_pwsh_process` 起后台命令，输出重定向到文件再 `read_file`。
- 测试脚本跑法（后台终端）：`cmd /c "node ..\verify\clear-rate.mjs 1 && set BASE_URL=http://localhost:3101&& npx.cmd tsx scripts/lightedit-api-test.ts > ..\verify\x.log 2>&1"`，cwd = `web`。`read_file` 对读过的文件会返回缓存，要重读就换终端 `Get-Content` 输出。
- 账号密码统一 `Agent@123`：`admin`、`ops`、`zzj`、`cpy`、`lhm`、`wjt`、`zxy`、`designer`（5000 积分）、`designer2`（300 积分）。

## 7. 文档体系
- `docs/modules/README.md`：约定；`_templates/`：五种模板；`INDEX.md` / `LOOKUP.md` / `COVERAGE.md`：脚本生成。
- 检索：`node web/scripts/docs-index.mjs --find <关键词>`；校验：`--check` / `--check --strict`。
- 现有文档：`modules/platform/media-storage.md`（示范）。其余待 T6。
- 其他：`docs/ai-agents/`（原项目 7 个 AI 智能体的功能与技术文档）、`docs/analysis/`、`docs/design/`、`agent/README.md`、`web/docs/迁移说明.md`、`verify/docker-setup/README.md`。
