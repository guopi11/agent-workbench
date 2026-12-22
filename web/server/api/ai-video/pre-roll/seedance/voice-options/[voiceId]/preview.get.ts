import { SEEDANCE_VOICES } from '#shared/aivideo'
import { voicePreviewWav } from '../../../../../../aivideo/media'

/** 音色试听（GET /api/ai-video/pre-roll/seedance/voice-options/:voiceId/preview）：audio/wav，本地合成的 2.4 秒示意音 */
export default defineEventHandler(async event => {
  await requireUser(event)
  const voiceId = getRouterParam(event, 'voiceId') ?? ''
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(voiceId) || !SEEDANCE_VOICES.some(v => v.voiceId === voiceId)) throw createError({ statusCode: 404, statusMessage: '音色不存在' })
  setResponseHeader(event, 'Content-Type', 'audio/wav')
  setResponseHeader(event, 'Cache-Control', 'public, max-age=86400')
  return voicePreviewWav(voiceId)
})
