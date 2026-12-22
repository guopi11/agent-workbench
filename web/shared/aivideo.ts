/**
 * AI 视频编排（素材二创：前贴三级链路 / 短剧解说 / 字幕擦除 / 虚拟人像）与前贴库的前后端共用契约。
 *
 * 来源：docs/analysis/aivideo.md §2（六项能力）、§5（任务模型与状态机）、§6（接口与额度）、§7（前贴库）、§8.6（校验文案），
 * 以及原版前端类型 extracted/aivideo/frontend/service/api/content/deliver/ai-video/types.ts。
 * 二期 S3 按这里开发；要改字段先在 docs/design/lightedit-aivideo.md「待办」登记。
 *
 * 约定：
 * - 接口前缀 /api/ai-video/**，与原版 /campaign/ai-video/* 一一对应；响应里所有 ID（taskId、itemId、assetId、virtualPortraitId、nextCursor…）都是字符串。
 * - owner 维度 = 登录用户 userId（原 appId + externalUserId）；不存在与无权统一提示 AI_VIDEO_MESSAGES.notFound。
 * - 创建只返回 { taskId, status: 'QUEUED' }，HTTP 请求内不做生成；worker 推进。
 * - 时间：createTime / finishTime 为 ISO 字符串（虚拟人像沿用原版毫秒数）。
 */

// ============================================================ 能力与状态

export type CapabilityType =
  | 'PRE_ROLL_TEXT'
  | 'STORYBOARD_IMAGE'
  | 'SEEDANCE_VIDEO'
  | 'VOLCANO_NARRATION'
  | 'TENCENT_NARRATION'
  | 'VOLCANO_SUBTITLE_ERASE'

export const CAPABILITIES: ReadonlyArray<{ value: CapabilityType; label: string; quota: boolean; itemType: AiVideoItemType | null }> = [
  { value: 'PRE_ROLL_TEXT', label: '前贴文案', quota: false, itemType: 'TEXT_CANDIDATE' },
  { value: 'STORYBOARD_IMAGE', label: '分镜图片', quota: false, itemType: 'IMAGE_CANDIDATE' },
  { value: 'SEEDANCE_VIDEO', label: '前贴视频', quota: true, itemType: null },
  { value: 'VOLCANO_NARRATION', label: '火山解说', quota: true, itemType: 'VIDEO_SEGMENT' },
  { value: 'TENCENT_NARRATION', label: '腾讯解说', quota: true, itemType: null },
  { value: 'VOLCANO_SUBTITLE_ERASE', label: '火山擦字幕', quota: false, itemType: null }
]
export const CAPABILITY_TEXT = Object.fromEntries(CAPABILITIES.map(c => [c.value, c.label])) as Record<CapabilityType, string>

export type TaskStatus =
  | 'QUEUED' | 'PREPARING' | 'SUBMITTING' | 'PROVIDER_PROCESSING' | 'TRANSFERRING' | 'ASSEMBLING'
  | 'SUCCEEDED' | 'PARTIAL_FAILED' | 'FAILED' | 'TIMEOUT' | 'CANCELED' | 'SUBMIT_UNKNOWN'

export const TASK_STATUS_TEXT: Record<TaskStatus, string> = {
  QUEUED: '排队中', PREPARING: '准备中', SUBMITTING: '提交中', PROVIDER_PROCESSING: '生成中', TRANSFERRING: '结果转存中', ASSEMBLING: '视频组装中',
  SUCCEEDED: '已完成', PARTIAL_FAILED: '部分失败', FAILED: '失败', TIMEOUT: '处理超时', CANCELED: '已取消', SUBMIT_UNKNOWN: '提交结果待确认'
}
export const TERMINAL_STATUSES: readonly TaskStatus[] = ['SUCCEEDED', 'PARTIAL_FAILED', 'FAILED', 'TIMEOUT', 'CANCELED', 'SUBMIT_UNKNOWN']
export const isTerminalStatus = (s: TaskStatus) => TERMINAL_STATUSES.includes(s)

/**
 * 合法迁移（TaskStatePolicy）：QUEUED→PREPARING→SUBMITTING→{PROVIDER_PROCESSING, TRANSFERRING}；PROVIDER_PROCESSING→TRANSFERRING→ASSEMBLING；
 * 任意非终态可直接进任意终态；终态不可再迁移（例外：分镜候选重试重新聚合、火山分片重试重开，走专用逻辑）。
 * 更新一律「id + 期望状态」条件更新。
 */
export const TASK_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  QUEUED: ['PREPARING', ...TERMINAL_STATUSES],
  PREPARING: ['SUBMITTING', ...TERMINAL_STATUSES],
  SUBMITTING: ['PROVIDER_PROCESSING', 'TRANSFERRING', ...TERMINAL_STATUSES],
  PROVIDER_PROCESSING: ['TRANSFERRING', ...TERMINAL_STATUSES],
  TRANSFERRING: ['ASSEMBLING', ...TERMINAL_STATUSES],
  ASSEMBLING: [...TERMINAL_STATUSES],
  SUCCEEDED: [], PARTIAL_FAILED: [], FAILED: [], TIMEOUT: [], CANCELED: [], SUBMIT_UNKNOWN: []
}

