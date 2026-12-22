/**
 * 用 fetch 读 SSE（EventSource 不支持 POST 和自定义请求体）。
 * 逐帧回调 { id, event, data }，data 为解析后的 JSON。
 */
export interface SseFrame {
  id?: string
  event?: string
  data: unknown
}

export async function readSse(resp: Response, onFrame: (f: SseFrame) => void) {
  if (!resp.body) return
  const reader = resp.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n?/g, '\n')
    let idx = buffer.indexOf('\n\n')
    while (idx !== -1) {
      const raw = buffer.slice(0, idx)
      buffer = buffer.slice(idx + 2)
      const frame = parseFrame(raw)
      if (frame) onFrame(frame)
      idx = buffer.indexOf('\n\n')
    }
  }
}

function parseFrame(raw: string): SseFrame | null {
  let id: string | undefined
  let event: string | undefined
  const data: string[] = []
  for (const line of raw.split('\n')) {
    if (!line || line.startsWith(':')) continue
    const i = line.indexOf(':')
    const field = i < 0 ? line : line.slice(0, i)
    const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '')
    if (field === 'id') id = value
    else if (field === 'event') event = value
    else if (field === 'data') data.push(value)
  }
  if (!data.length) return null
  try {
    return { id, event, data: JSON.parse(data.join('\n')) }
  } catch {
    return { id, event, data: data.join('\n') }
  }
}
