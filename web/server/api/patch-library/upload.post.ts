import { PATCH_EDIT_PERM } from '../../aivideo/api'
import { discardMedia, parseUpload } from '../../aivideo/assets'
import { bad } from '../../aivideo/common'
import { coverFor } from '../../aivideo/preroll-library'

/** 上传贴片视频（POST /api/patch-library/upload，multipart file，MP4 / MOV）：替代原 COS 直传，返回 { url, videoDuration, videoSize, fileMd5, coverUrl } */
export default defineEventHandler(async event => {
  const user = await requireUser(event, PATCH_EDIT_PERM)
  await rateLimit(event, 'patch-library-upload', 30, 60)
  const max = uploadMaxBytes()
  const { media } = await parseUpload(event, {
    ownerId: user.id, allowed: { mp4: max, mov: max }, typeError: '仅支持 MP4 / MOV 视频',
    sizeError: m => `视频不能超过 ${Math.round(m / 1024 / 1024)}MB`
  })
  if (!media) return bad('没有收到文件')
  if (media.kind !== 'video' || !media.width || !media.height || !media.durationMs) {
    await discardMedia(media)
    return bad('无法解析视频文件，请检查文件是否损坏')
  }
  return { url: media.url, videoDuration: Math.round(media.durationMs / 10) / 100, videoSize: media.sizeBytes, fileMd5: media.md5, coverUrl: await coverFor(media, user.id) }
})
