---
title: 人声分离（mock provider）
type: module
summary: 把视频 / 音频拆成人声轨和 BGM 轨并算 RMS 波形：确定性 taskId 去重，mock 用中置 / 两侧公式，BGM 轨必须同相
files:
  - server/lightedit/separation-service.ts
  - server/api/separation/
apis:
  - POST /api/separation/task/create
  - GET /api/separation/task/get
tables: [SeparationTask]
env: [SEPARATION_PROVIDER]
keywords: [人声分离, 音源分离, 去人声, BGM 分离, vocals, 中置, 两侧, 同相, 反相, pan, 波形, RMS, demucs, UVR, SeparationTaskController, /putin/separation/task, taskId, sep_]
related: [lightedit/render-worker.md, lightedit/shared-contract.md, lightedit/backend-common.md, platform/media-storage.md]
owner: S1
updated: 2026-12-22
---

# 人声分离（mock provider）

权限码 `putin:recreate:lightedit`（管理员绕过）。

## 职责与边界
- 剪辑器里对一个视频片段「分离人声」：产出一条人声音频、一条 BGM 音频，以及两条音频的 RMS 波形（前端画波形用）。前端拿到后把原片段静音，把两条轨加进人声轨 / BGM 轨。
- **只有 mock provider**：不是真的 AI 分离，而是利用立体声声道关系做数学分离，对种子素材效果很好，对普通混音文件效果有限。留给 demucs / UVR 的位置是 `separate()` 里 `SEPARATION_PROVIDER` 的分支。
- 产物存成 `MediaFile`（`source = 'separation'`，所有者是创建人），格式 m4a（AAC）。

## 确定性 taskId
`taskId = "sep_" + md5(inputUrl|startTime|endTime) 的前 16 位十六进制`，三个值缺省时按空串参与。

- 同样的请求得到同样的 `taskId`，天然去重：已完成的不会重跑，进行中的返回同一个，失败的被重置重跑。
- 哈希的是**提交时的原始字符串**。同一个文件写成 `/media/a.mp4` 和 `http://localhost:3000/media/a.mp4`，或者带不同的 query，是两个任务。起止时间 `0` 和不传也是两个任务。
- 测试脚本每次用不同的结束时间，否则第二次运行会直接命中上次的已完成任务，测不到分离逻辑。

**多人命中同一个任务的现状**：`create` 对已存在且未失败的任务直接返回它，不看创建人；但 `get` 只允许**创建人和管理员**查询，别人返回 404「人声分离任务不存在」。所以两个用户提交完全相同的请求时，第二个用户的 `create` 成功、之后轮询 `get` 会一直 404。`separation-service.ts` 里 `getSeparation` 的注释写的是「允许不同用户命中同一任务」，与代码实际行为不一致，以代码为准。失败任务被任何人重新 `create` 时，`creatorId` 会改成这个人。

## 接口

### POST /api/separation/task/create
请求：

| 字段 | 必填 | 范围 |
|---|---|---|
| `inputUrl` | 是 | 1~2048 字符，`/media/...`（文件存在）或允许的 http(s) |
| `fileType` | 是 | `video` 或 `audio`。只存档，处理时一视同仁（都 `-vn`） |
| `startTime` | 否 | 秒，0~86400 |
| `endTime` | 否 | 秒，0~86400；两者都给时必须 `endTime > startTime` |

响应 `SeparationTaskResp`：`taskId`、`inputUrl`、`fileType`、`status`（`pending / processing / completed / failed`）、`vocalsUrl`、`bgmUrl`、`vocalsWaveform`、`bgmWaveform`、`error`、`createTime`、`updateTime`。**产物地址、波形只在 `completed` 时有值，`error` 只在 `failed` 时有值**。

| 条件 | 状态码 | 文案 |
|---|---|---|
| `inputUrl` 为空 | 400 | 请提供音视频地址 |
| `fileType` 不是 video / audio | 400 | fileType 只能是 video 或 audio |
| 两个时间都给且 `endTime <= startTime` | 400 | 结束时间必须大于起点 |
| 地址格式不对、本站文件不存在、外链是内网 IP | 400 | 音视频地址无效或文件不存在 |
| 限流 30 次 / 分钟，桶 `lightedit-separation-create` | 429 | 操作过于频繁，请稍后再试 |

副作用：新任务写一行 `SeparationTask`（`pending`）；已失败的任务重置为 `pending`、清 `error / retryCount / leaseUntil`。并发创建同一任务撞唯一索引时回读已有行。

### GET /api/separation/task/get?taskId=
`taskId` 必须匹配 `^sep_[0-9a-f]{16}$`，否则 400「参数 taskId 不合法」。任务不存在，或调用者既不是创建人也不是管理员 → 404「人声分离任务不存在」。没有限流（前端每 3 秒轮询，5 分钟超时，同一个编辑器同时只提交 1 个，常量 `SEPARATION_LIMITS`）。

## mock 分离公式，以及为什么 BGM 轨必须同相
种子音频按固定方式合成：`L = V + M`，`R = V − M`，其中 V 是人声，M 是音乐。人声在左右声道里同相（中置），音乐反相（两侧）。于是：

```
VOCALS_AF = pan=mono|c0=0.5*c0+0.5*c1,highpass=f=150,lowpass=f=4000
BGM_AF    = pan=stereo|c0=0.5*c0-0.5*c1|c1=0.5*c0-0.5*c1
```

- 人声 = (L+R)/2 = V，单声道；再带通 150~4000Hz，进一步压掉残留的音乐。
- BGM = (L−R)/2 = M，**左右声道输出同一个信号**。

