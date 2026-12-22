/** 健康检查：数据库、Redis、本地模型（Ollama）是否可用，以及模型是否已下载 */
export default defineEventHandler(async () => {
  const cfg = useRuntimeConfig()
  const check = async (fn: () => Promise<unknown>) => {
    try {
      return { ok: true, detail: await fn() }
    } catch (e) {
      return { ok: false, detail: e instanceof Error ? e.message : String(e) }
    }
  }
  const [db, redis, llm] = await Promise.all([
    check(() => prisma.$queryRawUnsafe('SELECT 1')),
    check(() => useRedis().ping()),
    check(async () => {
      const res = await fetch(`${cfg.ollamaBaseUrl}/api/tags`, { signal: AbortSignal.timeout(3000) })
      const json = (await res.json()) as { models?: Array<{ name: string }> }
      const names = json.models?.map(m => m.name) ?? []
      const wanted = [cfg.ollamaModel, cfg.ollamaFastModel].filter(Boolean)
      const missing = wanted.filter(w => !names.some(n => n === w || n === `${w}:latest`))
      if (missing.length) throw new Error(`模型未下载：${missing.join(', ')}`)
      return { models: names }
    })
  ])
  return { ok: db.ok && redis.ok && llm.ok, db, redis, llm: { ...llm, model: cfg.ollamaModel } }
})
