import type { H3Event } from 'h3'

/**
 * 最小 SSE 写入器：直接写 Node 响应流，便于逐帧 flush。
 * 原项目两个功能都是 SSE：数据分析助手用 `data: {json}`，创作助手用 `id/event/data` 三行帧。
 */
export interface SseWriter {
  send: (data: unknown, opts?: { event?: string; id?: string }) => void
  comment: (text: string) => void
  close: () => void
  readonly closed: boolean
  onClose: (fn: () => void) => void
}

export function openSse(event: H3Event): SseWriter {
  const res = event.node.res
  res.statusCode = 200
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('Connection', 'keep-alive')
  // 关闭 Nginx 缓冲，否则流式内容会被攒批
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders?.()

  let closed = false
  const listeners: Array<() => void> = []
  const markClosed = () => {
    if (closed) return
    closed = true
    for (const fn of listeners) {
      try { fn() } catch { /* ignore */ }
    }
  }
  event.node.req.on('close', markClosed)
  res.on('close', markClosed)

  // 心跳：防止代理 60 秒空闲断开
  const heartbeat = setInterval(() => {
    if (!closed) res.write(': ping\n\n')
  }, 15000)
  listeners.push(() => clearInterval(heartbeat))

  return {
    send(data, opts) {
      if (closed) return
      let frame = ''
      if (opts?.id) frame += `id: ${opts.id}\n`
      if (opts?.event) frame += `event: ${opts.event}\n`
      const text = typeof data === 'string' ? data : JSON.stringify(data)
      for (const line of text.split('\n')) frame += `data: ${line}\n`
      res.write(frame + '\n')
    },
    comment(text) {
      if (!closed) res.write(`: ${text}\n\n`)
    },
    close() {
      if (closed) return
      res.end()
      markClosed()
    },
    get closed() {
      return closed
    },
    onClose(fn) {
      if (closed) fn()
      else listeners.push(fn)
    }
  }
}