**BGM 必须左右同相，不能写成 `c1 = 0.5*c1 − 0.5*c0`（或设计文档 §9.3 里的 `c1=c1-c0`）。** 后者得到 (M, −M)，是反相立体声：在立体声里听着没问题，一旦下游混成单声道（手机单喇叭、浏览器的单声道下混、任何 `pan=mono` 或 `-ac 1`）左右相消，BGM 轨直接变静音。这是接手实现时定下的决定，别改回去。

对种子素材的实测：中置路里音乐残留比原混音低约 62.7dB（设计文档 §3.6）。

边界情况：
- **单声道源**：没有两侧信息，但结果**不是静音**。在本机 FFmpeg 9.1 上实测，`pan` 把不存在的 `c1` 当 0，BGM 轨变成原声的 0.5 倍（约 −6dB），里面仍含人声；人声轨同理是 0.5 倍原声再带通。代码注释里写的「结果接近静音」不准确。Docker 里 FFmpeg 5.1 未验证。
- 普通混音（不是按上面方式合成的）：中置 / 两侧只能分出「居中的东西」和「两侧的东西」，人声和音乐都有居中成分时分不干净。
- 起止时间用输入侧 `-ss / -t`：只给起点就从起点到结尾；只给终点是 `-t 终点`；都给是 `-ss 起点 -t (终点 − 起点)`。
- 产物都是 AAC：人声 128k 单声道，BGM 160k 立体声。

## 波形
`rmsWaveform(file)` 对产出的 m4a 再跑一次 ffmpeg 解码：16kHz 单声道 `s16le` 走管道，每 640 个采样（0.04 秒）算一个 RMS，`sqrt(mean(x²))`，样本先除以 32768，结果 4 位小数，范围 0~1，末尾不足一个窗口的也输出一个点。人声和 BGM 各算一次，并行。点数 ≈ 时长 / 0.04（测试允许 ±4 个点的误差）。波形存在 `SeparationTask` 的 JSON 列里。

## 后台处理
由 [后台 worker](render-worker.md) 的 `separation` 任务每 2 秒调 `tickSeparationWorker`：

- 领取条件：`pending`，或 `processing` 且租约过期；`FOR UPDATE SKIP LOCKED`，先进先出。领取时置 `processing`，租约 5 分钟；从 `processing` 重新领取（租约过期）才让 `retryCount + 1`。
- 并发 2，常量，进程级（模块变量 `running`）。
- 一次处理：临时目录 → 人声 ffmpeg → BGM ffmpeg（各自超时 10 分钟，串行）→ 两条波形并行算 → 两个文件依次 `saveFile`（移动入 `MEDIA_DIR`）→ 带 `status = 'processing'` 条件写 `completed`。
- `retryCount > 2` 时直接失败「分离超时（多次重试仍未完成）」。任意异常 → `failed`，`error` 是错误前 3 行拼接，截 500 字符。
- **没有租约心跳**。租约 5 分钟，而 ffmpeg 超时是 10 分钟 × 2。mock 分离几秒就完成，不会遇到；换成真实模型后，耗时超过 5 分钟的任务会被同一个或别的进程再次领取，出现重复处理，需要先补心跳。
- 写 `completed` 失败（比如任务已被改状态）时已落盘的两个产物没人引用，不会被清理。

## 数据
| 表 | 读 / 写 | 说明 |
|---|---|---|
| `SeparationTask` | 读写 | `taskId` 唯一；`startTime / endTime` 是 `Float`（秒）；`vocalsMediaId / bgmMediaId` 指向 `MediaFile`；`creatorId` 可空 |
| `MediaFile` | 写 | 两条产物，`meta` 带 `separationTaskId` 与 `track` |

## 与原版的差异
- 原版 `/putin/separation/task/*` 转发给 media-workflow 的真实分离服务，且**不校验归属**，任何登录用户可按 `taskId` 查。这里只允许创建人和管理员查。
- 原版下游失败有兜底文案「创建音源分离任务失败」「查询音源分离任务失败」；这里没有下游，失败文案来自 ffmpeg 或校验。
- `taskId` 的确定性哈希、波形 0.04 秒间隔、状态四态与原版保持一致，前端不用改。

## 测试
`scripts/lightedit-api-test.ts` 的人声分离段：创建、轮询到完成、波形点数与取值范围、两条轨都有能量、`/media` 可访问、相同请求返回同一已完成任务、他人 `get` 得 404、校验错误。**没有覆盖「他人 create 同一请求再 get」。**

## 排查
- `pending` 不动 → worker 没跑（`DISABLE_WORKER`），或并发 2 已满。
- `failed`「SEPARATION_PROVIDER=x 尚未接入，请改用 mock」→ 环境变量设错了。
- `failed`「音视频地址无法读取」→ 创建之后文件被删，或外链失效。
- `failed` 且 `error` 含 ffmpeg 退出码 → 看 `error` 里的 stderr；源文件没有音轨时 `pan` 会报错。
- 分离出来的 BGM 在预览里没声音 → 检查产物是不是反相立体声（有人把 `BGM_AF` 改成了 `c1 = 0.5*c1 − 0.5*c0`）。
- 人声轨里全是音乐 / BGM 轨里全是人声 → 源文件不是「人声中置、音乐两侧」的构造，或是单声道源；mock 只对种子素材有效。
- 用户 B 提交了和 A 相同的请求后一直 404 → 见「多人命中同一个任务的现状」。
- 同一个文件每次都重新分离 → 地址字符串或起止时间有一点不同，`taskId` 就不同；确认前端传的是同一个字符串。
- 想强制重跑已完成的任务 → 没有接口。删 `SeparationTask` 行，或改一下 `endTime`。
