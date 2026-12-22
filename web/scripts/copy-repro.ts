/**
 * 复现「写 2 条前贴文案」用例：新开 3 个会话各跑一次，打印每次工具调用的参数和结果、最终回答与画布文案。
 * 用法：npx tsx scripts/copy-repro.ts（需先重置种子数据）
 */
import 'dotenv/config'

const BASE = process.env.BASE_URL ?? 'http://localhost:3000'
const frames = (text: string) => text.split('\n\n').map(f => f.split('\n').find(l => l.startsWith('data: '))?.slice(6)).filter(Boolean).map(d => JSON.parse(d!))

async function main() {
  const login = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'designer', password: 'Agent@123' }) })
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!
  const call = async (path: string, json?: unknown) => {
    const r = await fetch(`${BASE}${path}`, { method: json !== undefined ? 'POST' : 'GET', headers: { Cookie: cookie, ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined })
    const text = await r.text()
    try { return JSON.parse(text) } catch { return text }
  }
  const project = (await call('/api/recreate/projects')).find((p: any) => p.name.startsWith('替身新娘'))
  const out: string[] = []
  for (let i = 1; i <= 3; i++) {
    const before = (await call(`/api/recreate/projects/${project.id}`)).canvas.production.copies.length
    const threadId = (await call('/api/recreate/assistant/threads/new', { projectId: project.id })).thread.threadId
    const created = await call(`/api/recreate/assistant/threads/${threadId}/runs`, { clientMessageId: crypto.randomUUID(), content: '根据剧情写 2 条前贴文案放到画布上', mentions: [] })
    const ev = frames(await call(`/api/recreate/assistant/runs/${created.runId}/events?after=0`))
    out.push(`\n===== 第 ${i} 次（原有文案 ${before} 条）`)
    for (const e of ev) {
      if (e.type === 'TOOL_CALL_START') out.push(`  → ${e.toolCallName}`)
      else if (e.type === 'TOOL_CALL_ARGS') out.push(`      参数 ${String(e.delta).slice(0, 200)}`)
      else if (e.type === 'TOOL_CALL_RESULT') out.push(`      结果 ${String(e.content).slice(0, 200)}`)
      else if (e.type === 'RUN_FINISHED' || e.type === 'RUN_ERROR') out.push(`  ${e.type} ${JSON.stringify(e).slice(0, 160)}`)
    }
    out.push(`  回答：${ev.filter(e => e.type === 'TEXT_MESSAGE_CONTENT').map(e => e.delta).join('').replace(/\s+/g, ' ').slice(0, 300)}`)
    const copies = (await call(`/api/recreate/projects/${project.id}`)).canvas.production.copies
    out.push(`  画布文案（${copies.length} 条）：`)
    for (const c of copies.slice(before)) out.push(`    - [${c.purpose}] ${c.content}`)
  }
  console.log(out.join('\n'))
}
main().catch(e => { console.error(e); process.exit(1) })