export type AttemptStatus = 'CREATED' | 'SUBMITTING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'TIMEOUT' | 'CANCELED' | 'SUBMIT_UNKNOWN'
export type AiVideoItemType = 'TEXT_CANDIDATE' | 'IMAGE_CANDIDATE' | 'VIDEO_SEGMENT'
export type AssetRole = 'INPUT' | 'REFERENCE_IMAGE' | 'IMAGE_CANDIDATE' | 'VIDEO_RESULT' | 'SEGMENT_VIDEO' | 'FINAL_VIDEO' | 'NARRATION_SRT' | 'NARRATION_SCRIPT' | 'NARRATION_SCRIPT_INPUT'
export type ProviderCancelStatus = 'NOT_APPLICABLE' | 'NOT_SUPPORTED' | 'DEFERRED_UNTIL_SUBMIT_RETURNS' | 'SCHEDULED' | 'DISPATCHING' | 'SUCCEEDED' | 'FAILED' | 'TOO_LATE'
export type SubmissionState = 'NOT_SUBMITTED' | 'IN_FLIGHT' | 'SUBMITTED'
export type CancelScope = 'LOCAL_ONLY' | 'LOCAL_AND_REMOTE_BEST_EFFORT'
/** 本地实现的 provider 名（AiVideoProviderAttempt.provider） */
export type AiVideoProvider = 'QWEN_LOCAL' | 'MOCK_MEDIA'

/**
 * 阶段（stage）与进度节点（原版 handler 写死的值；mock 照此推进，前端合成进度逻辑可直接复用）
 */
export const STAGES = {
  PRE_ROLL_TEXT: [{ stage: 'GENERATING_TEXT', progress: 20 }],
  STORYBOARD_IMAGE: [{ stage: 'GENERATING_IMAGES', progress: 20 }],
  SEEDANCE_VIDEO: [{ stage: 'SUBMITTING_SEEDANCE', progress: 20 }, { stage: 'WAITING_SEEDANCE', progress: 40 }, { stage: 'TRANSFERRING_SEEDANCE_RESULT', progress: 75 }],
  VOLCANO_NARRATION: [{ stage: 'SUBMITTING_LAS_SEGMENTS', progress: 30 }, { stage: 'WAITING_LAS_SEGMENTS', progress: 40 }, { stage: 'TRANSFERRING_SEGMENT_ARTIFACTS', progress: 60 }, { stage: 'SEGMENTS_TRANSFERRED', progress: 85 }, { stage: 'ASSEMBLING_SEGMENTS', progress: 90 }],
  TENCENT_NARRATION: [{ stage: 'SUBMITTING_MPS_DIRECT', progress: 15 }, { stage: 'WAITING_MPS', progress: 35 }, { stage: 'VERIFYING_COS_OUTPUT', progress: 75 }],
  VOLCANO_SUBTITLE_ERASE: [{ stage: 'SUBMITTING_LAS_DIRECT', progress: 20 }, { stage: 'WAITING_LAS', progress: 40 }, { stage: 'TRANSFERRING_RESULT', progress: 75 }]
} as const satisfies Record<CapabilityType, ReadonlyArray<{ stage: string; progress: number }>>

export const STAGE_TEXT: Record<string, string> = {
  CREATED: '已创建', COMPLETED: '处理完成', QUEUED: '排队中', PREPARING: '准备素材', SUBMITTING: '提交任务', PROVIDER_PROCESSING: '生成内容', TRANSFERRING: '转存结果', ASSEMBLING: '合成成片',
  GENERATING_TEXT: '生成文案', GENERATING_IMAGES: '生成分镜图',
  SUBMITTING_SEEDANCE: '提交视频生成', WAITING_SEEDANCE: '等待 Seedance 生成', SEEDANCE_POLL_RETRY: '等待 Seedance 状态重试', TRANSFERRING_SEEDANCE_RESULT: '转存视频',
  SUBMITTING_LAS_SEGMENTS: '提交解说分片', WAITING_LAS_SEGMENTS: '等待分片解说', TRANSFERRING_SEGMENT_ARTIFACTS: '转存分片结果', SEGMENTS_TRANSFERRED: '分片已转存', ASSEMBLING_SEGMENTS: '拼接成片',
  SUBMITTING_MPS_DIRECT: '提交云端处理', WAITING_MPS: '等待云端处理', MPS_POLL_RETRY: '等待云端状态重试', VERIFYING_COS_OUTPUT: '校验结果',
  SUBMITTING_LAS_DIRECT: '提交擦字幕', WAITING_LAS: '等待擦字幕', TRANSFERRING_RESULT: '转存结果'
}

/** mock 耗时范围（毫秒），沿用 generate.ts 的 mockDuration 约定；提示词 / 要求含「失败测试」则失败 */
export const MOCK_DURATION_MS: Record<CapabilityType, readonly [number, number]> = {
  PRE_ROLL_TEXT: [0, 0], // 真实调用本地 Qwen
  STORYBOARD_IMAGE: [3000, 7000], // 每张
  SEEDANCE_VIDEO: [8000, 15000],
  VOLCANO_NARRATION: [8000, 15000], // 每分片
  TENCENT_NARRATION: [8000, 15000],
  VOLCANO_SUBTITLE_ERASE: [3000, 7000]
}
export const MOCK_FAIL_KEYWORD = '失败测试'
/** 约定：只让第 1 次尝试失败，用来测候选 / 分片重试 */
export const MOCK_FAIL_ONCE_KEYWORD = '失败一次'

// ============================================================ 公共结构

export type MediaType = 'IMAGE' | 'VIDEO'

export interface Asset {
  assetId: string
  /** /media/... 或外部 https 地址 */
  url: string
  mediaType: MediaType
  format: string
  sizeBytes: number
  /** 图片为 null */
  durationMs: number | null
  width: number
  height: number
}

/** assetId 与 url 必须且只能一个；url 必须 http/https，不得带 user-info、query、fragment（本站 /media/ 地址也接受） */
export type MediaInput = { assetId: string; url?: never } | { assetId?: never; url: string }

