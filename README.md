# agent：AI 数据分析助手 + 二创工作台（Nuxt 全栈重构版）

本目录包含两部分内容：

1. `extracted/`：从原项目原样抽出的代码，只做了复制，原项目没有任何改动，用来对照。**公开仓库不包含这个目录和 `docs/analysis/`**，下文提到它们的地方仅适用于本地完整副本。
2. `web/`：重构后的新项目，前后端都在里面。大模型换成了本地部署的 Qwen。

## 二创工作台调试数据（演示项目与真实视频）

写入调试数据时（`SEED_ON_START` 触发，或手动 `npm run db:seed`），会额外生成一批二创工作台的演示数据，全部在 `admin` 名下（免登录的默认身份就是 admin，画布和生成只认项目创建人）：

- **6 个演示项目**，名字以「【演示】」开头，每个项目 3 条「文案 → 参考图 → 图片 → 视频」流程（共 18 条），另有 1 个没连到文案的素材组。图片和视频结果是真实的画面和视频，生成任务记录也一并写入。
- **真实视频**：`web/prisma/sample-videos/` 下有 3 个开放许可的视频（Sintel、Big Buck Bunny 的官方预告片和 MDN 的 CC0 花朵短片，许可与署名见该目录的 `CREDITS.md`）。种子脚本用 FFmpeg 把它们裁成 10 个竖屏 540×960 的片段，并抽帧当图片。
- **轻加工可以直接取到素材**：片段同时作为 4 部短剧的**来源剧正片**（每部 4 集）、这些剧里消耗最高的素材的**已投放素材视频**，以及 admin **个人资产库**里的图片和视频（含 3 个横屏原片，用来测试不同比例）。
- 没有 FFmpeg，或者删掉了 `web/prisma/sample-videos/` 目录时，这一步会跳过，其余调试数据不受影响；这一步出错也只会打印日志，不会让 seed 失败。
- 片段缓存在 `MEDIA_SEED_CACHE_DIR`，重复 seed 不会重新转码。

已经在运行的环境不会自动出现这批数据，因为「库为空才写入」。要重新写入：`SEED_ON_START=always docker compose up -d web`（会清空并重置调试数据），或者新建一个环境。

## 免登录模式

用 `docker compose` 启动时默认**不需要登录**：打开页面直接进入，顶部是四个页签，对应全部功能页，点击切换。

- 页签：数据分析助手、二创工作台、素材二创、前贴库。每个页签会记住自己最后停留的位置（例如二创工作台里当前打开的项目），切走再切回来不用重新选。
- 身份：没有登录会话的请求，服务端按默认用户 `admin` 处理（权限 `*`，能看全部数据，10 万积分），所以所有页签都能用。有登录会话的请求仍然以会话为准。
- 开关：`AUTH_DISABLED`（默认 `true`）和 `AUTH_DEFAULT_USER`（默认 `admin`），写在 `.env` 里。`AUTH_DISABLED=false` 恢复登录页和各角色账号。运行时对应的是 `NUXT_AUTH_DISABLED` 和 `NUXT_AUTH_DEFAULT_USER`。
- 限流：免登录时所有访客是同一个用户，限流改为按访客 IP 计数。
- **安全提示**：任何能打开页面的人都拥有该默认用户的全部权限，包括上传文件、消耗积分和占用模型算力。服务暴露到公网时请确认这是你想要的，演示库里不要放真实数据。
- 本机 `npm run dev` 默认仍要登录（回归脚本里有「未登录应返回 401」的断言）。想在本机也免登录，在 `web/.env` 里加 `AUTH_DISABLED=true`，跑 `npm run smoke` 这类回归脚本之前再改回来。

## 在 GitHub Codespaces 里运行

仓库页面点 **Code → Codespaces → Create codespace on main**，机器规格选 4 核 16GB 或更高。创建时会自动执行 `.devcontainer/start.sh`：构建镜像，用 `docker-compose.cpu.yml` 启动 PostgreSQL、Redis、Ollama 和 Web，首次约 10 分钟。

