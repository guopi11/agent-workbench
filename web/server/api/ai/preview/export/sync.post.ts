import { z } from 'zod'
import { loadPreviewData, toCsv } from '../../../../agent/copilot/preview'

const schema = z.object({ previewToken: z.string().min(10).max(100) })

/** 下载与预览口径一致的数据（CSV，Excel 可直接打开） */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:ai:chat')
  await rateLimit(event, 'copilot-export', 10, 60)
  const { previewToken } = await readValidatedBody(event, b => schema.parse(b))
  const data = await loadPreviewData(previewToken, user)
  const filename = `${data.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || 'data'}.csv`
  setHeader(event, 'Content-Type', 'text/csv; charset=utf-8')
  setHeader(event, 'Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`)
  return toCsv(data.columns, data.rows)
})
