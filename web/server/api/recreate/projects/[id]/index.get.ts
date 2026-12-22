import { canReadProject } from '../../../../recreate/project-view'

/**
 * 项目详情与画布。创建人可编辑；同设计组成员和管理员可只读查看（isOwner=false、editable=false），
 * 其余人 404。改画布、生成、创作助手等写入口仍只认创建人。
 */
export default defineEventHandler(async event => {
  const user = await requireUser(event)
  const id = intParam(event, 'id')
  const project = await prisma.recreateProject.findFirst({
    where: { id, status: 'active' },
    include: {
      drama: { select: { code: true, name: true, genre: true, synopsis: true } },
      user: { select: { nickname: true } }
    }
  })
  if (!project || !(await canReadProject(user, project.userId))) throw createError({ statusCode: 404, statusMessage: '项目不存在或无权查看' })
  const { user: owner, ...rest } = project
  const isOwner = project.userId === user.id
  return { ...rest, createByName: owner.nickname, isOwner, editable: isOwner }
})
