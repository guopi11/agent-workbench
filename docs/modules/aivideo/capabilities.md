---
title: AI 视频六项能力的实现与接口
type: module
summary: 前贴文案（本地 Qwen）、分镜图、Seedance 视频、火山 / 腾讯解说、火山擦字幕各自的步骤、产物、mock 规则，以及提示词、文本槽和 14 个创建 / 详情 / 音色接口
files:
  - server/aivideo/handlers/pre-roll-text.ts
  - server/aivideo/handlers/storyboard-image.ts
  - server/aivideo/handlers/seedance-video.ts
  - server/aivideo/handlers/volcano-narration.ts
  - server/aivideo/handlers/tencent-narration.ts
  - server/aivideo/handlers/subtitle-erase.ts
  - server/aivideo/handlers/narration-writer.ts
  - server/aivideo/prompts/
  - server/aivideo/providers/qwen-text.ts
  - server/aivideo/media.ts
  - server/api/ai-video/pre-roll/image-tasks.post.ts
  - server/api/ai-video/pre-roll/image-tasks/
  - server/api/ai-video/pre-roll/seedance-tasks.post.ts
  - server/api/ai-video/pre-roll/seedance-tasks/
  - server/api/ai-video/pre-roll/seedance/
  - server/api/ai-video/pre-roll/text-tasks.post.ts
  - server/api/ai-video/pre-roll/text-tasks/
  - server/api/ai-video/drama-recap/
apis:
  - POST /api/ai-video/pre-roll/text-tasks
  - GET /api/ai-video/pre-roll/text-tasks/get
  - POST /api/ai-video/pre-roll/image-tasks
  - GET /api/ai-video/pre-roll/image-tasks/get
  - POST /api/ai-video/pre-roll/seedance-tasks
  - GET /api/ai-video/pre-roll/seedance-tasks/get
  - GET /api/ai-video/pre-roll/seedance/voice-options
  - GET /api/ai-video/pre-roll/seedance/voice-options/:/preview
  - POST /api/ai-video/drama-recap/volcano-narration-tasks
  - GET /api/ai-video/drama-recap/volcano-narration-tasks/get
  - POST /api/ai-video/drama-recap/tencent-narration-tasks
  - GET /api/ai-video/drama-recap/tencent-narration-tasks/get
  - POST /api/ai-video/drama-recap/volcano-subtitle-erase-tasks
  - GET /api/ai-video/drama-recap/volcano-subtitle-erase-tasks/get
tables: [AiVideoTask, AiVideoTaskItem, AiVideoProviderAttempt, AiVideoAsset]
env: [AIVIDEO_LLM_TIMEOUT_MS, OLLAMA_BASE_URL, OLLAMA_MODEL]
keywords: [前贴文案, PRE_ROLL_TEXT, 分镜图, STORYBOARD_IMAGE, Seedance, SEEDANCE_VIDEO, 火山解说, 腾讯解说, 擦字幕, 字幕擦除, 导演规则, 提示词, Qwen, extractBalancedJson, 修复重试, 文本槽, format json, mock, 失败测试, 失败一次, 音色, voice-options, 分片, narration]
related: [aivideo/overview.md, aivideo/task-service.md, aivideo/worker.md, aivideo/portraits-assets.md, platform/ffmpeg-synth.md, platform/llm.md]
owner: S3
updated: 2026-12-22
---

# AI 视频六项能力的实现与接口

每项能力有一对接口：`POST …-tasks` 创建（返回 `{ taskId, status }`）、`GET …-tasks/get?taskId=` 查询详情。它们都是 `api.ts` 里的工厂生成的，权限 `putin:aivideo:use`，创建限流 30 次 / 分钟。请求校验在 `schemas.ts`，文案与原版一致；请求 / 响应类型在 `shared/aivideo.ts`。公共流程见 [任务服务](task-service.md)，调度见 [worker](worker.md)。