- Codespaces 没有 GPU，模型默认是 `qwen3.5:4b`，在 CPU 上推理，单轮回答要几十秒到几分钟。登录、画布、轻加工等不依赖模型的功能不受影响。要换模型，先 `export OLLAMA_MODEL=...` 再执行 `bash .devcontainer/start.sh`。
- 端口 3000 默认只有你自己能访问。要给别人链接，在 Codespaces 的「端口」面板里把 3000 的可见性改成 Public，或者在本机执行 `gh codespace ports visibility 3000:public -c <codespace 名>`。
- Codespaces 不能长期运行：空闲超时最长 4 小时（`gh codespace create --idle-timeout 240m`），而且单次连续运行最多 12 小时，到点自动停止。外部访问者的请求不算"活动"，只有你在编辑器或终端里操作才会重置空闲计时。需要 24 小时在线请用自己的电脑加隧道，或者租一台云服务器。
- 当前部署的 Codespace：`agent-workbench-v3-96grq6vw67rfx5gq`，空闲超时 240 分钟，访问地址 `https://agent-workbench-v3-96grq6vw67rfx5gq-3000.app.github.dev`（端口 3000 需为 Public）。
- 这个 devcontainer 没装 SSH 服务，`gh codespace ssh` 不可用；排查问题请在浏览器里打开 Codespace 的终端。
- 停止后链接失效，需要时重新启动，服务会自动拉起，链接保持不变：`gh api -X POST /user/codespaces/<codespace 名>/start`（`gh codespace` 没有 `start` 子命令），或者在 github.com/codespaces 里点开它。
- 启动脚本会尽量自动把 3000 端口设为 Public。重启后如果别人打不开，到「端口」面板确认 3000 的可见性。
- 磁盘只有 32GB。首次构建后脚本会清理构建缓存；之后启动不再构建。如果登录返回 500、日志里有 Redis `MISCONF`，说明磁盘满了，运行 `docker builder prune -af && docker image prune -f`。
- 调试账号见下文「调试数据与接口验证」，密码都是 `Agent@123`，只用于演示，不要在公开环境放真实数据。

## 目录

```
agent/
├─ extracted/                 第 1 步：抽离的原代码（只读参考）
│  ├─ copilot/                投放 AI 数据分析助手
│  │  ├─ backend/ai/          原 ruoyi-putin 的 ai 包（不含前贴视频 prerolljob/seedance/portrait）
│  │  ├─ backend/datasource-copilot/
│  │  ├─ backend/resources/   提示词 prompts/、技能规则 ai/、CampaignAiReportMapper.xml
│  │  ├─ frontend/            views/smart/ai-analyst、global-ai-assistant、ai-analyst.ts
│  │  └─ sql/                 ai_* 建表脚本
│  └─ recreate/               二创工作台
│     ├─ backend/recreate/    原 ruoyi-putin 的 recreate 包（画布、生成、积分、创作助手代理）
│     ├─ backend/job-recreate/ 补偿放置等 SnailJob 任务
│     ├─ frontend/            views/content/deliver/derivative-work 及其 api
│     └─ sql/                 recreate_* 建表脚本
├─ web/                       第 2、3 步：新项目（Nuxt 4 + Vue 3 + Prisma + PostgreSQL + LangChain.js + LangGraph.js + Redis）
├─ docs/                      design/ 设计与进度、analysis/ 原版分析、modules/ 模块文档、ai-agents/ 原版智能体文档
├─ verify/                    环境脚本、回归测试、浏览器测试（Docker 说明见 verify/docker-setup/README.md）
├─ docker-compose.yml         PostgreSQL + Redis + Ollama(Qwen) + Web
├─ docker-compose.cpu.yml     没有 NVIDIA GPU 时叠加使用
└─ scripts/extract-legacy.ps1 抽离脚本，可重复执行
```

原项目里，创作助手的服务端 drama-agent 是一个外部服务，源码不在仓库中，所以 `extracted/` 只包含它在 manager 侧的调用代码。新项目用 LangGraph 把这个服务端重新实现了一遍。

## 技术栈与版本

| 层 | 选型 |
|---|---|
| 前端 | Vue 3.5、Nuxt 4.7（SPA 模式）、Naive UI 2.45、Vue Flow（画布）、markdown-it |
| 后端 | Nuxt server routes（Nitro/h3）、zod 校验 |
| 智能体 | LangChain.js 1.x（`@langchain/core`、`@langchain/ollama`）、LangGraph.js 1.8，检查点存 PostgreSQL |
| 数据 | PostgreSQL 17 + Prisma 7（pg 驱动适配器），Redis 7（会话、限流、运行事件流、预览令牌） |
| 模型 | Ollama + Qwen，默认 `qwen3.5:9b` |
| 部署 | Docker Compose |

