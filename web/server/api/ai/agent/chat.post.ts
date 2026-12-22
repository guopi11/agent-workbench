import { z } from 'zod'
import { runCopilotChat } from '../../../agent/copilot/chat-service'

const bodySchema = z.object({
  conversationId: z.number().int().positive().nullish(),
  message: z.string().trim().min(1, '问题不能为空').max(8000, '问题太长，请精简到 8000 字以内'),
  imageUrls: z.array(z.string().max(1000)).max(6).optional(),
  clientRequestId: z.string().max(64).optional()
})

/** 对话（SSE）：data: {type, ...} 逐帧推送，事件类型见 docs/接口说明.md */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:ai:chat')
  await rateLimit(event, 'copilot-chat', 10, 60)
  const body = await readValidatedBody(event, b => bodySchema.parse(b))

  const sse = openSse(event)
  if (!useRuntimeConfig().agentEnabled) {
    sse.send({ type: 'error', message: 'AI 助手暂未开启' })
    sse.close()
    return
  }
  try {
    await runCopilotChat({ user, sse, ...body })
  } catch (e) {
    console.error('[copilot] chat failed', e)
    sse.send({ type: 'error', message: '服务异常，请稍后重试' })
  } finally {
    sse.close()
  }
})
