import type { ProductLineItem } from '../../shared/lightedit'

/** 产品线字典（GET /api/product-lines）：前端确认入库下拉要再按 confirmSelectable 过滤；只登录即可 */
export default defineEventHandler(async (event): Promise<ProductLineItem[]> => {
  await requireUser(event)
  const rows = await prisma.productLine.findMany({ where: { enabled: true }, orderBy: [{ sort: 'asc' }, { appId: 'asc' }] })
  return rows.map(r => ({ appId: r.appId, code: r.code, name: r.name, confirmSelectable: r.confirmSelectable, nameToken: r.nameToken }))
})
