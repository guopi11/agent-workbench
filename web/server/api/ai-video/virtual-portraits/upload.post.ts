import { AIVIDEO_PERM } from '../../../aivideo/api'
import { uploadPortrait } from '../../../aivideo/portraits'

/** 上传虚拟人像（POST /api/ai-video/virtual-portraits/upload）：multipart file 或 JSON { sourceUrl } 二选一，name ≤ 128 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, AIVIDEO_PERM)
  await rateLimit(event, 'aivideo-portrait-upload', 20, 60)
  return uploadPortrait(event, user.id)
})