### 关于"最新版免费 Qwen"

Ollama 上最新的开源 Qwen 是 `qwen4:35b-a3b`（MoE 架构，Apache 2.0 协议），q4 量化后约 37GB。这台机器是 RTX 5080 16GB 显存加 32GB 内存，放不下它。默认改用 `qwen3.5:9b`：约 7GB，能整个放进显存，支持工具调用和思考模式。

如果机器条件允许，换模型只需要改 `.env` 中的 `OLLAMA_MODEL`：

| 模型 | 体积 | 适用 |
|---|---|---|
| `qwen3.5:4b` | 约 3.5GB | 没有 GPU、只跑 CPU |
| `qwen3.5:9b`（默认） | 约 7GB | 8 到 16GB 显存 |
| `qwen3.8:27b` | 约 18GB | 24GB 显存 |
| `qwen4:35b-a3b`（最新） | 约 37GB | 显存加内存不少于 48GB |

## 启动

### 方式一：全部用 Docker（推荐）

需要 Docker Desktop。用 GPU 时还要开启 WSL2，并安装 NVIDIA 驱动。

```powershell
cd C:\project2\agent
copy .env.example .env
docker compose up -d --build
docker compose logs -f ollama-pull   # 首次启动会下载模型，约 7GB
```

打开 http://localhost:3000 。Web 容器首次启动时会自动执行数据库迁移；如果数据库是空的，还会写入调试数据。

没有 NVIDIA GPU 的机器用下面的命令启动：

```powershell
docker compose -f docker-compose.yml -f docker-compose.cpu.yml up -d --build
```

### 方式一（变体）：Windows + NVIDIA 显卡，模型用 Windows 上的 GPU

容器里用不上显卡时（没有装 NVIDIA Container Toolkit，例如在 WSL2 里直接装的 Docker Engine），让模型继续跑在 Windows 上，容器里只放 PostgreSQL、Redis 和 Web。

```powershell
cd C:\project2\agent
# 只需要做一次（管理员）：只允许 WSL 虚拟网卡访问模型端口 11434，局域网访问不到
Start-Process powershell -Verb RunAs -ArgumentList '-File','C:\project2\agent\verify\docker-setup\allow-wsl-llm-firewall.ps1'
# 启动：探测宿主机地址、让模型服务监听它、构建并启动容器、从容器里检查模型接口
powershell -File verify\docker-setup\up-windows-gpu.ps1          # 加 -NoBuild 跳过构建，加 -Down 停止
```

脚本做的事：

- Windows 宿主机在 WSL 里的地址（`vEthernet (WSL)`，例如 `172.29.48.1`）重启后可能变化，所以每次启动都重新探测，写入 `.env.windows-gpu`。
- 模型服务 `verify/llama-ollama.mjs` 用环境变量 `LLAMA_HOST` 追加监听这个地址。默认只监听 `127.0.0.1`，不会监听 `0.0.0.0`。
- `docker-compose.windows-gpu.yml` 把容器里的 `ollama`、`ollama-pull` 放进 profile `container-llm`（默认不启动），并把 `OLLAMA_BASE_URL` 指向宿主机。
- `web/nuxt.config.ts` 里的 `process.env.DATABASE_URL` 等在**构建镜像时**就被求值并写进产物，运行时只有 `NUXT_` 前缀的环境变量才能覆盖 `runtimeConfig`。所以 compose 里同时设置了 `DATABASE_URL`（给 `prisma migrate` 和种子脚本用）和 `NUXT_DATABASE_URL`（给应用用）。只设前者时，容器里的应用会连 `localhost`，健康检查全部失败。
- 在国内网络下，`.env.windows-gpu` 里默认写入 npm 和 apt 的镜像源（`NPM_REGISTRY`、`APT_MIRROR`，传给 `web/Dockerfile` 的构建参数）。网络正常时删掉这两行即可。

### 方式二：依赖用 Docker，应用在本机跑（便于开发调试）

```powershell
cd C:\project2\agent
docker compose up -d postgres redis ollama ollama-pull
cd web
npm install
npx prisma migrate deploy     # 建表
npm run db:seed               # 写入调试数据（可重复执行，会先清空）
npm run dev                   # http://localhost:3000
```

