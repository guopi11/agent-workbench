/** 生成模型选项（比例、分辨率、时长、单价、单次上限） */
export default defineEventHandler(async event => {
  await requireUser(event)
  const models = await prisma.generateModel.findMany({ where: { enabled: true }, orderBy: [{ kind: 'asc' }, { code: 'asc' }] })
  return { image: models.filter(m => m.kind === 'image'), video: models.filter(m => m.kind === 'video') }
})
