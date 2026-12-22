/**
 * 剧目搜索与正片来源（原版查本地 CMS 库 + media-workflow 内容理解；新项目来自 Drama / Material.aiAnalysis / DramaEpisode）。
 * dramaId 一律用剧编码（Drama.code）：前端把它填进前贴文案的剧目信息，也是 episode-sources 的入参。
 */
import { z } from 'zod'
import type { DramaEpisodeSourceResult, DramaSearchData, DramaSearchItem } from '#shared/aivideo'
import { Prisma } from '../generated/prisma/client'
import { bad } from './common'

export const dramaSearchSchema = z.object({
  q: z.string().trim().max(100, '搜索关键词不能超过 100 个字').optional().default(''),
  quick: z.enum(['true', 'false']).optional().default('false')
})

const MAX_RESULTS = 20
const MAX_SOURCES = 5

export async function searchDramas(q: string, quick: boolean): Promise<DramaSearchData> {
  const where = q
    ? { OR: [{ code: { contains: q, mode: 'insensitive' as const } }, { name: { contains: q, mode: 'insensitive' as const } }, { nameEn: { contains: q, mode: 'insensitive' as const } }, { ipName: { contains: q, mode: 'insensitive' as const } }, { genre: { contains: q, mode: 'insensitive' as const } }] }
    : {}
  const dramas = await prisma.drama.findMany({ where, orderBy: [{ releaseDate: 'desc' }, { id: 'desc' }], take: MAX_RESULTS })
  if (quick) return { dramas: dramas.map(d => ({ dramaId: d.code, title: d.name })) }

  // 内容理解：取每部剧第一条有 AI 分析的素材
  const analyses = await prisma.material.findMany({
    where: { dramaId: { in: dramas.map(d => d.id) }, aiAnalysis: { not: Prisma.DbNull }, deletedAt: null },
    select: { dramaId: true, aiAnalysis: true }, orderBy: { id: 'asc' }
  })
  const analysisOf = new Map<number, Record<string, unknown>>()
  for (const a of analyses) {
    if (a.aiAnalysis && typeof a.aiAnalysis === 'object' && !analysisOf.has(a.dramaId)) analysisOf.set(a.dramaId, a.aiAnalysis as Record<string, unknown>)
  }
  const items: DramaSearchItem[] = dramas.map(d => ({
    dramaId: d.code,
    title: d.name,
    understanding: { drama_features: analysisOf.get(d.id) ?? null, overall_summary: d.synopsis },
    cmsLabels: [d.genre, ...(d.ipName ? [d.ipName] : [])],
    cmsCategories: { level1: d.genre, level2: [], level3: [] },
    synopsis: d.synopsis
  }))
  return { dramas: items }
}

/** 正片来源：每部剧的各集地址（本站没有 HLS，hls 恒为 false） */
export async function episodeSources(codes: unknown, includeAll: boolean): Promise<DramaEpisodeSourceResult[]> {
  if (!Array.isArray(codes) || !codes.length) bad('请提供剧目 Code 数组')
  if (codes.length > MAX_SOURCES) bad(`一次最多查询 ${MAX_SOURCES} 部剧`)
  const list = codes.map(c => (typeof c === 'string' ? c.trim() : '')).filter(Boolean)
  if (list.length !== codes.length || list.some(c => c.length > 40)) bad('剧目 Code 不合法')
  const dramas = await prisma.drama.findMany({ where: { code: { in: list } }, include: { sourceEpisodes: { orderBy: { episodeNum: 'asc' } } } })
  const byCode = new Map(dramas.map(d => [d.code, d]))
  return list.map((code): DramaEpisodeSourceResult => {
    const d = byCode.get(code)
    if (!d) return { shortPlayCode: code, episodes: [], error: '短剧不存在' }
    return {
      shortPlayCode: d.code, shortPlayId: String(d.id), languageCode: d.language, totalEpisodes: d.episodes,
      episodes: d.sourceEpisodes.map(e => ({
        episodeNum: e.episodeNum, url: e.videoUrl, hls: false, durationMs: e.durationMs,
        ...(includeAll ? { cdnMp4Url: e.videoUrl, xingyaMp4Url: null, akamaiM3u8Url: null } : {})
      }))
    }
  })
}