Nuxt 4.7 要求 Node 版本为 `^22.22.3` 或 `>=24.15`。本机当前是 24.13，可以运行，但安装依赖时会出现 engine 警告，建议升级 Node。

如果 Prisma 引擎下载失败（国内网络常见），先设置镜像：

```powershell
$env:PRISMA_ENGINES_MIRROR = "https://registry.npmmirror.com/-/binary/prisma"
```

## 调试数据与接口验证

调试账号的密码都是 `Agent@123`：

| 账号 | 角色 | 用途 |
|---|---|---|
| `zzj` / `cpy` / `lhm` | 优化师，福州春风组 | 数据分析助手，只能看本组数据 |
| `wjt` / `zxy` | 优化师，杭州三组 | 验证数据权限隔离 |
| `ops` | 观察者 | 数据分析助手，能看全部数据 |
| `designer` | 二创设计师，5000 积分 | 二创工作台、创作助手、轻加工、素材二创、前贴库（含编辑），带一个有内容的示例画布 |
| `designer2` | 二创设计师，300 积分 | 验证越权与积分不足；前贴库只能查看，不能编辑 |
| `admin` | 管理员 | 全部功能 |

种子数据使用固定随机种子，每次生成的结果都一样，便于对照 AI 的回答。数据包括：

- 14 部短剧，覆盖 6 种题材和 3 种语言，其中有同 IP 的多语言版本，也有一部尚未上线、用来测试"新剧预测"的剧。
- 最近 90 天的投放日报，按日期、短剧、优化师、渠道、国家展开，共 2.7 万到 2.8 万行（新上线的剧随日期推移会多出几天，所以行数随 seed 当天略有变化），总消耗约 138 万美元。
- 78 个素材，以及 2100 行素材日报。
- 同 IP 高光点、8 篇知识库文档。
- 3 个生成模型（mock）、3 个创作助手技能、个人资产、人物资产、3 个二创项目。

种子数据里还埋了两个可以被归因的异常，方便验证"对比归因"类问题：

- `861010 重生之复仇千金` 昨天消耗下降约 45%，ROI 同时下降。
- `862350 甜宠：隔壁的影帝` 昨天放量约 60%。

### 方式三：不用 Docker，全部用免安装组件在本机运行（Windows）

`verify/` 目录下的脚本会把 PostgreSQL 17、Redis 5、Ollama 下载到 `agent/.runtime/`。这些组件不写注册表，也不需要管理员权限，删掉这个目录即可恢复原状。

```powershell
cd C:\project2\agent\verify
npm install
node fetch-runtime.mjs                 # 下载组件，可断点续传；只下部分组件时：node fetch-runtime.mjs postgres redis
node start-local.mjs                   # 启动 PG、Redis、Ollama，拉取模型，执行迁移和种子数据，启动 :3000
node final.mjs                         # 回归测试：冒烟测试 + 扩展测试，结果写入 final.log
node stop-local.mjs                    # 停止所有服务
```

还没有真实模型时，可以先用假模型验证整条链路：

```powershell
$env:FAKE_LLM = '1'; node start-local.mjs
```

假模型 `fake-ollama.mjs` 实现了 Ollama 的 `/api/chat` 流式协议，按固定剧本返回工具调用和回答。

#### 下载不到 Ollama 时：用 node-llama-cpp 跑同一个 Qwen

GitHub 和 ollama.com 访问慢时，可以从 ModelScope 下载 GGUF 权重（`unsloth/Qwen3.5-9B-GGUF` 的 `Qwen3.5-9B-Q4_K_M.gguf`，约 5.7GB），再用 `llama-ollama.mjs` 在 `127.0.0.1:11434` 提供 Ollama 兼容接口。应用代码不需要任何改动。

```powershell
cd C:\project2\agent\verify
$env:npm_config_registry = 'https://registry.npmmirror.com'; npm install   # 含 node-llama-cpp（自带 CUDA 预编译包）
node fetch-runtime.mjs qwen-gguf postgres redis
$env:LOCAL_LLAMA = '1'; node start-local.mjs
node real-run.mjs build                # 用真实模型跑评测，结果写入 real-run.log
```

`llama-ollama.mjs` 做了这些适配：

