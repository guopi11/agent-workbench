import { createGenerateTask, generateRequestSchema } from '../../../recreate/generate'

/** 手动生成（生成面板提交）；积分冻结，结果完成后结算、失败退回 */
export default defineEventHandler(async event => {
  const user = await requireUser(event)
  await rateLimit(event, 'recreate-generate', 30, 60)
  const body = await readValidatedBody(event, b => generateRequestSchema.parse(b))
  const r = await createGenerateTask(user.id, body, 1)
  return { taskId: r.taskId, resultIds: r.resultIds, cost: r.cost, toVersion: r.canvas?.toVersion ?? null }
})
