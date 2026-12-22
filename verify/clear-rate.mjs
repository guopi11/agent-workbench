// 测试准备：清除 Redis 中的限流计数（agent:rate:*），避免多组测试在 1 分钟内触发限流
// 用法：node clear-rate.mjs [库号]   主库 0（默认），S1 = 1，S2 = 2，S3 = 3（见 web/.env.sN 的 REDIS_URL）
import { createRequire } from 'node:module'
const require = createRequire(new URL('../web/package.json', import.meta.url))
const Redis = require('ioredis').default ?? require('ioredis')
const db = Number(process.argv[2] ?? 0)
const r = new Redis(`redis://127.0.0.1:6379/${Number.isInteger(db) && db >= 0 ? db : 0}`)
const keys = await r.keys('agent:rate:*')
if (keys.length) await r.del(...keys)
console.log(`cleared ${keys.length} rate-limit keys in db ${db}`)
await r.quit()
