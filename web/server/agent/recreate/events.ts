/**
 * 运行事件日志（AG-UI 风格事件，原 drama-agent 的 /runs/{id}/events）。
 * 每个运行一条 Redis Stream，条目 ID 固定为 0-{seq}，前端断线后用 ?after={seq} 精确续传。
 */
import type Redis from 'ioredis'

export type AssistantEvent =
  | { type: 'RUN_STARTED'; threadId: string; runId: string }
  | { type: 'RUN_FINISHED'; threadId: string; runId: string; status: string }
  | { type: 'RUN_ERROR'; code?: string; message?: string }
  | { type: 'TEXT_MESSAGE_START'; messageId: string; role: 'assistant' }
  | { type: 'TEXT_MESSAGE_CONTENT'; messageId: string; delta: string }
  | { type: 'TEXT_MESSAGE_END'; messageId: string }
  | { type: 'THINKING_CONTENT'; messageId: string; delta: string }
  | { type: 'TOOL_CALL_START'; toolCallId: string; toolCallName: string; parentMessageId?: string }
  | { type: 'TOOL_CALL_ARGS'; toolCallId: string; delta: string }
  | { type: 'TOOL_CALL_END'; toolCallId: string }
  | { type: 'TOOL_CALL_RESULT'; toolCallId: string; content: string; status: 'completed' | 'failed' | 'rejected'; summary?: string; durationMs?: number }
  | { type: 'CUSTOM'; name: string; value: unknown }

export const TERMINAL_RUN_STATUS = new Set(['completed', 'failed', 'cancelled', 'interrupted', 'awaiting_input', 'awaiting_confirm'])
const STREAM_TTL_SECONDS = 7 * 24 * 3600

export class RunEventLog {
  private seq: number
  constructor(readonly runId: string, startSeq = 0) {
    this.seq = startSeq
  }

  get lastSeq() {
    return this.seq
  }

  async push(event: AssistantEvent) {
    this.seq += 1
    const key = rk.recreateRunEvents(this.runId)
    const redis = useRedis()
    await redis.xadd(key, `0-${this.seq}`, 'e', JSON.stringify(event))
    if (this.seq === 1) await redis.expire(key, STREAM_TTL_SECONDS)
    return this.seq
  }
}

type StreamEntry = [id: string, fields: string[]]

function parseEntries(entries: StreamEntry[]) {
  return entries.map(([id, fields]) => {
    const seq = Number(id.split('-')[1])
    const raw = fields[fields.indexOf('e') + 1] ?? '{}'
    return { seq, event: JSON.parse(raw) as AssistantEvent }
  })
}

/** 读取 seq 之后的已有事件 */
export async function readEventsAfter(runId: string, after: number, count = 500) {
  // 用闭区间 0-(after+1)：开区间写法 "(0-N" 需要 Redis 6.2+，条目 ID 都是 0-整数，两者等价
  const entries = (await useRedis().xrange(rk.recreateRunEvents(runId), `0-${after + 1}`, '+', 'COUNT', count)) as StreamEntry[]
  return parseEntries(entries)
}

/** 阻塞等待新事件（最长 blockMs），必须使用独立连接 */
export async function waitEventsAfter(conn: Redis, runId: string, after: number, blockMs: number) {
  const res = (await conn.xread('COUNT', 500, 'BLOCK', blockMs, 'STREAMS', rk.recreateRunEvents(runId), `0-${after}`)) as Array<[string, StreamEntry[]]> | null
  return res?.[0] ? parseEntries(res[0][1]) : []
}