## 1. 前贴文案 `PRE_ROLL_TEXT`（本地 Qwen）
- 请求：`dramaInfo`（≤ 10000）、`referencePreRolls`（≥ 1 条）、`count` 5~8（默认 5）、`durationSeconds` 4~30（默认 15）、`model`（原版白名单，只进快照与 hash，实际都走本地模型）。
- 流程：`PREPARING` → `SUBMITTING`（阶段 `GENERATING_TEXT`，20%）→ 逐个候选生成（20% → 90%）→ **一个事务内**写 `count` 个 `TEXT_CANDIDATE` + `SUCCEEDED`。
- **每个候选单独调用一次模型**，带不同的切入角度（`ANGLE_POOL`：秘密、背叛、身份反转、危险、选择、异常物件、误会、倒计时，起点按任务 id 错开），并要求避开已生成的候选。
- 校验失败（镜头数 = `targetShotCount`、旁白词数在 `narrationWordRange` 内、镜号连续、总时长对得上目标等）→ 把错误和上次输出交回模型修复，每个候选最多 `MAX_REPAIRS = 2` 次。镜号重排、时长差 ≤ 镜头数时自动调整，都写进 `warnings`。**外层结构类错误**（根对象不是 `{"candidate":…}`、模型只吐了一个镜头等）在修复重试后仍出现时，整体重来一次（丢掉错误输出，用原始提示词重新生成；每个候选最多 1 次），所以单个候选最多调用 4 次模型。
- **任一候选最终失败，整个任务失败**（全有或全无，与原版一致）。每次模型调用记一条 `AiVideoProviderAttempt`（`QWEN_LOCAL` / `CHAT_COMPLETION`），任务记 `promptVersion` / `requestModel` / `actualModel` 和 `resultSummary.candidateStats`（评测脚本读取）。
- 重启恢复：租约过期后重新领取，上一轮停在 `SUBMITTING` 的 Attempt 记 `FAILED(INTERRUPTED)`，整轮重新生成（本地模型没有成本）。
- **为什么不用 Ollama `format: 'json'`**：本机模型服务 `verify/llama-ollama.mjs` 用 node-llama-cpp 的 JSON 语法约束实现它，对 Qwen3.5 不稳定，实测 3 次全部输出不是合法 JSON（`{"` 后一长串空白或缺键名）；不加 `format` 3 次全部合法且更快。所以只靠提示词 + 严格校验 + 修复重试 + `extractBalancedJson`（括号配对取第一个 JSON 对象，去掉 `<think>` 和代码围栏）。不要改共享模型服务，也不要再加回 `format`。
- 提示词在 `prompts/`：`director.ts`（导演规则，针对 9B 模型改写过：镜头数写成「恰好 N 个」）、`pre-roll-text.ts`（系统提示、候选 / 修复用户提示、版本号 `PRE_ROLL_TEXT_PROMPT_VERSION`）、`media.ts`（分镜、Seedance、解说词提示）。改提示词要同步升版本号，版本会写进任务，方便对比评测结果。
- 本地模型不可用（连接被拒）→ 任务 `FAILED`，错误码 `LLM_UNAVAILABLE`，不是超时。单次调用超时 `AIVIDEO_LLM_TIMEOUT_MS`（默认 300 秒）。

## 2. 分镜图 `STORYBOARD_IMAGE`（mock）
- 请求：`shots`（镜头表，规则同上）、`count`（候选数）、可选 `requirements`。
- 进入 `SUBMITTING` 时一次建 `count` 个 `IMAGE_CANDIDATE`，每个候选独立 Attempt（3~7 秒），进度 20% → 90% 平均步进。
- 产物：`media.ts` 的 `synthStoryboardSheet` 画 contact sheet（PNG），每格写镜号、景别 / 运镜 / 时长和画面内容；尺寸由 `storyboardLayout(镜头数)` 决定，第二行少一格时居中。
- 聚合：全成功 `SUCCEEDED`，部分成功 `PARTIAL_FAILED`（`IMAGE_CANDIDATE_FAILED`），全失败 `FAILED`。候选可单独重试，重试后「至少一个成功才更新」重新聚合。

