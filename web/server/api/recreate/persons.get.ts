/** 人物公共资产库：按角色名或短剧筛选 */
export default defineEventHandler(async event => {
  await requireUser(event)
  const q = getQuery(event)
  const keyword = typeof q.keyword === 'string' ? q.keyword.trim() : ''
  const dramaCode = typeof q.dramaCode === 'string' ? q.dramaCode : ''
  return prisma.personAsset.findMany({
    where: {
      ...(keyword ? { roleName: { contains: keyword } } : {}),
      ...(dramaCode ? { drama: { code: dramaCode } } : {})
    },
    include: { drama: { select: { code: true, name: true } } },
    take: 50
  })
})
