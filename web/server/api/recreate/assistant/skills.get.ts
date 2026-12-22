export default defineEventHandler(async event => {
  await requireUser(event, 'putin:recreate:assistant')
  const skills = await prisma.assistantSkill.findMany({ where: { enabled: true }, select: { slug: true, name: true, description: true, version: true, icon: true } })
  return { skills }
})