export interface Shot {
  /** 必须等于下标 + 1 */
  shotNo: number
  /** 景别，trim 非空 ≤ 32 */
  shotSize: string
  /** 运镜，非空 ≤ 64 */
  cameraMovement: string
  /** 1~30 */
  durationSeconds: number
  /** 画面内容，非空 ≤ 1200 */
  visualContent: string
  /** ≤ 500，空白视为 null；新增镜头默认「（无）」 */
  dialogueNarration?: string | null
  soundBgm?: string | null
  notes?: string | null
}

export const SHOT_LIMITS = {
  minShots: 1, maxShots: 15, minShotSeconds: 1, maxShotSeconds: 30, minTotalSeconds: 4, maxTotalSeconds: 30,
  shotSizeMax: 32, cameraMovementMax: 64, visualContentMax: 1200, optionalFieldMax: 500
} as const

/** 目标镜头数 = max(4, min(8, ceil(d/4))) */
export const targetShotCount = (durationSeconds: number) => Math.max(4, Math.min(8, Math.ceil(durationSeconds / 4)))
/** 旁白英文词数建议范围 [ceil(2.5d), 3d] */
export const narrationWordRange = (durationSeconds: number) => ({ min: Math.ceil(durationSeconds * 2.5), max: durationSeconds * 3 })
/** 英文词计数正则 */
export const ENGLISH_WORD_RE = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g

export interface CreateTaskResult { taskId: string; status: TaskStatus }

export interface TaskDetailBase {
  taskId: string
  capabilityType: CapabilityType
  status: TaskStatus
  stage: string | null
  progress: number
  requestId: string
  warnings: string[]
  errorCode: string | null
  errorMessage: string | null
  createTime: string
  finishTime: string | null
  /** 失败任务查询时自动退额度后的状态 */
  quotaRefundStatus?: 'REFUNDED' | 'REFUND_PENDING'
}

// ============================================================ 1. PRE_ROLL_TEXT

/** 原版模型白名单（进快照与 hash，实际都走本地 Qwen） */
export const PRE_ROLL_TEXT_MODELS = ['gpt-5.6-terra', 'gpt-5.6-sol', 'gpt-5.6-luna', 'claude-sonnet-5', 'claude-fable-5', 'claude-opus-5', 'gemini-3.5-flash', 'deepseek-v4-flash', 'deepseek-v4-pro', 'glm-5.2'] as const
export type PreRollTextModel = typeof PRE_ROLL_TEXT_MODELS[number]
export const DEFAULT_PRE_ROLL_TEXT_MODEL: PreRollTextModel = 'gpt-5.6-terra'

/** POST /api/ai-video/pre-roll/text-tasks */
export interface CreatePreRollTextTaskDto {
  requestId: string
  model?: PreRollTextModel
  /** trim 非空 ≤ 10000 */
  dramaInfo: string
  /** 非空数组，每项 trim 非空 */
  referencePreRolls: string[]
  /** 5~8，默认 5 */
  count?: number
  /** 4~30，默认 15 */
  durationSeconds?: number
}

export interface PreRollTextCandidate {
  itemId: string
  index: number
  status: TaskStatus
  /** 创意摘要（中文） */
  contentText?: string
  shots?: Shot[]
  /** 英文旁白 */
  narrationText?: string
  warnings?: string[]
  errorCode?: string | null
  errorMessage?: string | null
}
export interface PreRollTextTaskDetail extends TaskDetailBase { capabilityType: 'PRE_ROLL_TEXT'; candidates: PreRollTextCandidate[] }

// ============================================================ 2. STORYBOARD_IMAGE

/** POST /api/ai-video/pre-roll/image-tasks */
export interface CreateStoryboardImageTaskDto {
  requestId: string
  /** 1~15 镜，连续，单镜 1~30，总 4~30（不要求等于目标值） */
  shots: Shot[]
  /** ≤ 5000；等于默认模板时前端不传 */
  requirements?: string
  /** 1~8，默认 3 */
  count?: number
}
export interface StoryboardImageCandidate { itemId: string; index: number; status: TaskStatus; asset?: Asset; errorCode?: string | null; errorMessage?: string | null }
export interface StoryboardImageTaskDetail extends TaskDetailBase { capabilityType: 'STORYBOARD_IMAGE'; candidates: StoryboardImageCandidate[] }

/** 分镜布局：1 镜单行；≥2 镜两行，第一行 ceil(n/2)、第二行 floor(n/2)；格子 ≤4 镜 576×1024、5~6 镜 540×960、≥7 镜 468×832 */
export function storyboardLayout(shotCount: number) {
  const rows = shotCount <= 1 ? 1 : 2
  const firstRowCount = rows === 1 ? 1 : Math.ceil(shotCount / 2)
  const secondRowCount = rows === 1 ? 0 : Math.floor(shotCount / 2)
  const [panelWidth, panelHeight] = shotCount <= 4 ? [576, 1024] : shotCount <= 6 ? [540, 960] : [468, 832]
  return { rows, firstRowCount, secondRowCount, panelWidth, panelHeight, imageSize: `${firstRowCount * panelWidth}x${rows * panelHeight}`, panelAspectRatio: '9:16' as const }
}

// ============================================================ 3. SEEDANCE_VIDEO

export const SEEDANCE_MODELS = ['doubao-seedance-2.0', 'doubao-seedance-2.0-fast', 'doubao-seedance-2.0-mini', 'doubao-seedance-2.5'] as const
export type SeedanceModel = typeof SEEDANCE_MODELS[number]
/** 旧名自动映射 */
export const SEEDANCE_MODEL_ALIAS: Record<string, SeedanceModel> = {
  'dreamina-seedance-2.0': 'doubao-seedance-2.0', 'dreamina-seedance-2.0-fast': 'doubao-seedance-2.0-fast',
  'dreamina-seedance-2.0-mini': 'doubao-seedance-2.0-mini', 'dreamina-seedance-2.5': 'doubao-seedance-2.5'
}
export const DEFAULT_SEEDANCE_MODEL: SeedanceModel = 'doubao-seedance-2.5'
/** 时长上限：2.5 为 30 秒，其余 15 秒；下限 4 */
export const seedanceMaxDuration = (model?: string) => ((SEEDANCE_MODEL_ALIAS[model ?? ''] ?? model ?? DEFAULT_SEEDANCE_MODEL) === 'doubao-seedance-2.5' ? 30 : 15)

