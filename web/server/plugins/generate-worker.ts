import { tickGenerateWorker } from '../recreate/generate'

/** 生成任务后台推进：每 2 秒一轮；上一轮没结束不叠加 */
export default defineNitroPlugin(nitro => {
  if (process.env.DISABLE_WORKER === 'true') return
  let running = false
  const timer = setInterval(async () => {
    if (running) return
    running = true
    try {
      await initPrisma()
      await tickGenerateWorker()
    } catch (e) {
      console.error('[generate-worker] tick failed', e)
    } finally {
      running = false
    }
  }, 2000)
  nitro.hooks.hook('close', () => clearInterval(timer))
})
