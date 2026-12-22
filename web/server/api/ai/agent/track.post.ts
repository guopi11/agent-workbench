import { z } from 'zod'

const schema = z.object({
  event: z.string().min(1).max(64),
  props: z.record(z.string(), z.unknown()).optional()
})

/** 前端埋点（send_message / open_card / stop 等） */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:ai:chat')
  await rateLimit(event, 'copilot-track', 300, 60)
  const body = await readValidatedBody(event, b => schema.parse(b))
  const props = body.props && JSON.stringify(body.props).length > 4000 ? { truncated: true } : body.props
  await prisma.aiTrackEvent.create({ data: { userId: user.id, event: body.event, props: (props ?? undefined) as never } })
  return { ok: true }
})