export const SEEDANCE_VOICES = [
  { voiceId: 'john_van_stan', displayName: '标准青年男声' }, { voiceId: 'phil_benson', displayName: '慢速年长男声' },
  { voiceId: 'cori_samuel', displayName: '年轻女声' }, { voiceId: 'celine_major', displayName: '沉稳女声' },
  { voiceId: 'maria_kasper', displayName: '舒缓女声' }, { voiceId: 'helen_taylor', displayName: '惊讶女声' }
] as const
export type SeedanceVoiceId = typeof SEEDANCE_VOICES[number]['voiceId']
/** GET /api/ai-video/pre-roll/seedance/voice-options 响应项；previewUrl 指向 /api/ai-video/pre-roll/seedance/voice-options/{voiceId}/preview（audio/wav） */
export interface SeedanceVoiceOption { voiceId: SeedanceVoiceId; displayName: string; previewUrl: string }

/** 参考图四选一：assetId / https url / 成对上游分镜候选 / virtualPortraitId；客户端禁止传 providerAssetId */
export type SeedanceReferenceImage =
  | { assetId: string; description?: string }
  | { url: string; description?: string }
  | { sourceImageTaskId: string; sourceImageItemId: string; description?: string }
  | { virtualPortraitId: string; description?: string }
/** 参考视频三选一；必须 mp4/mov 且时长已知 */
export type SeedanceReferenceVideo =
  | { assetId: string; description?: string }
  | { url: string; description?: string }
  | { virtualPortraitId: string; description?: string }

/** POST /api/ai-video/pre-roll/seedance-tasks */
export interface CreateSeedanceVideoTaskDto {
  requestId: string
  model?: SeedanceModel
  /** 1~15，总和必须等于 durationSeconds */
  shots: Shot[]
  /** ≤ 1000，空 = 无旁白 */
  narrationText?: string
  /** ≤ 500，原文直传 */
  voiceStyle?: string
  /** 有 voiceId 时必须至少 1 个视觉参考 */
  voiceId?: SeedanceVoiceId
  requirements?: string
  /** 4~模型上限，默认 15 */
  durationSeconds?: number
  referenceImages?: SeedanceReferenceImage[]
  referenceVideos?: SeedanceReferenceVideo[]
}
export interface SeedanceVideoTaskDetail extends TaskDetailBase { capabilityType: 'SEEDANCE_VIDEO'; video?: Asset }

export const SEEDANCE_LIMITS = {
  maxReferenceImages: 9,
  maxReferenceVideos: 3,
  /** 图片 + 视频 + 音色 */
  maxReferenceFiles: 12,
  /** 直传图 + 人像图共用名额（前端） */
  maxUploadedPlusPortraitImages: 8,
  maxReferenceVideoTotalMs: 15_000,
  narrationMax: 1000,
  voiceStyleMax: 500,
  descriptionMax: 1000,
  requirementsMax: 5000,
  urlMax: 2048,
  /** 上传：图片 ≤ 15MiB、视频 ≤ 100MiB（前端） */
  uploadImageMaxBytes: 15 * 1024 * 1024,
  uploadVideoMaxBytes: 100 * 1024 * 1024,
  /** 结果下载上限 500MiB、时长 0~60 秒 */
  resultMaxSeconds: 60,
  /** 总超时 */
  taskTimeoutSeconds: 3600
} as const

// ============================================================ 4. VOLCANO_NARRATION

export type BlankDensity = 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH'
/** POST /api/ai-video/drama-recap/volcano-narration-tasks */
export interface CreateVolcanoNarrationTaskDto {
  requestId: string
  mediaInput: MediaInput
  /** ≤ 5000 */
  requirements?: string
  /** 大小写不敏感，服务端默认 LOW（前端默认 NONE） */
  blankDensity?: BlankDensity
  /** 新增旁路字段（不进 hash）：浏览器读到的时长，URL 输入没有探测能力时用；缺失按 ffprobe，再缺失按 120 秒 */
  probedDurationMs?: number
}
export interface VolcanoNarrationSegment { itemId: string; index: number; startMs: number; endMs: number; status: TaskStatus; video?: Asset; errorCode?: string | null; errorMessage?: string | null }
export interface VolcanoNarrationTaskDetail extends TaskDetailBase { capabilityType: 'VOLCANO_NARRATION'; segments: VolcanoNarrationSegment[]; finalVideo?: Asset }
export const VOLCANO_NARRATION_LIMITS = { minInputSeconds: 20, maxInputSeconds: 1800, segmentMaxSeconds: 285, segmentMinSeconds: 20, maxSegments: 7 } as const

// ============================================================ 5. TENCENT_NARRATION

