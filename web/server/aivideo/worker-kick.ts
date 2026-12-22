/**
 * 即时派发（原 AiVideoTaskImmediateDispatchListener）：创建 / 重试成功后马上跑一轮 tick，不等定时器。
 * worker.ts 注册 tick 函数，这里只负责调度，避免 task-service ↔ worker 循环依赖。
 */
let tickFn: (() => Promise<void>) | null = null
let scheduled = false

export function registerAiVideoTick(fn: () => Promise<void>) { tickFn = fn }

export function kickAiVideoWorker() {
  if (!tickFn || scheduled || process.env.DISABLE_WORKER === 'true') return
  scheduled = true
  setTimeout(() => {
    scheduled = false
    tickFn?.().catch(e => console.error('[aivideo-worker] kick failed', e))
  }, 50)
}
