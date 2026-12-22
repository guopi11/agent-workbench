---
title: 字幕识别（mock provider）
type: module
summary: 提交 1~20 个视频片段做字幕识别：mock 读台词时间轴并按「过半保留」规则截取，Redis 缓存 24 小时，后台 worker 推进
files:
  - server/lightedit/subtitle-service.ts
  - server/api/subtitle/
apis:
  - POST /api/subtitle/task/submit
  - GET /api/subtitle/task/get
tables: [SubtitleTask, SubtitleItem]
env: [ASR_PROVIDER, SUBTITLE_MOCK_DELAY_MS]
keywords: [字幕识别, 语音识别, ASR, 台词, transcript, mock, whisper, SUB-05, 过半保留, 缓存, SubtitleRecognizeController, /putin/subtitle/task, 识别字幕, taskNo]
related: [lightedit/render-worker.md, lightedit/shared-contract.md, lightedit/dictionaries.md, lightedit/seed-data.md]
owner: S1
updated: 2026-12-22
---

# 字幕识别（mock provider）

权限码 `putin:recreate:lightedit`（管理员绕过）。

## 职责与边界
- 剪辑器「识别字幕」按钮的后端：前端把时间线上的视频片段按源视频的 `[startMs, endMs]` 提交，轮询取回每个片段的句子（时间相对片段起点），再自己生成字幕文字片段。
- **当前只有 mock provider**，没有真的语音识别。留给 whisper 的位置是 `recognizeItem()` 里 `ASR_PROVIDER` 的分支。
- 不做：下载转码、提取音频、说话人分离、标点修正。

## 数据流与状态
```
submit ──► 逐片段查 Redis 缓存 ──► 建 SubtitleTask + N 个 SubtitleItem
              命中：item 直接是 success / empty        未命中：pending
                                                      │ worker 每 2 秒领取（pending 要等够 mock 延迟）
                                                      ▼
                                       asr ──► success / empty / failed ──► 全部终态后任务 done
```

| 层级 | 库里的取值 | 对外取值 |
|---|---|---|
| 任务 `SubtitleTask.status` | `processing` / `done` | 同左 |
| 片段 `SubtitleItem.status` | `pending`、`extracting`、`asr`、`success`、`empty`、`failed` | `pending / extracting / asr` 统一显示 `processing`；其余原样 |

- `extracting` 是为将来真实识别（先抽音频）预留的，当前代码从不把片段置为这个状态，领取 SQL 里仍会处理它。
- **`done` 不代表成功**：任务只表示「没有未结束的片段了」，里面可以有 `failed` 的片段，前端要逐个看 `items[].status`。
- 全部命中缓存时，任务在创建那一刻就是 `done`，第一次响应里就带着完整结果，不用轮询。

## POST /api/subtitle/task/submit
请求体：

| 字段 | 说明 |
|---|---|
| `items[]` | 必填，1~20 个 |
| `items[].key` | 1~64 字符，同一请求内不能重复；前端用它对应回时间线上的片段 |
| `items[].videoUrl` | 1~2048 字符；必须是 `/media/...`（文件存在）或允许的 http(s) 地址 |
| `items[].startMs` | 整数 ≥ 0 |
| `items[].endMs` | 整数 ≤ 24 小时，且必须大于 `startMs` |
| `language` | 可选，≤ 16 字符；不校验是否在 `Language` 表里 |
| `shortPlayCode` | 可选；`language` 为空时用该剧的 `Drama.language` |
| `bizType`、`bizId` | 可选，仅存档（契约里 `bizType` 是 `recreate`，后端不限制取值） |

响应 `SubtitleTaskResp`：

```json
{
  "taskNo": "SR2026122210301512ab34cd",
  "status": "processing",
  "items": [
    { "key": "seg-1", "status": "success", "sentences": [{ "startMs": 0, "endMs": 2100, "text": "…" }], "errorMessage": null },
    { "key": "seg-2", "status": "processing", "sentences": [], "errorMessage": null }
  ]
}
```

