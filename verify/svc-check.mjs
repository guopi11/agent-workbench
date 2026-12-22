/** 检查各服务是否在线，结果写 verify/svc-status.txt：Docker Web(3000)、开发服务(3101)、模型(11434) */
import { writeFileSync } from 'node:fs'
const probe = async (name, url) => {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) })
    return `${name}: HTTP ${r.status} ${(await r.text()).slice(0, 300).replace(/\s+/g, ' ')}`
  } catch (e) {
    return `${name}: 不可达 ${e.cause?.code ?? e.message}`
  }
}
const lines = await Promise.all([
  probe('Docker Web 3000 /api/health', 'http://localhost:3000/api/health'),
  probe('开发服务 3101 /login', 'http://localhost:3101/login'),
  probe('模型 127.0.0.1:11434 /api/tags', 'http://127.0.0.1:11434/api/tags'),
  probe('模型 172.29.48.1:11434 /api/tags', 'http://172.29.48.1:11434/api/tags')
])
writeFileSync('C:/project2/agent/verify/svc-status.txt', lines.join('\n') + '\n')
