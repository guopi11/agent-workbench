import { tickRenderWorker } from '../lightedit/render/worker'
import { tickSeparationWorker } from '../lightedit/separation-service'
import { tickSubtitleWorker } from '../lightedit/subtitle-service'

/**
 * 轻加工后台任务：每 2 秒一轮，渲染、字幕识别、人声分离各自独立（一个出错不影响另外两个，各自带防叠加标记）。
 * 多实例部署时靠 SQL 里的 FOR UPDATE SKIP LOCKED + 租约避免重复领取；DISABLE_WORKER=true 可关闭。
 */
export default defineNitroPlugin(nitro => {
  if (process.env.DISABLE_WORKER === 'true') return
  const jobs: Array<{ name: string; tick: () => Promise<void>; busy: boolean }> = [
    { name: 'render', tick: tickRenderWorker, busy: false },
    { name: 'subtitle', tick: tickSubtitleWorker, busy: false },
    { name: 'separation', tick: tickSeparationWorker, busy: false }
  ]
  const timer = setInterval(async () => {
    try { await initPrisma() } catch (e) { console.error('[lightedit-worker] 数据库未就绪', (e as Error).message); return }
    for (const job of jobs) {
      if (job.busy) continue
      job.busy = true
      job.tick().catch(e => console.error(`[lightedit-worker] ${job.name} tick failed`, e)).finally(() => { job.busy = false })
    }
  }, 2000)
  nitro.hooks.hook('close', () => clearInterval(timer))
})
