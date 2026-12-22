import { z } from 'zod'
import { loadPreviewData } from '../../../agent/copilot/preview'

const schema = z.object({ previewToken: z.string().min(10).max(100) })

/** 数据卡片预览：凭令牌取完整数据，最多 5000 行 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:ai:chat')
  await rateLimit(event, 'copilot-preview', 30, 60)
  const { previewToken } = await readValidatedBody(event, b => schema.parse(b))
  return loadPreviewData(previewToken, user)
})