export type TencentOutputLanguage = 'zh' | 'en'
interface TencentNarrationFields {
  requestId: string
  /** 第 1 集 */
  mediaInput: MediaInput
  /** 合计 ≤ 150 集，全体不能重复 */
  additionalMediaInputs?: MediaInput[]
  /** 默认 true */
  eraseOriginalSubtitle?: boolean
  /** 自动模式默认 en；脚本模式含中文判 zh */
  outputLanguage?: TencentOutputLanguage
  /** ≤ 512；音色列表见原版 material-recreation/config.ts tencentNarrationVoiceOptions（S3 搬进自己的配置） */
  voiceId?: string
  /** 0~10，默认 1.0（前端默认 1.5） */
  speed?: number
  /** 1 纯解说（默认）/ 0 拼高光集锦 */
  onlyNarration?: 0 | 1
}
/** 自动模式 */
export interface CreateTencentAutoNarrationTaskDto extends TencentNarrationFields { scriptInput?: never; requirements?: string; narrationTimeLimit?: number; unordered?: 0 | 1 }
/** 脚本模式（不能传 requirements / narrationTimeLimit / unordered） */
export interface CreateTencentScriptNarrationTaskDto extends TencentNarrationFields { scriptInput: { text: string }; requirements?: never; narrationTimeLimit?: never; unordered?: never }
/** POST /api/ai-video/drama-recap/tencent-narration-tasks */
export type CreateTencentNarrationTaskDto = CreateTencentAutoNarrationTaskDto | CreateTencentScriptNarrationTaskDto
export interface TencentNarrationTaskDetail extends TaskDetailBase { capabilityType: 'TENCENT_NARRATION'; video?: Asset }
export const TENCENT_NARRATION_LIMITS = {
  maxInputs: 150, scriptMaxChars: 200_000, scriptMaxBytes: 1024 * 1024, requirementsMax: 5000, voiceIdMax: 512, speedMin: 0, speedMax: 10,
  /** 前端：≤ 10 个视频、已知总时长 ≤ 10 分钟、≤ 10GiB */
  frontendMaxVideos: 10, frontendMaxTotalSeconds: 600, taskTimeoutSeconds: 4 * 3600, slowWarningSeconds: 3600
} as const

// ============================================================ 6. VOLCANO_SUBTITLE_ERASE

/** POST /api/ai-video/drama-recap/volcano-subtitle-erase-tasks */
export interface CreateVolcanoSubtitleEraseTaskDto { requestId: string; mediaInput: MediaInput }
export interface VolcanoSubtitleEraseTaskDetail extends TaskDetailBase { capabilityType: 'VOLCANO_SUBTITLE_ERASE'; video?: Asset }

export type TaskDetail = PreRollTextTaskDetail | StoryboardImageTaskDetail | SeedanceVideoTaskDetail | VolcanoNarrationTaskDetail | TencentNarrationTaskDetail | VolcanoSubtitleEraseTaskDetail

// ============================================================ 重试 / 取消 / 历史

/** POST /api/ai-video/tasks/items/retry：只允许 IMAGE_CANDIDATE（任务 FAILED/PARTIAL_FAILED，item FAILED）和 VIDEO_SEGMENT（item FAILED/TIMEOUT） */
export interface RetryTaskItemDto { taskId: string; itemId: string; requestId: string }
export interface RetryTaskItemResult { taskId: string; itemId: string; itemStatus: TaskStatus }

/** POST /api/ai-video/tasks/cancel */
export interface CancelTaskDto { taskId: string }
export interface CancelTaskResult {
  taskId: string
  canceled: boolean
  alreadyCanceled: boolean
  status: 'CANCELED'
  statusBeforeCancel: TaskStatus
  stageAtCancel: string | null
  progressAtCancel: number
  providerSubmitted: boolean
  /** QUEUED/PREPARING 取消 = false（退额度）；之后 = true */
  quotaConsumed: boolean
  submissionState: SubmissionState
  providerCancelStatus: ProviderCancelStatus
  cancelScope: CancelScope
  /** 毫秒时间戳 */
  cancelTime: number
  quotaRefundStatus?: 'REFUNDED' | 'REFUND_PENDING'
}

/** GET /api/ai-video/tasks：id 倒序游标分页，默认最近 3 个月，pageSize 1~100 默认 20，不返回 total */
export interface TaskHistoryParams { capabilityType?: CapabilityType; status?: TaskStatus; /** 本地 ISO yyyy-MM-ddTHH:mm:ss */ startTime?: string; endTime?: string; cursor?: string; pageSize?: number }
export interface TaskHistoryItem { taskId: string; capabilityType: CapabilityType; status: TaskStatus; stage: string | null; progress: number; requestId: string; errorCode: string | null; errorMessage: string | null; createTime: string; finishTime: string | null }
export interface TaskHistoryResult { items: TaskHistoryItem[]; nextCursor: string | null; hasMore: boolean }
export const HISTORY_LIMITS = { defaultPageSize: 20, maxPageSize: 100, defaultMonths: 3 } as const

// ============================================================ 额度

export interface QuotaItem { limit: number; used: number; /** unlimited 时 null */ remaining: number | null; unlimited: boolean }
/** GET /api/ai-video/quota */
export interface QuotaResp { /** yyyyMMdd（UTC+8） */ quotaDate: string; enabled: boolean; whitelisted: boolean; seedance: QuotaItem; volcanoNarration: QuotaItem; tencentNarration: QuotaItem }
/** 计额度的路由（各自独立计数，共用一个每日上限） */
export type QuotaRoute = 'SEEDANCE' | 'VOLCANO_NARRATION' | 'TENCENT_NARRATION'
export const QUOTA_ROUTE_OF: Partial<Record<CapabilityType, QuotaRoute>> = { SEEDANCE_VIDEO: 'SEEDANCE', VOLCANO_NARRATION: 'VOLCANO_NARRATION', TENCENT_NARRATION: 'TENCENT_NARRATION' }
/**
 * 额度配置（环境变量，S3 实现）：AIVIDEO_QUOTA_ENABLED（默认 true）、AIVIDEO_QUOTA_DAILY（默认 20）、AIVIDEO_QUOTA_WHITELIST（逗号分隔 userId）。
 * Redis key：agent:aivideo:quota:{userId}:{yyyyMMdd}:{route}；请求索引 agent:aivideo:quota-req:{userId}:{route}:{requestId}
 */
