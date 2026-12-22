/**
 * 轻加工素材面板的数据来源：来源剧正片、已投放素材、画布里已完成的 AI 视频。
 * 剧目的确定方式：projectId（本人项目，取其关联剧目）或 shortPlayCode（剧编码）。
 */
import { z } from 'zod'
import type { SessionUser } from '../utils/auth'
import { allMaterials, type Canvas } from '../../shared/canvas'
import {
  LIGHTEDIT_LIMITS,
  type EpisodeSourceItem, type PlacedMaterialItem, type PlacedMaterialsResp, type ProjectVideoItem, type ProjectVideosResp, type SourceEpisodesResp
} from '../../shared/lightedit'
import { fail } from './http'
import { bizDay, bizDayStart, round } from './util'

export const sourceQuerySchema = z.object({
  projectId: z.coerce.number().int().positive().optional(),
  shortPlayCode: z.string().trim().min(1).max(40).optional()
}).refine(q => q.projectId || q.shortPlayCode, { message: '请提供 projectId 或 shortPlayCode' })

export type SourceQuery = z.infer<typeof sourceQuerySchema>

async function resolveDrama(user: SessionUser, q: SourceQuery) {
  if (q.projectId) {
    const project = await prisma.recreateProject.findFirst({ where: { id: q.projectId, userId: user.id }, include: { drama: true } })
    if (!project) return fail(404, '项目不存在或不是本人创建')
    if (!project.drama) return fail(400, '项目未关联短剧')
    return project.drama
  }
  const drama = await prisma.drama.findUnique({ where: { code: q.shortPlayCode! } })
  if (!drama) return fail(404, '短剧不存在')
  return drama
}

const secOf = (ms: number | null | undefined) => (ms ? round(ms / 1000, 2) : undefined)

export async function sourceEpisodes(user: SessionUser, q: SourceQuery): Promise<SourceEpisodesResp> {
  const drama = await resolveDrama(user, q)
  const rows = await prisma.dramaEpisode.findMany({ where: { dramaId: drama.id }, orderBy: { episodeNum: 'asc' } })
  const episodes: EpisodeSourceItem[] = rows.map(r => ({
    episodeNum: r.episodeNum, videoUrl: r.videoUrl, duration: secOf(r.durationMs), coverUrl: r.coverUrl, width: r.width, height: r.height
  }))
  return { shortPlayCode: drama.code, shortPlayName: drama.name, totalEpisodes: drama.episodes, hookEpisode: drama.hookEpisode, episodes }
}

/**
 * 已投放素材：本剧近 7 天按消耗降序取 50 条（只要有视频），前 20 标名次。
 * 窗口以今天（北京时间）为终点；种子数据比今天旧时，改以日报里最新的日期为终点，面板不至于一直是空的。
 */
export async function placedMaterials(user: SessionUser, q: SourceQuery): Promise<PlacedMaterialsResp> {
  const drama = await resolveDrama(user, q)
  const { days, pageSize, rankTop } = LIGHTEDIT_LIMITS.placedQuery

  let endDay = bizDay(0)
  const latest = await prisma.$queryRaw<Array<{ d: Date | null }>>`
    SELECT max(r."statDate") AS d FROM "MaterialDailyReport" r JOIN "Material" m ON m.id = r."materialId" WHERE m."dramaId" = ${drama.id}`
  const latestDate = latest[0]?.d
  if (latestDate) {
    const latestDay = latestDate.toISOString().slice(0, 10)
    if (latestDay < endDay) endDay = latestDay
  }
  const endDate = bizDayStart(endDay)!
  const startDate = new Date(endDate.getTime() - (days - 1) * 86_400_000)
  const startDay = bizDay(0, startDate)

  // statDate 是 date 列（UTC 0 点），按「日期字符串」比较
  const grouped = await prisma.$queryRaw<Array<{ id: number; spend: string }>>`
    SELECT m.id, sum(r.spend)::text AS spend
      FROM "MaterialDailyReport" r JOIN "Material" m ON m.id = r."materialId"
     WHERE m."dramaId" = ${drama.id} AND m."videoUrl" IS NOT NULL AND m."deletedAt" IS NULL
       AND r."statDate" >= ${startDay}::date AND r."statDate" <= ${endDay}::date
     GROUP BY m.id ORDER BY sum(r.spend) DESC, m.id LIMIT ${pageSize}`
  const materials = await prisma.material.findMany({ where: { id: { in: grouped.map(g => g.id) } } })
  const byId = new Map(materials.map(m => [m.id, m]))

  const items: PlacedMaterialItem[] = []
  grouped.forEach((g, i) => {
    const m = byId.get(g.id)
    if (!m?.videoUrl) return
    items.push({
      key: `placed-${m.id}`,
      materialId: m.id,
      materialCode: m.code,
      appId: m.appIds[0] ?? null,
      name: m.name,
      shortName: m.name.split('_').at(-1) || m.name,
      channel: m.channel ?? '',
      spend: round(Number(g.spend), 2),
      rank: i < rankTop ? i + 1 : 0,
      videoUrl: m.videoUrl,
      duration: m.durationMs ? round(m.durationMs / 1000, 2) : (m.durationSec ?? 0),
      coverUrl: m.coverUrl,
      width: m.width,
      height: m.height
    })
  })
  return { shortPlayCode: drama.code, startDate: startDay, endDate: endDay, items }
}

/** 画布上已完成的视频结果：按画布顺序（文案 → 素材组 → 视频），同地址去重 */
export async function projectVideos(user: SessionUser, projectId: number): Promise<ProjectVideosResp> {
  const project = await prisma.recreateProject.findFirst({ where: { id: projectId, userId: user.id } })
  if (!project) return fail(404, '项目不存在或不是本人创建')
  const production = (project.canvas as unknown as Canvas | null)?.production
  if (!production) return { projectId, items: [] }

  const groups: Array<{ copyText?: string; materials: ReturnType<typeof allMaterials> }> = [
    ...production.copies.map(c => ({ copyText: c.content, materials: c.materialNextNodes })),
    { materials: production.unboundMaterials }
  ]
  const seen = new Set<string>()
  const picked: Array<{ nodeId: string; url: string; cover?: string; label?: string; copyText?: string }> = []
  for (const g of groups) {
    for (const m of g.materials) {
      for (const r of m.nextGenerateVideos) {
        if (r.status !== 'succeeded' || !r.url || seen.has(r.url)) continue
        seen.add(r.url)
        picked.push({ nodeId: r.id, url: r.url, cover: r.cover, label: r.label, copyText: g.copyText })
      }
    }
  }
  const items: ProjectVideoItem[] = []
  for (let i = 0; i < picked.length; i++) {
    const p = picked[i]!
    const media = await findMedia(p.url).catch(() => null)
    items.push({
      key: `project-${p.nodeId}`,
      nodeId: p.nodeId,
      videoUrl: p.url,
      cover: p.cover,
      duration: secOf(media?.durationMs),
      name: p.label || `AI 视频 ${i + 1}`,
      copyText: p.copyText || undefined,
      width: media?.width ?? undefined,
      height: media?.height ?? undefined
    })
  }
  return { projectId, items }
}
