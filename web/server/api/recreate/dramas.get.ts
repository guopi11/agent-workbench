/** 新建项目时选择短剧 */
export default defineEventHandler(async event => {
  await requireUser(event)
  return prisma.drama.findMany({ select: { code: true, name: true, genre: true, language: true }, orderBy: { releaseDate: 'desc' }, take: 100 })
})
