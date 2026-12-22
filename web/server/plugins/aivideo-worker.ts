import { tickAiVideoWorker } from '../aivideo/worker'

/** AI 视频任务后台推进：每 2 秒一轮（tick 内部有 running 防叠加；创建 / 重试成功后另有即时派发） */
export default defineNitroPlugin(nitro => {
  if (process.env.DISABLE_WORKER === 'true') return
  const timer = setInterval(async () => {
    try {
      await initPrisma()
      await tickAiVideoWorker()
    } catch (e) {
      console.error('[aivideo-worker] tick failed', e)
    }
  }, 2000)
  nitro.hooks.hook('close', () => clearInterval(timer))
})
