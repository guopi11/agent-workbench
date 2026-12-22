import { ASSET_UPLOAD_LIMITS, type AssetRole } from '#shared/aivideo'
import { AIVIDEO_PERM } from '../../../aivideo/api'
import { discardMedia, parseUpload, registerAsset, toAsset } from '../../../aivideo/assets'
import { bad } from '../../../aivideo/common'

const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']
const VIDEO_EXTS = ['mp4', 'mov']

/** 上传输入资产（POST /api/ai-video/assets/upload，multipart file）：图片 ≤ 50MiB，视频受 MEDIA_UPLOAD_MAX_MB 限制；返回 Asset */
export default defineEventHandler(async event => {
  const user = await requireUser(event, AIVIDEO_PERM)
  await rateLimit(event, 'aivideo-asset-upload', 60, 60)
  const max = uploadMaxBytes()
  const allowed = Object.fromEntries([...IMAGE_EXTS.map(e => [e, ASSET_UPLOAD_LIMITS.imageMaxBytes]), ...VIDEO_EXTS.map(e => [e, max])])
  const { media } = await parseUpload(event, {
    ownerId: user.id, allowed, typeError: `仅支持图片（${IMAGE_EXTS.join('/')}）和视频（${VIDEO_EXTS.join('/')}）`,
    sizeError: m => `文件不能超过 ${Math.round(m / 1024 / 1024)}MB`
  })
  if (!media) return bad('没有收到文件')
  if ((media.kind !== 'image' && media.kind !== 'video') || !media.width || !media.height) {
    await discardMedia(media)
    return bad('无法解析媒体文件，请检查文件是否损坏')
  }
  const role: AssetRole = 'INPUT'
  return toAsset(await registerAsset(media, { userId: user.id, role, direction: 'INPUT' }))
})
