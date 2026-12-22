import Redis from 'ioredis'

// 两条连接：普通命令一条；阻塞读（XREAD BLOCK，SSE 订阅用）每个订阅单独 duplicate，避免互相阻塞
const globalForRedis = globalThis as unknown as { __redis?: Redis }

export function useRedis(): Redis {
  if (!globalForRedis.__redis) {
    globalForRedis.__redis = new Redis(useRuntimeConfig().redisUrl, {
      maxRetriesPerRequest: 3,
      lazyConnect: false
    })
  }
  return globalForRedis.__redis
}

/** 为阻塞读创建独立连接，调用方用完必须 quit() */
export function createBlockingRedis(): Redis {
  return useRedis().duplicate()
}

/** 统一 key 前缀，方便与其他应用共用一个 Redis */
export const rk = {
  session: (token: string) => `agent:session:${token}`,
  rate: (bucket: string, id: string) => `agent:rate:${bucket}:${id}`,
  copilotRunGuard: (conversationId: number) => `agent:copilot:run-guard:${conversationId}`,
  copilotRunCancel: (runId: string) => `agent:copilot:cancel:${runId}`,
  copilotContext: (conversationId: number) => `agent:copilot:ctx:${conversationId}`,
  copilotProfile: (userId: number) => `agent:copilot:profile:${userId}`,
  previewToken: (token: string) => `agent:copilot:preview:${token}`,
  clientRequest: (userId: number, clientRequestId: string) => `agent:copilot:req:${userId}:${clientRequestId}`,
  recreateRunEvents: (runId: string) => `agent:recreate:run:${runId}:events`,
  recreateRunCancel: (runId: string) => `agent:recreate:run:${runId}:cancel`,
  recreateThreadLock: (threadId: string) => `agent:recreate:thread-lock:${threadId}`,
  generateQueue: 'agent:recreate:generate:queue',
  userEvents: (userId: number) => `agent:user:${userId}:events`
}
