/**
 * 种子脚本共用的上下文类型。seed.ts 建好基础数据后构造 SeedContext，依次传给
 * seedMedia（prisma/seed-media.ts）→ seedLightedit（prisma/seed-lightedit.ts）→ seedAivideo（prisma/seed-aivideo.ts）。
 */
import type { SynthAudioOptions, SynthImageOptions, SynthVideoOptions, TranscriptLine } from '../server/utils/media-synth'

export interface SeedUser { id: number; role: string; nickname: string }

/** 一条已入库（MediaFile）的种子媒体 */
export interface SeededMedia {
  /** MediaFile.id；FFmpeg 不可用时为空串（url 是 SVG 占位图） */
  id: string
  /** /media/seed/<hash>.<ext> */
  url: string
  /** 视频封面（第 1 秒 jpg）；图片 = 自身；音频 = null */
  coverUrl: string | null
  durationMs: number | null
  width: number | null
  height: number | null
  sizeBytes: number
  md5: string
  /** 视频台词时间轴（= MediaFile.meta.transcript） */
  transcript?: TranscriptLine[]
}

export interface SeedMediaSaveOptions {
  ownerId?: number | null
  originalName?: string
  meta?: Record<string, unknown>
}

/**
 * 种子媒体合成（按「合成参数 + 版本号」哈希缓存在 MEDIA_SEED_CACHE_DIR，第二次 seed 直接复用文件，只写 MediaFile 行）。
 * 并发度由 SEED_MEDIA_CONCURRENCY 控制（默认 min(4, CPU 核数 / 2)）。
 */
export interface SeedMediaApi {
  /** FFmpeg 是否可用；不可用时 video/image 返回 SVG 占位地址，audio 抛错 */
  ready: boolean
  video(opts: SynthVideoOptions, save?: SeedMediaSaveOptions): Promise<SeededMedia>
  image(opts: SynthImageOptions, save?: SeedMediaSaveOptions): Promise<SeededMedia>
  audio(opts: SynthAudioOptions, save?: SeedMediaSaveOptions): Promise<SeededMedia>
  /** 本次 seed 新合成（未命中缓存）的文件数 */
  stats(): { synthesized: number; reused: number }
}

export interface SeedContext {
  users: Map<string, SeedUser>
  /** 剧目 code → Drama.id */
  dramaIds: Map<string, number>
  adminId: number
  designerId: number
  designer2Id: number
  /** designer 的示例项目「替身新娘-前贴二创」（关联 860282，画布里有 2 个已完成的视频结果） */
  projectId: number
  /** 固定随机种子的伪随机数（与 seed.ts 共用序列） */
  rnd: () => number
  /** UTC 0 点的 n 天前 */
  daysAgo: (n: number) => Date
  media: SeedMediaApi
}
