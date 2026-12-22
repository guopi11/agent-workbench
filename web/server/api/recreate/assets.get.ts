/** 个人资产库（上传的素材与生成的成品） */
export default defineEventHandler(async event => {
  const user = await requireUser(event)
  const q = getQuery(event)
  const type = q.type === 'image' || q.type === 'video' ? q.type : undefined
  return prisma.personalAsset.findMany({
    where: { userId: user.id, ...(type ? { type } : {}) },
    orderBy: { createdAt: 'desc' },
    take: Math.min(200, Number(q.limit) || 60)
  })
})
