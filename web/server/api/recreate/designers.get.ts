import { visibleCreatorIds } from '../../lightedit/http'

/** 任务列表「设计师」筛选项：本人 + 同设计组成员；管理员列出所有建过项目的人 */
export default defineEventHandler(async event => {
  const user = await requireUser(event)
  const ids = await visibleCreatorIds(user)
  const users = await prisma.user.findMany({
    where: ids ? { id: { in: ids } } : { projects: { some: { status: 'active' } } },
    select: { id: true, nickname: true },
    orderBy: { id: 'asc' }
  })
  const me = users.find(u => u.id === user.id) ?? { id: user.id, nickname: user.nickname }
  return [me, ...users.filter(u => u.id !== user.id)].map(u => ({ id: u.id, name: u.nickname, isMe: u.id === user.id }))
})
