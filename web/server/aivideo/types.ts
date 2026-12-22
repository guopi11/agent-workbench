/**
 * S3 在自己目录里对共用契约（shared/aivideo.ts）的兼容扩展。
 * 需要并入契约的项登记在 docs/design/todo-s3.md。
 */
import type { CapabilityType, Shot, TaskStatus } from '#shared/aivideo'

/** 新能力：前贴库「前贴分析」（待办 T3，复用 AiVideoTask） */
export type ExtCapabilityType = CapabilityType | 'PREROLL_ANALYSIS'

/** 本地 Qwen 处理的能力（全局并发 1） */
export const TEXT_CAPABILITIES: readonly ExtCapabilityType[] = ['PRE_ROLL_TEXT', 'PREROLL_ANALYSIS']
export const MOCK_CAPABILITIES: readonly ExtCapabilityType[] = ['STORYBOARD_IMAGE', 'SEEDANCE_VIDEO', 'VOLCANO_NARRATION', 'TENCENT_NARRATION', 'VOLCANO_SUBTITLE_ERASE']
export const NON_TERMINAL: readonly TaskStatus[] = ['QUEUED', 'PREPARING', 'SUBMITTING', 'PROVIDER_PROCESSING', 'TRANSFERRING', 'ASSEMBLING']

/** PRE_ROLL_TEXT 每个候选的生成统计（写进 AiVideoTask.resultSummary.candidateStats，评测脚本读取） */
export interface CandidateStat {
  index: number
  angle: string
  /** 模型调用次数（1 + 修复重试次数） */
  calls: number
  repairs: number
  /** 自动修正：镜号重排、时长调整 */
  autoFixes: { renumbered: boolean; durationAdjusted: boolean }
  durationMs: number
  passed: boolean
  errors: string[]
  warnings: string[]
  wordCount?: number
}

/** 一个通过校验的文本候选（与原版 PreRollTextCandidate 一致） */
export interface GeneratedCandidate {
  contentText: string
  narrationText: string
  shots: Shot[]
  warnings: string[]
}

/** 前贴分析任务（原 creative-warehouse 返回结构 + 新增 analysis 字段） */
export type PrerollAnalysisStatus = 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED'
export type PrerollAnalysisOutputMode = 'segments' | 'merged'
export interface PrerollPromptSegment {
  segmentNo: number
  title: string | null
  sourceStartSec: number
  sourceEndSec: number
  durationSeconds: number
  narrationText: string | null
  promptText: string
  uses?: { characters?: string[]; creatures?: string[]; locations?: string[]; props?: string[] } | null
}
export interface PrerollAnalysisResult {
  aspectRatio: string | null
  analyzedEndMs: number
  endSnapped: boolean
  /** 新增：结构化分析（钩子、冲突、情绪等） */
  analysis: {
    hook: string
    conflict: string
    emotion: string
    emotionCurve: string
    audience: string
    sellingPoints: string[]
    risks: string[]
  }
  editingAnalysis: { pace: 'fast' | 'medium' | 'slow'; shotCount: number | null; summary: string }
  seedancePrompt: {
    segmentCount: number
    totalDurationSeconds: number
    promptText: string
    segments: PrerollPromptSegment[]
    shared: { characters: Array<{ id: string; role: string }>; creatures: Array<{ id: string; species: string }>; keyProps: Array<{ id: string; name: string }>; locations: Array<{ id: string; name: string }> }
  }
}
export interface PrerollAnalysisTask {
  taskId: string
  prerollId: number
  status: PrerollAnalysisStatus
  reused: boolean
  queuePosition: number | null
  outputMode: PrerollAnalysisOutputMode
  startMs: number
  effectiveEndMs: number
  truncated: boolean
  errorMessage: string | null
  createTime: string
  finishTime: string | null
  promptVersion: string | null
  actualModel: string | null
  result: PrerollAnalysisResult | null
}
export interface PrerollAnalysisLatest { analyzable: boolean; task: PrerollAnalysisTask | null }