- 把工具参数的 JSON Schema 转成语法约束。可选参数改为"原类型或 null"，返回前去掉 null，因为 node-llama-cpp 会把所有属性当必填。字符串的 `maxLength` 也由语法强制执行。
- 采样参数和 Ollama 默认值一致（`repeat_penalty 1.1`，`repeat_last_n 64`）。模型写长提示词时偶尔会整段循环，所以助手写的提示词由语法限制在 1000 字以内，创作助手的工具再去掉重复的短语。DRY 重复惩罚试过但没有采用：它会把工具参数里需要原样复制的日期改错。
- 出现空输出时，把请求写到 `llama-last-empty.json`，方便排查。

#### 本机验证结果（2026-12-21，RTX 5080 16GB，Qwen3.5-9B Q4_K_M）

| 测试 | 模型 | 结果 |
|---|---|---|
| 冒烟测试 + 扩展测试（`final.mjs`） | 假模型 | 全部通过 |
| 浏览器 UI 测试（`ui-run.mjs build`，Edge） | 假模型 | 35 项全部通过 |
| 真实模型评测（`real-run.mjs build`） | Qwen3.5-9B | 29/29 |
| 「写 2 条前贴文案」连续 3 次（`web/scripts/copy-repro.ts`） | Qwen3.5-9B | 每次新增 2 条不同角度的文案；文案到 5 条上限时如实告知 |

数据分析助手单轮 5~18 秒，创作助手单轮 2~12 秒。9B 模型仍有两个已知倾向，都由代码兜住了：

- 第一次回答时，有时不取数就直接编数字。防编造检查会撤回这条回答，再让模型重新取数（`server/agent/copilot/graph.ts`）。
- 偶尔一字不差地重复同一个写操作。本轮重复的写操作不会执行，拦到第 2 次就让模型直接总结（`server/agent/recreate/graph.ts`）。文案内容和已有文案重复时，工具也会拒绝。

只验证数据库这一层时，不需要 Docker。下面的命令会用 PGlite 起一个临时库，依次执行迁移、写入种子数据，再校验报表 SQL、数据权限和注入防护：

```powershell
cd verify
npm install
node run.mjs        # 结果在 verify\verify.log
```

运行冒烟测试（服务需已启动）：

```powershell
cd web
npm run smoke                       # 全部用例，含两次本地模型调用
$env:SKIP_LLM=1; npm run smoke      # 跳过需要模型的用例
```

冒烟测试覆盖以下内容：

- 登录、权限码、数据权限、越权访问。
- 对话 SSE、数据卡片、预览、CSV 导出、预览令牌的归属校验、反馈、历史会话。
- 画布操作与参数校验、生成时的积分冻结、结算与失败退回。
- 创作助手的会话快照、运行与事件流。

接口清单和原项目的对照见 [web/docs/迁移说明.md](web/docs/迁移说明.md)。

## 二期功能：轻加工、确认入库、素材二创、前贴库

| 功能 | 入口 | 做什么 | 权限码 |
|---|---|---|---|
| 轻加工 | 二创工作台 →「轻加工」页签 | 视频剪辑器：正片 / 已投放素材 / 画布里生成的视频拖进时间线，分割、转场、文字、字幕识别、BGM、人声分离、模糊、图片，导出成片（本机 FFmpeg 渲染） | `putin:recreate:lightedit` |
| 确认入库 | 二创工作台 →「确认入库」页签 | 看导出任务，确认入库（名称含 `ztec`、细分标签、产品线）、取消入库、退回重做（完整还原时间线） | `putin:recreate:lightedit` |
| 素材二创 | 顶部菜单「素材二创」 | 前贴三步（文案 → 分镜图 → Seedance 视频）、虚拟人像库、短剧解说（火山 / 腾讯）、字幕擦除，每日额度 | `putin:aivideo:use` |
| 前贴库 | 顶部菜单「前贴库」 | 前贴列表 / 上传 / 编辑、标签、AI 视频组、前贴分析（本地 Qwen）、从素材二创保存 | `content:patchLibrary:view / edit` |
| AI 写前贴 | 二创画布工具栏 | 用前贴文案能力生成候选，加到画布 | `putin:aivideo:use` |

画布上选中已生成的视频，点顶部多选条里的「导出到轻加工」可以直接带进时间线。

