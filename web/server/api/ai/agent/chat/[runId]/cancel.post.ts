import { requestCancel } from '../../../../../agent/copilot/chat-service'

/** 停止当前流式运行；只能停止自己的运行 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:ai:chat')
  const runId = getRouterParam(event, 'runId') ?? ''
  if (!/^[0-9a-f-]{36}$/.test(runId)) throw createError({ statusCode: 400, statusMessage: 'runId 不合法' })
  return requestCancel(runId, user.id)
})