`sentences` 只在 `success` 时有内容，时间相对该片段起点；`errorMessage` 只在 `failed` 时有值。`taskNo` = `SR` + 北京时间 `yyyyMMddHHmmss` + 8 位十六进制。

| 条件 | 状态码 | 文案 |
|---|---|---|
| 没有片段 | 400 | 请至少提交一个识别片段 |
| 超过 20 个 | 400 | 单次最多识别 20 个片段 |
| `key` 为空 / 过长 | 400 | 片段标识不能为空 / 片段标识过长 |
| `videoUrl` 为空 | 400 | 片段视频地址不能为空 |
| `startMs` 为负 | 400 | 片段起点不能为负 |
| `key` 重复 | 400 | 片段标识重复：k |
| `endMs <= startMs` | 400 | 片段 k 的结束时间必须大于起点 |
| 地址格式不对、本站文件不存在、外链是内网 IP | 400 | 片段 k 的视频地址无效或文件不存在 |
| 总时长（Σ endMs − startMs）超过 5 分钟 | 400 | 单次识别总时长不能超过 5 分钟，请分段识别 |
| 限流 30 次 / 分钟，桶 `lightedit-subtitle-submit` | 429 | 操作过于频繁，请稍后再试 |

字段类型不对（如 `startMs` 传了小数）是 zod 的英文类型错误，前缀「参数不合法：…」。

## GET /api/subtitle/task/get?taskNo=
- `taskNo` 必须匹配 `^SR\d{14}[0-9a-f]{8}$`，否则 400「参数 taskNo 不合法」。
- 只能查**本人**提交的任务，别人的和不存在的一样返回 404「字幕识别任务不存在」，**管理员也不例外**。
- 没有限流（前端每 2 秒一次，3 分钟超时，连续 3 次查询失败就放弃，常量在 `SUBTITLE_LIMITS`）。

## mock 识别规则
`recognizeItem()` 的判断顺序：
1. `ASR_PROVIDER` 不是 `mock` → 抛错，片段 `failed`，文案「ASR_PROVIDER=x 尚未接入，请改用 mock」。
2. 地址不可读 → `failed`「视频地址无法读取」。
3. ffprobe 发现**没有音轨** → `empty`。
4. 本站媒体且 `MediaFile.meta.transcript` 有台词 → 按 **SUB-05 规则**截取（见下）。
5. 否则（外链、没有台词时间轴的本站文件，如渲染成片、用户上传的视频）→ 生成占位句：每 2.5 秒一句，每句持续 2.2 秒，文字是 `[mock] 第N句`。
6. 结果句子为空 → `empty`，否则 `success`。

**SUB-05 截取规则**（`cutTranscript`）：一句台词与片段窗口 `[startMs, endMs]` 的重叠时长必须**严格大于**该句总时长的一半才保留；保留后把起止截到窗口边界，再减去 `startMs` 变成相对时间，按起点排序。边界恰好一半的丢弃。规则编号 SUB-05 取自原版后端分析（`docs/analysis/lightedit-backend.md` §7 的「跨边界规则」）。它的效果是片段边界只切到一两个字的半句话不会进字幕。

种子里的正片和已投放素材视频都带台词时间轴（`seed-media` 合成时写入），所以在种子数据上识别结果是真实可读的台词。

## 缓存
- key：`md5(去掉 query 的 videoUrl | startMs | endMs | language 或空串)`，Redis 键 `agent:lightedit:subtitle:cache:<md5>`，TTL 24 小时（`SUBTITLE_LIMITS.cacheTtlSec`）。
- **读**在 submit 时；**写**在 worker 识别出 `success` / `empty` 之后。`failed` 不缓存，重新提交会重试。
- `language` 是 key 的一部分，同一个片段换语言重新识别会各缓存一份，尽管 mock 不看语言。
- Redis 读写失败一律忽略（视为未命中 / 不缓存），不会让提交失败。
- 缓存不跟随源文件变化：本站文件名带 uuid，一般不会被原地替换；外链内容变了 24 小时内仍返回旧结果。

