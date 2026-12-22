import { uploadBgm } from '../../lightedit/bgm-service'
import { requireLightedit } from '../../lightedit/http'

/** 上传 BGM（POST /api/bgm/upload，multipart：file + name + category?）：个人按 md5 去重，全局复用同一文件 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  await rateLimit(event, 'lightedit-bgm-upload', 20, 60)
  return uploadBgm(event, user)
})
