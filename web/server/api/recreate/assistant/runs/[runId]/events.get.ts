import { readEventsAfter, waitEventsAfter } from '../../../../../agent/recreate/events'

const MAX_STREAM_MS = 10 * 60_000
const FINISHED = new Set(['completed', 'failed', 'cancelled', 'interrupted', 'awaiting_input', 'awaiting_confirm'])

/**
 * 运行事件流（SSE）：帧格式 `id: {runId}:{seq}` / `event: {type}` / `data: {json}`。
 * 先补发 after 之后的历史事件，再阻塞等待新事件；运行结束（RUN_FINISHED）后关闭。
 * 运行已结束且没有新事件时返回 204，前端不再重连。最长 10 分钟，到时断开由前端按游标重连。
 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:recreate:assistant')
  const runId = getRouterParam(event, 'runId') ?? ''
  const after = Math.max(0, Number(getQuery(event).after) || 0)
  const run = await prisma.assistantRun.findFirst({ where: { id: runId, userId: user.id } })
  if (!run) throw createError({ statusCode: 404, statusMessage: '运行不存在' })

  const backlog = await readEventsAfter(runId, after)
  if (FINISHED.has(run.status) && !backlog.length) {
    setResponseStatus(event, 204)
    return null
  }

  const sse = openSse(event)
  const conn = createBlockingRedis()
  sse.onClose(() => { conn.disconnect() })
  const deadline = Date.now() + MAX_STREAM_MS
  let cursor = after
  let finished = false
  const send = (items: Array<{ seq: number; event: { type: string } }>) => {
    for (const it of items) {
      sse.send(it.event, { id: `${runId}:${it.seq}`, event: it.event.type })
      cursor = it.seq
      if (it.event.type === 'RUN_FINISHED') finished = true
    }
  }
  try {
    send(backlog)
    while (!finished && !sse.closed && Date.now() < deadline) {
      const items = await waitEventsAfter(conn, runId, cursor, 5000)
      if (items.length) send(items)
      else {
        // 兜底：运行已结束但事件流丢了终态帧（进程重启），直接结束
        const latest = await prisma.assistantRun.findUnique({ where: { id: runId }, select: { status: true } })
        if (latest && FINISHED.has(latest.status)) break
      }
    }
  } catch (e) {
    if (!sse.closed) console.warn('[recreate] event stream error', e)
  } finally {
    conn.disconnect()
    sse.close()
  }
})
