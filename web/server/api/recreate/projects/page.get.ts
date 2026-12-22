import { z } from 'zod'
import { parseQuery, visibleCreatorIds } from '../../../lightedit/http'
import { pointsConsumedByProject, projectCover } from '../../../recreate/project-view'

/** 业务时区：日期筛选按北京时间的自然日切分 */
const BIZ_TZ = '+08:00'

const blank = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v)
const text = z.preprocess(blank, z.string().trim().max(60).optional())
const day = z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 yyyy-MM-dd').optional())

const querySchema = z.object({
  pageNum: z.preprocess(blank, z.coerce.number().int().min(1).default(1)),
  pageSize: z.preprocess(blank, z.coerce.number().int().min(1).max(100).default(20)),
  startDate: day,
  endDate: day,
  projectName: text,
  projectId: z.preprocess(blank, z.coerce.number().int().min(1).optional()),
  shortPlayName: text,
  shortPlayCode: text,
  /** 设计师 ID，逗号分隔 */
  designerIds: z.preprocess(blank, z.string().regex(/^\d+(,\d+)*$/, 'designerIds 格式不正确').optional())
})

/**
 * 二创任务列表（分页）：本人 + 同设计组成员的项目，管理员看全部。
 * 与旧的 GET /api/recreate/projects（只列本人、返回数组）并存，旧接口保持原样。
 */
export default defineEventHandler(async event => {
  const user = await requireUser(event)
  const q = parseQuery(event, querySchema)

  const visible = await visibleCreatorIds(user)
  let creatorIds: number[] | null = visible
  if (q.designerIds) {
    const wanted = q.designerIds.split(',').map(Number)
    creatorIds = visible === null ? wanted : wanted.filter(id => visible.includes(id))
  }

  const updatedAt: { gte?: Date; lt?: Date } = {}
  if (q.startDate) updatedAt.gte = new Date(`${q.startDate}T00:00:00${BIZ_TZ}`)
  if (q.endDate) updatedAt.lt = new Date(new Date(`${q.endDate}T00:00:00${BIZ_TZ}`).getTime() + 24 * 3600 * 1000)

  const drama: { name?: { contains: string; mode: 'insensitive' }; code?: { contains: string; mode: 'insensitive' } } = {}
  if (q.shortPlayName) drama.name = { contains: q.shortPlayName, mode: 'insensitive' }
  if (q.shortPlayCode) drama.code = { contains: q.shortPlayCode, mode: 'insensitive' }

  const where = {
    status: 'active',
    ...(creatorIds ? { userId: { in: creatorIds } } : {}),
    ...(q.projectId ? { id: q.projectId } : {}),
    ...(q.projectName ? { name: { contains: q.projectName, mode: 'insensitive' as const } } : {}),
    ...(Object.keys(updatedAt).length ? { updatedAt } : {}),
    ...(Object.keys(drama).length ? { drama } : {})
  }

  const [total, projects] = await Promise.all([
    prisma.recreateProject.count({ where }),
    prisma.recreateProject.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      skip: (q.pageNum - 1) * q.pageSize,
      take: q.pageSize,
      select: {
        id: true, name: true, userId: true, sourceProjectId: true, updatedAt: true, canvas: true,
        user: { select: { nickname: true } },
        drama: { select: { code: true, name: true } }
      }
    })
  ])

  const sourceIds = [...new Set(projects.map(p => p.sourceProjectId).filter((v): v is number => v != null))]
  const [consumed, sources] = await Promise.all([
    pointsConsumedByProject(projects.map(p => p.id)),
    sourceIds.length
      ? prisma.recreateProject.findMany({ where: { id: { in: sourceIds } }, select: { id: true, user: { select: { nickname: true } } } })
      : Promise.resolve([])
  ])
  const sourceDesigner = new Map(sources.map(s => [s.id, s.user.nickname]))

  return {
    total,
    rows: projects.map(p => ({
      projectId: p.id,
      projectName: p.name,
      shortPlayCode: p.drama?.code ?? null,
      shortPlayName: p.drama?.name ?? null,
      coverUrl: projectCover(p.canvas),
      pointsConsumed: consumed.get(p.id) ?? 0,
      createById: p.userId,
      createByName: p.user.nickname,
      isOwner: p.userId === user.id,
      isCopy: p.sourceProjectId != null,
      sourceProjectId: p.sourceProjectId,
      sourceDesignerName: p.sourceProjectId != null ? (sourceDesigner.get(p.sourceProjectId) ?? null) : null,
      contentUpdateTime: p.updatedAt
    }))
  }
})
