import { z } from 'zod'
import { startRun } from '../../../../../agent/recreate/runner'
import { requireOwnedProject, requireOwnedThread } from '../../../../../agent/recreate/threads'

const mention = z.object({
  type: z.enum(['resource', 'result', 'material', 'copy', 'draft']),
  nodeId: z.string().max(64),
  resourceId: z.string().max(64).optional(),
  kind: z.enum(['image', 'video']).optional(),
  label: z.string().max(40),
  thumb: z.string().max(1000).optional(),
  status: z.string().optional()
})

const schema = z.object({
  clientMessageId: z.string().max(64),
  content: z.string().trim().min(1, '消息不能为空').max(8000),
  mentions: z.array(mention).max(20).default([]),
  skillSlug: z.string().max(40).optional(),
  canvasVersion: z.number().int().optional(),
  uiContext: z.object({
    openComposer: z.object({ nodeId: z.string(), materialNodeId: z.string().optional(), kind: z.enum(['image', 'video']) }).optional(),
    selectedNodeIds: z.array(z.string()).max(50).optional()
  }).optional()
})

/** 发送消息（创建运行）；同一 clientMessageId 重复提交返回同一个运行 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:recreate:assistant')
  await rateLimit(event, 'recreate-run', 20, 60)
  const thread = await requireOwnedThread(getRouterParam(event, 'id') ?? '', user)
  await requireOwnedProject(thread.projectId, user)
  const body = await readValidatedBody(event, b => schema.parse(b))
  if (!useRuntimeConfig().agentEnabled) throw createError({ statusCode: 503, statusMessage: '创作助手服务暂不可用，请稍后重试' })
  return startRun({ user, threadId: thread.id, ...body })
})