## 3. Seedance 视频 `SEEDANCE_VIDEO`（mock，计额度）
- 请求：`model`（`doubao-seedance-2.0` / `-fast` / `-mini` / `2.5`，旧别名在 `SEEDANCE_MODEL_ALIAS`）、`shots`、`narrationText`、`voiceStyle` / `voiceId`、`requirements`、`durationSeconds`、参考图 / 参考视频（资产、分镜候选、虚拟人像）。
- **时长上限随模型：2.0 系列 15 秒，2.5 是 30 秒**（`seedanceMaxDuration`）。
- 步骤：`SUBMITTING_SEEDANCE`(20) → `WAITING_SEEDANCE`(40) → `TRANSFERRING_SEEDANCE_RESULT`(75) → `SUCCEEDED`。产物 720×1280 mp4，时长 = `durationSeconds`，字幕显示旁白；有本地参考图时第一张作背景。
- 参考引用在创建时冻结（见 [任务服务](task-service.md)）。分镜候选带 `sourceImageTaskId` / `sourceImageItemId` 回链，原版会丢掉。
- 音色：`GET …/seedance/voice-options` 返回 `SEEDANCE_VOICES`；`…/voice-options/:voiceId/preview` 返回 `aevalsrc` 合成的 WAV 试听。

## 4. 火山解说 `VOLCANO_NARRATION`（mock，计额度）
- 单个视频，输入时长取值顺序：资产时长 → 前端旁路 `probedDurationMs` → ffprobe → 120 秒；必须在 20~1800 秒。
- 切分（`planSegments`）：≤ 285 秒一片，最多 7 片，每片 20~285 秒，首尾相接（mock 没有关键帧，在均匀点切）。每片独立 Attempt（8~15 秒）。
- 每片产出 3 个工件：分片视频（`FINAL_VIDEO`，挂 itemId）、`narration.srt`、`narration_script.json`（校验后只存不返回）。多片最后 concat 成任务级 `FINAL_VIDEO`，单片复用分片资产。
- 部分分片失败 → `PARTIAL_FAILED`（`SEGMENT_FAILED`），失败 / 超时分片可重试，父任务重新打开。

## 5. 腾讯解说 `TENCENT_NARRATION`（mock，计额度）
- 多个视频有序输入（`TENCENT_NARRATION_LIMITS`）；脚本模式先生成 UTF-8 TXT（`NARRATION_SCRIPT_INPUT`）。
- 步骤：`SUBMITTING_MPS_DIRECT`(15) → `WAITING_MPS`(35) → `VERIFYING_COS_OUTPUT`(75) → `SUCCEEDED`。产物一个 `FINAL_VIDEO`，时长 = `narrationTimeLimit` 或输入时长之和（未知按 60 秒，mock 上限 180 秒）。

## 6. 火山擦字幕 `VOLCANO_SUBTITLE_ERASE`（mock）
- `SUBMITTING_LAS_DIRECT`(20) → `WAITING_LAS`(40) → `TRANSFERRING_RESULT`(75)。本地输入用 FFmpeg 对底部字幕区做 `boxblur` 覆盖，尺寸、时长、音轨与输入一致；外部地址退回合成视频。

## 解说词（两种解说共用）
`narration-writer.ts`：先让本地 Qwen 写几句（**最多等 3 秒拿文本槽**，单次调用超时 90 秒），拿不到或失败就用模板（中英各 8 句）。只影响 mock 产物里烧录的字幕与 SRT / JSON 脚本，**不影响任务成败**。

## mock 触发词
输入文案里含 `失败测试`：该任务必失败；含 `失败一次`：第一次失败，重试成功。各能力 mock 耗时范围见 `MOCK_DURATION_MS`。

## 排查
- 前贴文案任务 `FAILED`，错误码 `LLM_RESPONSE_INVALID`：看 `resultSummary.candidateStats[*].errors`，通常是旁白词数不在范围或镜头总时长对不上；评测脚本 `scripts/aivideo-api-test.ts` 不加 `SKIP_LLM=1` 会真调模型（约 3~5 分钟）。
- 任务 `FAILED`，错误码 `LLM_UNAVAILABLE`：本机 11434 的模型服务没起；容器里访问宿主机地址见 `verify/docker-setup/README.md`。
- Seedance 创建报「时长不能超过 N 秒」：看选的模型，2.0 系列上限 15 秒。
- 火山解说创建报时长不合法：输入不足 20 秒或超过 1800 秒；外部地址又没带 `probedDurationMs` 时按 120 秒算。
- 分镜图是空白或文字重叠：`media.ts` 里 `drawtext` 依赖 `fontFile()`，容器里要装 `fonts-wqy-microhei`（Dockerfile 已装）。
