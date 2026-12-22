import { z } from 'zod'

const schema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  description: z.string().max(500).optional(),
  /** 关联剧目；传 null 解除关联 */
  dramaCode: z.string().max(20).nullable().optional()
})

/** 修改项目信息（仅创建人） */
export default defineEventHandler(async event => {
  const user = await requireUser(event)
  const id = intParam(event, 'id')
  const { dramaCode, ...rest } = await readValidatedBody(event, b => schema.parse(b))
  const data: { name?: string; description?: string; dramaId?: number | null } = { ...rest }
  if (dramaCode !== undefined) {
    if (dramaCode === null) data.dramaId = null
    else {
      const drama = await prisma.drama.findUnique({ where: { code: dramaCode }, select: { id: true } })
      if (!drama) throw createError({ statusCode: 400, statusMessage: `短剧 ${dramaCode} 不存在` })
      data.dramaId = drama.id
    }
  }
  const { count } = await prisma.recreateProject.updateMany({ where: { id, userId: user.id, status: 'active' }, data })
  if (!count) throw createError({ statusCode: 404, statusMessage: '项目不存在或不是本人创建' })
  return { ok: true }
})
