import { SEEDANCE_VOICES, type SeedanceVoiceOption } from '#shared/aivideo'

/** Seedance 音色列表（GET /api/ai-video/pre-roll/seedance/voice-options）：previewUrl 指向本站试听接口 */
export default defineEventHandler(async (event): Promise<SeedanceVoiceOption[]> => {
  await requireUser(event)
  return SEEDANCE_VOICES.map(v => ({ voiceId: v.voiceId, displayName: v.displayName, previewUrl: `/api/ai-video/pre-roll/seedance/voice-options/${v.voiceId}/preview` }))
})