二创工作台（`/recreate`）是一个页面四个页签：任务列表 / AI制作 / 轻加工 / 确认入库，界面按原项目 `derivative-work` 的深色画布和浮动工具条重做。任务列表按「最近 7 天 + 仅本人」筛选，同设计组同事的项目可以只读查看或复制，旧地址 `/recreate/:id` 会跳转到 `/recreate?projectId=:id`。说明见 [docs/modules/recreate/project-page-shell.md](docs/modules/recreate/project-page-shell.md)。

### 它依赖什么
- **FFmpeg**：渲染、合成、探测都用它。本机用 `FFMPEG_PATH` / `FFPROBE_PATH`；Docker 镜像里 apt 安装（Debian bookworm 为 FFmpeg 5.1，xfade 转场种类比本机 9.1 少，渲染时自动降级成淡入淡出并在任务里写警告），中文字体 `fonts-wqy-microhei`。
- **媒体目录**：`MEDIA_DIR`（上传、渲染产物、种子媒体），地址 `/media/...`，支持 Range。Docker 里是命名卷 `media`。种子媒体的合成缓存在 `MEDIA_SEED_CACHE_DIR`。
- 供应商（Seedance、火山、腾讯云、COS）全部用 mock 代替，产物是真实媒体；字幕识别和人声分离也是 mock（台词来自媒体元数据，分离用声道构造）。前贴文案和前贴分析用本地 Qwen。
- 不要给 Ollama 请求加 `format: 'json'`：本机模型服务对它的实现不稳定（实测全部输出非法 JSON）。

### 验证
先清登录限流（`node verify/clear-rate.mjs <redis 库号>`，主库是 0），再跑：

```powershell
cd C:\project2\agent\web
$env:BASE_URL='http://localhost:3000'
npx tsx scripts/lightedit-api-test.ts          # 轻加工接口，含真实 FFmpeg 渲染（144 项）
npx tsx scripts/aivideo-api-test.ts            # AI 视频与前贴库接口，含真实模型（143 项；$env:SKIP_LLM=1 跳过模型步骤）
cd ..
node verify/lightedit-ui-test.mjs              # 浏览器：剪辑、导出、确认入库、退回、画布联动（52 项）
node verify/workbench-ui-test.mjs              # 浏览器：任务列表、只读视图、新建 / 编辑 / 复制 / 删除、画布工具条（54 项，改动都在自己新建的项目里）
$env:SKIP_LLM=1; node verify/aivideo-ui-test.mjs   # 浏览器：素材二创与前贴库（20 项）
```

三个独立开发环境（`.env.s1/s2/s3`，各自的库、Redis 库和媒体目录）用法见 [docs/design/lightedit-aivideo.md](docs/design/lightedit-aivideo.md) §8。

### 文档
- 模块文档：[docs/modules/](docs/modules/README.md)，每个页面、组件、模块、接口组、后台任务一篇；找东西用 `node web/scripts/docs-index.mjs --find <关键词>`，校验用 `node web/scripts/docs-index.mjs --check --strict`。
- 设计与进度：[docs/design/](docs/design/PROGRESS.md)；原版分析：[docs/analysis/](docs/analysis)。

## 生成服务说明

原项目的生图和生视频调用 Seedance 等付费接口。新项目默认使用 `mock` 生成器：结果是用本机 FFmpeg 生成的真实 PNG / mp4（视频带台词字幕和可分离的人声 / 音乐音轨，存放在 `MEDIA_DIR`，地址 `/media/...`），耗时 3 到 15 秒，不依赖任何外部服务，也不产生费用；找不到 FFmpeg 时退回 SVG 占位图。FFmpeg 用 `node verify/fetch-runtime.mjs ffmpeg` 下载，路径写进 `web/.env` 的 `FFMPEG_PATH` / `FFPROBE_PATH`。轻加工、确认入库、AI 视频编排、前贴库的一期地基（表结构、契约、媒体工具、开发环境）见 [docs/design/lightedit-aivideo.md](docs/design/lightedit-aivideo.md)。提示词里包含"失败测试"时，会模拟一次生成失败，用来验证积分退回。生成链路的其余部分都按原逻辑实现，包括积分冻结、并发上限、结果放置与补偿、成品入个人资产库。以后接入真实服务时，只需要替换 `server/recreate/generate.ts` 里 `tickGenerateWorker` 的生成部分。