export const QUOTA_DEFAULTS = { enabled: true, daily: 20, reservedStaleMinutes: 10 } as const

// ============================================================ 虚拟人像

export type VirtualPortraitAssetType = 'Image' | 'Video'
export type VirtualPortraitStatus = 'CREATING' | 'CREATE_UNKNOWN' | 'PROCESSING' | 'ACTIVE' | 'FAILED' | 'DELETING' | 'DELETE_UNKNOWN' | 'DELETE_FAILED'
export const VIRTUAL_PORTRAIT_STATUS_TEXT: Record<VirtualPortraitStatus, string> = {
  CREATING: '正在登记', CREATE_UNKNOWN: '登记结果待确认', PROCESSING: '处理中', ACTIVE: '素材可用', FAILED: '处理失败', DELETING: '删除中', DELETE_UNKNOWN: '删除结果待确认', DELETE_FAILED: '删除失败'
}
/** 可删除的状态 */
export const VIRTUAL_PORTRAIT_DELETABLE: readonly VirtualPortraitStatus[] = ['ACTIVE', 'FAILED', 'DELETE_FAILED']
export interface VirtualPortrait {
  id: string
  name: string | null
  sourceAssetId: string
  assetType: VirtualPortraitAssetType
  durationMs: number | null
  previewUrl: string
  coverUrl?: string | null
  status: VirtualPortraitStatus
  errorCode: string | null
  errorMessage: string | null
  /** 毫秒时间戳（沿用原版） */
  createTime: number
  updateTime: number
}
/** GET /api/ai-video/virtual-portraits?pageNo=&pageSize=&status=&assetType= */
export interface VirtualPortraitListResult { items: VirtualPortrait[]; total: number }
/** POST /api/ai-video/virtual-portraits/upload：multipart file 或 JSON { sourceUrl } 二选一，name ≤ 128（前端 ≤ 30） */
export const VIRTUAL_PORTRAIT_LIMITS = {
  nameMax: 128, frontendNameMax: 30, maxBytes: 100 * 1024 * 1024, videoMaxSeconds: 15, sourceUrlMax: 4096,
  imageExts: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'], videoExts: ['mp4', 'mov'], aspectRatioMin: 0.4, aspectRatioMax: 2.5,
  pageSizeDefault: 10, pageSizeMax: 200, refreshIntervalMs: 15_000
} as const

// ============================================================ 剧目 / 正片 / 资产

/** GET /api/ai-video/dramas/search?q=&quick= */
export interface DramaSearchCandidate { dramaId: string; title?: string | null }
export interface DramaSearchItem extends DramaSearchCandidate {
  /** 内容理解（新项目由 Drama.synopsis + Material.aiAnalysis 拼出） */
  understanding?: { drama_features?: Record<string, unknown> | null; overall_summary?: unknown } | null
  cmsLabels: string[]
  cmsCategories: { level1?: string | null; level2: string[]; level3: string[] }
  synopsis?: string | null
}
export interface DramaSearchData { dramas: Array<DramaSearchCandidate | DramaSearchItem> }

/** POST /api/ai-video/dramas/episode-sources?includeAllSources=true，body: string[] 剧目 Code ≤ 5；数据来自 DramaEpisode */
export interface DramaEpisodeSource { episodeNum?: number | null; url: string; hls: boolean; xingyaMp4Url?: string | null; cdnMp4Url?: string | null; akamaiM3u8Url?: string | null; durationMs?: number | null }
export interface DramaEpisodeSourceResult { shortPlayCode: string; shortPlayId?: string | null; languageCode?: string | null; totalEpisodes?: number | null; episodes: DramaEpisodeSource[]; error?: string | null }

/** POST /api/ai-video/assets/upload（multipart file：图片 ≤ 50MiB，其他 ≤ 2GiB，实际受 MEDIA_UPLOAD_MAX_MB 限制）→ Asset */
export const ASSET_UPLOAD_LIMITS = { imageMaxBytes: 50 * 1024 * 1024 } as const

// ============================================================ 保存到前贴库

/** POST /api/ai-video/pre-roll/save-to-library：任务必须是 SUCCEEDED 的 SEEDANCE_VIDEO */
export interface SavePreRollToLibraryDto { taskId: string; /** ≤ 200，默认「AI 前贴-{taskId}」 */ prerollName: string; /** ≤ 20，默认 en */ languageCode: string; /** 空 = 全部通用 */ productLine?: 'shortmax' | 'dramarush' | 'vibeshort' | 'storyreel' | null; /** 新增：关联剧目 code */ dramaCode?: string }
export interface SavePreRollToLibraryResult { prerollId: string; taskId: string; assetId: string }

// ============================================================ 错误码与文案

