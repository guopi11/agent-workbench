/**
 * 种子数据：AI 视频编排与前贴库（二期 S3 往这里加，如示例任务、虚拟人像、更多前贴与标签）。
 *
 * 一期已经准备好的数据（不要在这里重复建）：
 * - seed-media.ts：前贴库示例 3 条（MaterialPreroll，真实视频，带标签；第一条有一组 2 条 AI 视频）、正片 DramaEpisode
 * 需要媒体时用 ctx.media.video / image（带缓存，第二次 seed 不重新合成）。
 */
import type { PrismaClient } from '../server/generated/prisma/client'
import type { SeedContext } from './seed-context'

export async function seedAivideo(prisma: PrismaClient, ctx: SeedContext): Promise<void> {
  void prisma
  void ctx
}