## 后台处理
由 [后台 worker](render-worker.md) 的 `subtitle` 任务每 2 秒调 `tickSubtitleWorker`：

- 领取条件：`pending` 且 `createdAt <= now − SUBTITLE_MOCK_DELAY_MS`（缺省 1500ms，0~60000，模拟识别耗时，测试时可设 0）；或 `extracting / asr` 且租约过期。一次最多 4 个，`FOR UPDATE SKIP LOCKED`。
- 租约 3 分钟，**没有续约心跳**。mock 几十毫秒就跑完，不会触发；换成真实 whisper 后要补心跳，否则超过 3 分钟的识别会被重复领取。
- 重复领取（租约过期）时 `retryCount + 1`；`retryCount > 2` 直接置 `failed`「识别超时（多次重试仍未完成）」。从 `pending` 首次领取不加。
- 每个片段处理完调 `markTaskDone`：没有非终态片段就把任务置 `done`（条件带 `status = 'processing'`）。
- 失败文案取错误首行，截 250 字符。
- tick 会 `await` 整批 4 个都处理完才返回，期间插件不会再开新一轮（`busy`），所以单实例吞吐约每批 4 个。

## 数据
| 表 | 读 / 写 | 说明 |
|---|---|---|
| `SubtitleTask` | 读写 | `creatorId` 即提交人；`(creatorId, createdAt)` 索引 |
| `SubtitleItem` | 读写 | `(taskId, itemKey)` 唯一；`cacheKey` 用于回写缓存；`sentences` 是 JSON `[{startMs,endMs,text}]` |
| `MediaFile` | 读 | 读 `meta.transcript` |
| `Drama` | 读 | 取默认语言 |

`Language.asrCode`（whisper 语种码）目前没有代码使用，留给真实识别。

## 与原版的差异
- 原版转发到 media-workflow 的字幕识别服务：FFmpeg 截取 `[start − 3s, end + 3s]` 的 16kHz 音频，提交火山异步 ASR，再按句末标点和词级时间戳拆句；`extracting` 超 3 分钟打回重试（最多 2 次），`asr` 超 10 分钟判失败。这里是 mock：句子内容来自种子里合成的台词（或占位句），没有前后 3 秒的余量，没有拆句，也没有 `asr` 10 分钟超时。
- 路径 `/putin/subtitle/task/*` → `/api/subtitle/task/*`。
- 增加了 24 小时结果缓存与统一的 20 片段 / 5 分钟上限校验，常量集中在 `shared/lightedit.ts` 的 `SUBTITLE_LIMITS`。

## 测试
`scripts/lightedit-api-test.ts` 字幕段：提交、轮询、台词截取、缓存命中（第二次提交即 `done`）、无音轨、校验错误。

## 排查
- 提交后一直 `processing` → worker 没跑（`DISABLE_WORKER`），或 `SubtitleItem` 卡在 `asr` 等租约过期（3 分钟）。
- 识别结果全是「[mock] 第N句」→ 该文件在 `MediaFile.meta` 里没有 `transcript`（渲染成片、上传视频、外链都是这样），属正常。
- 结果是 `empty` → 没有音轨，或台词和片段窗口的重叠都没超过一半。
- 同一个片段两次识别结果不同 → 第二次命中了缓存才会相同；不同说明 `startMs / endMs / language` 有一个不同，或缓存已过期。
- 想重新识别又总是命中缓存 → 删 Redis 键 `agent:lightedit:subtitle:cache:<md5>`，或改一下 `startMs`。
- `failed`「ASR_PROVIDER=whisper 尚未接入」→ 环境变量设错了，当前只能用 `mock`。
- 查询别人的任务号返回 404 → 设计如此，只能查自己的。
