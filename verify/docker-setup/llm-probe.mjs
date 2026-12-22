// 探测本地模型在 json 模式 / 非 json 模式下输出一个小 JSON 的表现。结果写 verify/llm-probe.txt
// 用法：node llm-probe.mjs
import { writeFileSync } from 'node:fs'
const BASE = 'http://127.0.0.1:11434'
const sys = '你是 JSON 生成器。只输出一个 JSON 对象，不要输出任何其他文字。'
const user = '请输出 JSON：{"candidate":{"contentText":"一句话创意","narrationText":"One English sentence.","shots":[{"shotNo":1,"shotSize":"中景","cameraMovement":"固定","durationSeconds":4,"visualContent":"新娘站在红毯尽头"}]}}，把内容换成一个婚礼反转的前贴方案，shots 写 3 个。'
async function call(format, label) {
  const t0 = Date.now()
  const r = await fetch(`${BASE}/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'qwen3.5:9b', stream: false, ...(format ? { format } : {}), options: { temperature: 0.7, num_predict: 1200 }, think: false, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] })
  })
  const j = await r.json()
  const text = j.message?.content ?? JSON.stringify(j)
  let parsed = 'no'
  try { JSON.parse(text); parsed = 'ok' } catch { /* 解析失败 */ }
  return `### ${label}  (${Date.now() - t0}ms, ${text.length} 字, JSON.parse=${parsed})\n${text.slice(0, 900)}\n`
}
const out = []
for (let i = 0; i < 3; i++) out.push(await call('json', `format=json #${i + 1}`))
for (let i = 0; i < 3; i++) out.push(await call(undefined, `无 format #${i + 1}`))
writeFileSync('C:/project2/agent/verify/llm-probe.txt', out.join('\n'))
console.log('done')
