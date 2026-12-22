/**
 * 种子数据：轻加工（二期 S1 / S2 往这里加，如示例导出任务、已入库素材、字幕识别缓存等）。
 *
 * 一期已经准备好的数据（不要在这里重复建）：
 * - seed.ts：语言 Language、产品线 ProductLine、系统 / 个人字体模板 FontTemplate、示例画布里 2 个已完成的视频结果
 * - seed-media.ts：正片 DramaEpisode（860282、861010 各 6 集）、已投放素材视频 Material.videoUrl、BGM 库、前贴库示例
 * 需要媒体时用 ctx.media.video / image / audio（带缓存，第二次 seed 不重新合成）。
 */
import type { PrismaClient } from '../server/generated/prisma/client'
import type { SeedContext } from './seed-context'

export async function seedLightedit(prisma: PrismaClient, ctx: SeedContext): Promise<void> {
  void prisma
  void ctx
}
