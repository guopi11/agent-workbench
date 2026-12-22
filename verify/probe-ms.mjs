// 探测 ModelScope 上的 Qwen GGUF 与 npmmirror 上的 node-llama-cpp
import { writeFileSync } from 'node:fs'
const out = []
const j = async (u, init) => { const r = await fetch(u, { signal: AbortSignal.timeout(20000), ...init }); return [r.status, await r.text()] }
for (const repo of ['Qwen/Qwen3.5-9B-GGUF', 'unsloth/Qwen3.5-9B-GGUF', 'Qwen/Qwen3-8B-GGUF', 'unsloth/Qwen3.8-27B-GGUF', 'unsloth/Qwen4-35B-A3B-GGUF']) {
  try {
    const [s, t] = await j(`https://modelscope.cn/api/v1/models/${repo}/repo/files?Recursive=true`)
    const files = (JSON.parse(t).Data?.Files ?? []).filter(f => f.Name.endsWith('.gguf')).map(f => `${f.Path} ${(f.Size / 1e9).toFixed(2)}GB`)
    out.push(`${repo} ${s}\n  ${files.slice(0, 12).join('\n  ')}`)
  } catch (e) { out.push(`${repo} ERR ${e.message}`) }
}
for (const p of ['node-llama-cpp', '@node-llama-cpp/win-x64-cuda', '@node-llama-cpp/win-x64-cuda-ext']) {
  try { const [s, t] = await j(`https://registry.npmmirror.com/${p}/latest`); const v = JSON.parse(t); out.push(`${p} ${s} ${v.version} llama.cpp=${v.binariesGithubRelease ?? ''}`) } catch (e) { out.push(`${p} ERR ${e.message}`) }
}
// ModelScope 下载速度（取一个文件前 8 秒）
try {
  const ctrl = new AbortController(); const t0 = Date.now(); let n = 0
  const r = await fetch('https://modelscope.cn/models/Qwen/Qwen3-8B-GGUF/resolve/master/Qwen3-8B-Q4_K_M.gguf', { signal: ctrl.signal })
  setTimeout(() => ctrl.abort(), 8000)
  try { for await (const c of r.body) n += c.length } catch { /* aborted */ }
  out.push(`modelscope speed ${r.status} ${(n / 1e6 / ((Date.now() - t0) / 1000)).toFixed(2)}MB/s`)
} catch (e) { out.push('modelscope speed ERR ' + e.message) }
writeFileSync(new URL('./probe-ms.log', import.meta.url), out.join('\n'))
