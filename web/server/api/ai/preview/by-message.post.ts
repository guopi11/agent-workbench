import { z } from 'zod'
import { issuePreviewToken } from '../../../agent/copilot/preview'
import { normalizeSpec } from '../../../agent/copilot/report-query'

const schema = z.object({ messageId: z.number().int().positive(), idx: z.number().int().min(0).default(0) })

/** 历史会话里的数据卡片：按消息落库的查询规格重新签发预览令牌 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:ai:chat')
  await rateLimit(event, 'copilot-preview', 30, 60)
  const { messageId, idx } = await readValidatedBody(event, b => schema.parse(b))
  const msg = await prisma.aiMessage.findFirst({ where: { id: messageId, conversation: { userId: user.id } } })
  if (!msg) throw createError({ statusCode: 404, statusMessage: '消息不存在或无权访问' })
  const specs = (msg.querySpecs as Array<{ title: string; spec: unknown }> | null) ?? []
  const item = specs[idx]
  if (!item) throw createError({ statusCode: 404, statusMessage: '该卡片没有可预览的数据' })
  // 部分卡片（对比、诊断）是加工后的结果，没有可直接重放的查询规格
  let spec
  try {
    spec = normalizeSpec(item.spec)
  } catch {
    throw createError({ statusCode: 422, statusMessage: '该卡片为加工结果，历史会话中不支持重新预览' })
  }
  return { previewToken: await issuePreviewToken(user.id, spec, item.title), title: item.title }
})