/** 后端稳定错误码（errorCode 字段）→ 用户文案 */
export const AI_VIDEO_ERROR_TEXT: Record<string, string> = {
  SUBMIT_UNKNOWN: '提交结果暂时无法确认，请勿重复创建，并联系开发人员核对。',
  LLM_RESPONSE_INVALID: '文本生成结果校验失败，请重试。',
  LLM_UNAVAILABLE: '本地模型服务暂不可用，请检查 Ollama 后重试',
  TEXT_COMPLETE_FAILED: '文本生成失败，请重试。',
  IMAGE_CANDIDATE_FAILED: '部分分镜图生成失败，可重试失败的候选。',
  IMAGE_COMPLETE_FAILED: '图片校验或保存失败，可重试该候选。',
  MOCK_IMAGE_FAILED: '图片生成失败，可重试该候选。',
  SEEDANCE_TASK_FAILED: '视频生成失败，请调整内容后重新创建。',
  SEEDANCE_TIMEOUT: '视频生成超时，请重新创建。',
  SEEDANCE_REAL_PERSON_CONTENT_REJECTED: '输入素材疑似包含真人，Seedance 暂不支持处理，请更换不含真人的素材后重试。',
  SEGMENT_FAILED: '火山解说存在失败分片，可指定失败 Segment 重试',
  LAS_TASK_FAILED: '解说分片处理失败，可重试此分片。',
  LAS_TIMEOUT: '处理超时，请重新创建。',
  ASSEMBLY_INVALID: '分片视频参数不一致，无法拼接。',
  ASSEMBLY_FAILED: '成片拼接失败，请重试。',
  MPS_TIMEOUT: '腾讯解说处理超时，请重新创建。',
  ReelRejected: '视频或解说内容未通过审核，请调整素材后重试。',
  INPUT_DURATION_INVALID: '视频时长不符合要求。',
  SEEDANCE_ASSET_CREATE_FAILED: '虚拟人像登记失败，请更换素材后重试。'
}

/** 按能力兜底的失败文案（未知错误码时用） */
export const CAPABILITY_FALLBACK_ERROR: Record<CapabilityType, string> = {
  PRE_ROLL_TEXT: '文本生成失败，请重试。',
  STORYBOARD_IMAGE: '图片生成失败，可重试该候选。',
  SEEDANCE_VIDEO: '视频生成失败，请重新创建。',
  VOLCANO_NARRATION: '解说分片处理失败，可重试此分片。',
  TENCENT_NARRATION: '腾讯解说处理失败，请重新创建。',
  VOLCANO_SUBTITLE_ERASE: '字幕擦除失败，请重新创建。'
}

/** 原版后端数字错误码（空消息时兜底） */
export const AI_VIDEO_NUMERIC_CODES: Record<number, string> = {
  1010020001: '任务不存在或无权访问', 1010020002: '提交内容已变化', 1010020003: '服务配置不可用', 1010020004: '资产不存在',
  1010020005: '当前候选或分片不可重试', 1010020006: '请求参数无效', 1010020007: '供应商处理失败', 1010020008: '资产上传繁忙', 1010020009: '任务不可取消'
}

/** 服务端校验文案（与原版同文案，前端错误映射可复用） */
export const AI_VIDEO_MESSAGES = {
  notFound: 'AI 视频任务不存在或无权访问',
  requestConflict: '同一 requestId 的请求内容不一致',
  creating: '同一请求正在创建中，请稍后重试',
  notRetryable: '当前候选或分片不可重试',
  alreadyFinished: (status: TaskStatus) => `任务已结束，status=${status}`,
  countText: 'count 必须为 5～8',
  countImage: 'count 必须为 1～8',
  duration: 'durationSeconds 必须为 4～30',
  dramaInfo: 'dramaInfo 不能为空',
  referencePreRolls: 'referencePreRolls 必须是非空字符串数组',
  shotCount: 'shots 必须包含 1～15 个镜头',
  shotNo: 'shotNo 必须从 1 开始连续递增',
  shotDuration: '单镜 durationSeconds 必须为 1～30',
  shotsTotal: 'shots 总时长必须为 4～30 秒',
  shotsSum: 'shots 时长之和必须等于 durationSeconds',
  fieldLength: (field: string, n: number) => `${field} 必须为长度不超过 ${n} 的非空字符串`,
  seedanceDuration: (model: string, max: number) => `Seedance model=${model} 的 durationSeconds 必须为 4～${max}`,
  refImageSource: (i: number) => `referenceImages[${i}] 必须且只能提供 assetId、url、成对上游图片 ID 或 virtualPortraitId 之一`,
  refHttps: (field: string) => `${field}.url 必须为 HTTPS URL`,
  refDescription: (field: string) => `${field}.description 长度不能超过 1000`,
  refCount: 'Seedance 参考图片最多 9 个，参考视频最多 3 个',
  refTotal: 'Seedance 参考媒体文件总数不能超过 12',
  voiceOnly: '参考音频不能作为唯一参考输入',
  refVideoDuration: 'Seedance 参考视频总时长不能超过 15000ms',
  upstreamImage: '上游分镜图候选不存在或未成功',
  mediaInput: 'mediaInput 必须且只能提供 assetId/url 之一',
  mediaInputUrl: 'mediaInput.url 必须为不含 query/fragment 的稳定 HTTP(S) URL',
  blankDensity: 'blankDensity 仅支持 NONE/LOW/MEDIUM/HIGH',
  scriptNoRequirements: '脚本模式不能同时传 requirements / narrationTimeLimit',
  scriptNoUnordered: '脚本模式不能传 unordered，由服务端固定为 1',
  speed: 'speed 取值范围为 0-10',
  outputLanguage: 'outputLanguage 仅支持 en/zh',
  tencentDuplicate: '腾讯解说输入不能重复',
  tencentTooMany: '腾讯解说输入总数不能超过 150 集',
  timeRange: 'startTime 不能晚于 endTime',
  cursor: 'cursor/pageSize 不合法',
  volcanoDuration: '视频时长必须在 20～1800 秒之间',
  portraitInUse: '虚拟人像正在被任务使用，任务结束后才能删除',
  quotaExceeded: (used: number, limit: number) => `今日视频生成额度已用完（${used}/${limit}），请明日再试`,
  quotaInFlight: '相同视频生成请求正在处理中，请稍后重试',
  quotaRequestConflict: 'requestId已被用于不同的视频生成参数',
  quotaRequestRefunded: '该requestId对应的请求已取消计费，请使用新的requestId重新生成',
  saveNotSeedance: '该任务不是前贴视频任务',
  saveNotSucceeded: '任务尚未生成成功，不能保存到贴片库'
} as const

