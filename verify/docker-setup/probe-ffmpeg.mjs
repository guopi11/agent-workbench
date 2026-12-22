// 测 FFmpeg Windows 构建的下载源。结果写到 probe-ffmpeg.txt
import { writeFileSync } from 'node:fs'
const out = []
async function head(name, url, ms = 12000) {
  const t0 = Date.now(); const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), ms)
  let bytes = 0, info = ''
  try {
    const r = await fetch(url, { signal: ctrl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } })
    info = `HTTP ${r.status} ${r.headers.get('content-length') ? (Number(r.headers.get('content-length')) / 1e6).toFixed(1) + 'MB' : ''} → ${r.url.slice(0, 110)}`
    const ct = r.headers.get('content-type') ?? ''
    if (/json|text|html/.test(ct)) { const t = await r.text(); bytes = t.length; info += `\n    ${t.slice(0, 600).replace(/\s+/g, ' ')}` }
    else for await (const c of r.body) { bytes += c.length }
  } catch (e) { info += e.name === 'AbortError' ? ' (到时停止)' : ` 错误 ${e.cause?.code ?? e.message}` }
  clearTimeout(timer)
  const s = (Date.now() - t0) / 1000
  out.push(`${name}\n  ${info}\n  ${(bytes / 1e6).toFixed(2)}MB/${s.toFixed(1)}s = ${(bytes / 1e6 / s).toFixed(2)}MB/s`)
}
await head('npmmirror ffmpeg-static binary index', 'https://registry.npmmirror.com/-/binary/ffmpeg-static/')
await head('npmmirror ffmpeg-static b6.1.1 index', 'https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/')
await head('npmmirror ffmpeg-static b6.1.1 win32-x64', 'https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/ffmpeg-win32-x64.gz')
await head('npmmirror ffmpeg-static b6.1.1 ffprobe? (not provided by ffmpeg-static)', 'https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/ffprobe-win32-x64.gz')
await head('npm @ffmpeg-installer/win32-x64 meta', 'https://registry.npmmirror.com/@ffmpeg-installer/win32-x64')
await head('npm ffprobe-static meta', 'https://registry.npmmirror.com/ffprobe-static')
await head('npm @ffprobe-installer/win32-x64 meta', 'https://registry.npmmirror.com/@ffprobe-installer/win32-x64')
await head('gyan.dev essentials (7.x)', 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip')
await head('ModelScope search ffmpeg?', 'https://modelscope.cn/api/v1/models?Name=ffmpeg')
writeFileSync(new URL('./probe-ffmpeg.txt', import.meta.url), out.join('\n'))
