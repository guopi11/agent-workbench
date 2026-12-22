/**
 * 二创项目的读权限与列表展示字段（任务列表卡片、详情只读访问共用）。
 * 读权限：本人、同设计组成员、管理员；写操作（改画布、生成、创作助手、改信息、删除）仍只有创建人。
 */
import { Prisma } from '../generated/prisma/client'
import { allMaterials, allResults, type Canvas } from '#shared/canvas'
import type { SessionUser } from '../utils/auth'
import { visibleCreatorIds } from '../lightedit/http'

export async function canReadProject(user: SessionUser, ownerId: number): Promise<boolean> {
  if (ownerId === user.id) return true
  const ids = await visibleCreatorIds(user)
  return ids === null || ids.includes(ownerId)
}

/** 卡片封面：最新一张成功的生成结果（视频取封面），没有结果时取第一张参考图 */
export function projectCover(canvas: unknown): string | null {
  const production = (canvas as Partial<Canvas> | null)?.production
  if (!production) return null
  const results = allResults(production).filter(r => r.status === 'succeeded')
  for (let i = results.length - 1; i >= 0; i--) {
    const r = results[i]!
    const url = r.kind === 'video' ? r.cover : r.url
    if (url) return url
  }
  for (const m of allMaterials(production)) {
    const ref = m.referenceResources.find(x => x.type === 'image' || x.cover)
    if (ref) return ref.type === 'image' ? ref.url : (ref.cover ?? null)
  }
  return null
}

/** 项目消耗的积分：冻结（负）加退回（正）取反；结算行 change 为 0，不影响总数 */
export async function pointsConsumedByProject(projectIds: number[]): Promise<Map<number, number>> {
  const map = new Map<number, number>()
  if (!projectIds.length) return map
  const rows = await prisma.$queryRaw<Array<{ projectId: number; consumed: bigint | number | null }>>`
    SELECT t."projectId" AS "projectId", -SUM(l."change") AS consumed
    FROM "PointsLedger" l
    JOIN "GenerateTask" t ON t."id" = l."taskId"
    WHERE t."projectId" IN (${Prisma.join(projectIds)})
    GROUP BY t."projectId"`
  for (const r of rows) map.set(Number(r.projectId), Number(r.consumed ?? 0))
  return map
}