/** 前端轮询间隔（毫秒）：文本 / 图片 10 秒，视频 20 秒，解说 30 秒；失败退避 interval × 2^min(n,2)，上限 120 秒 */
export const POLL_INTERVAL_MS: Record<CapabilityType, number> = {
  PRE_ROLL_TEXT: 10_000, STORYBOARD_IMAGE: 10_000, SEEDANCE_VIDEO: 20_000, VOLCANO_NARRATION: 30_000, TENCENT_NARRATION: 30_000, VOLCANO_SUBTITLE_ERASE: 30_000
}
export const POLL_MAX_BACKOFF_MS = 120_000
/** requestId：前缀-uuid，≤ 64 */
export const REQUEST_ID_MAX = 64

// ============================================================ 前贴库（/api/patch-library/**，对应原 /campaign/material/preroll/*）

export const PATCH_CONTENT_TYPES = [{ value: 1, label: 'AI前贴' }, { value: 2, label: 'AI原片' }, { value: 3, label: '普通原片' }] as const
export const USAGE_LEVELS = [{ value: 'ok', label: '无需修改', noticeRequired: false }, { value: 'suggest', label: '建议修改', noticeRequired: true }, { value: 'must', label: '必须修改', noticeRequired: true }] as const
export type UsageLevel = typeof USAGE_LEVELS[number]['value']
export type DurationLevel = 'ALL' | 'LE_5' | 'GT_5_LE_15' | 'GT_15_LE_30' | 'GT_30_LE_45' | 'GT_45'
/** 筛选「无」= 0（patchContentType IS NULL） */
export type PatchContentTypeFilter = 'ALL' | 0 | 1 | 2 | 3
export const PATCH_LIBRARY_PRODUCT_LINES = ['shortmax', 'dramarush', 'vibeshort', 'storyreel', 'blinkdrama', 'dramaticreel'] as const
export const PATCH_LIBRARY_LIMITS = {
  nameMax: 100, copyMax: 1000, usageNoticeMax: 500, tagMaxCount: 6, tagNameMax: 7, groupNameMax: 200,
  aiVideosPerUpload: 50, groupsPerPreroll: 5, videoSuggestMaxBytes: 200 * 1024 * 1024
} as const

/** GET /api/patch-library/list */
export interface PrerollListParams {
  pageNum: number
  pageSize: number
  prerollName?: string
  patchCode?: string
  /** 命中任一 */
  tagIds?: number[]
  durationLevel?: DurationLevel
  patchContentType?: PatchContentTypeFilter
  uploadById?: number
  productLine?: string
  dramaId?: number
}
export interface PatchTagItem { id: number; tagName: string }
export interface PrerollAiVideoItem { id: number; groupId: number; videoUrl: string; firstFrameUrl: string | null; videoDuration: number | null; videoSize: number | null; sort: number }
export interface PrerollAiVideoGroupItem { id: number; prerollId: number; groupName: string; aiPrompt: string | null; uploadBy: string | null; uploadById: number; createTime: string; videos: PrerollAiVideoItem[] }
export interface PrerollListItem {
  id: number
  patchCode: string | null
  prerollName: string
  patchCopy: string | null
  patchContentType: number | null
  usageLevel: UsageLevel | null
  usageNotice: string | null
  productLine: string | null
  languageCode: string | null
  dramaId: number | null
  dramaName: string | null
  videoUrl: string
  coverUrl: string | null
  /** 秒 */
  videoDuration: number | null
  videoSize: number | null
  tags: PatchTagItem[]
  /** 各组 AI 提示词 */
  aiPrompts: Array<{ groupId: number; groupName: string; aiPrompt: string | null }>
  aiVideoCount: number
  aiVideoGroupCount: number
  uploadBy: string | null
  uploadById: number
  updateTime: string
}
/** GET /api/patch-library/[id]/detail */
export interface PrerollDetail extends PrerollListItem {
  patchStartMs: number | null
  patchEndMs: number | null
  sourceTaskId: string | null
  groups: PrerollAiVideoGroupItem[]
  /** 本人上传或贴片库管理员（content:patchLibrary:edit 且 admin） */
  canEditPreroll: boolean
  /** 在该贴片下上传过 AI 视频的人 */
  canEditAiVideo: boolean
}
/** POST /api/patch-library/create（先用 /api/media/upload 传视频拿 url） */
export interface PrerollCreateReq {
  prerollName: string
  patchContentType?: number | null
  patchStartMs?: number | null
  patchEndMs?: number | null
  videoUrl: string
  /** 1~6 个，可传新名称（自动建标签） */
  tags: Array<number | string>
  patchCopy: string
  usageLevel?: UsageLevel | null
  usageNotice?: string | null
  productLine?: string | null
  languageCode?: string | null
  dramaId?: number | null
}
/** PUT /api/patch-library/edit */
export interface PrerollEditReq extends Partial<PrerollCreateReq> { id: number }
/** POST /api/patch-library/ai-video/group */
export interface PrerollAiVideoGroupCreateReq { prerollId: number; groupName?: string; aiPrompt?: string; videos: Array<{ videoUrl: string; firstFrameUrl?: string }> }
export const PATCH_LIBRARY_MESSAGES = {
  notOwner: '只能编辑或删除本人上传的贴片',
  tooManyTags: '每个贴片最多 6 个标签',
  tooManyGroups: '每个贴片最多 5 组 AI 视频',
  tooManyVideos: '每次最多上传 50 条 AI 视频',
  timeRange: '结束时间必须大于开始时间'
} as const
