import { z } from 'zod'
import { emptyCanvas } from '#shared/canvas'

const schema = z.object({
  /** 不填时按「短剧名 + 创建时间」自动命名 */
  name: z.string().trim().max(60).optional(),
  dramaCode: z.string().max(20).optional(),
  description: z.string().max(500).optional()
})

/** 北京时间 MMdd-HHmm，自动命名用 */
function stamp(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const d = new Date(date.getTime() + 8 * 3600 * 1000)
  return `${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}`
}

export default defineEventHandler(async event => {
  const user = await requireUser(event)
  const body = await readValidatedBody(event, b => schema.parse(b))
  const drama = body.dramaCode ? await prisma.drama.findUnique({ where: { code: body.dramaCode } }) : null
  if (body.dramaCode && !drama) throw createError({ statusCode: 400, statusMessage: `短剧 ${body.dramaCode} 不存在` })
  const name = body.name || `${drama?.name ?? '二创项目'} ${stamp()}`.slice(0, 60)
  return prisma.recreateProject.create({
    data: { userId: user.id, name, description: body.description, dramaId: drama?.id, canvas: emptyCanvas() as never }
  })
})
