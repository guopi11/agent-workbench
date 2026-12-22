// 第四轮：用 APT 的 User-Agent 测 Ubuntu 根文件系统（ubuntu-base / WSL rootfs）在国内镜像的下载速度。结果写到 probe-docker-dl4.txt
import { writeFileSync } from 'node:fs'

const out = []
async function timed(url, ms) {
  const t0 = Date.now()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  let bytes = 0, status = '', text = ''
  try {
    const r = await fetch(url, { signal: ctrl.signal, redirect: 'follow', headers: { 'User-Agent': 'Debian APT-HTTP/1.3 (2.7.14)' } })
    status = `HTTP ${r.status} ${r.headers.get('content-length') ? (Number(r.headers.get('content-length')) / 1e6).toFixed(1) + 'MB' : ''}`
    for await (const c of r.body) { bytes += c.length; if (text.length < 200000) text += Buffer.from(c).toString('latin1') }
  } catch (e) { status += e.name === 'AbortError' ? ' 到时停止' : ` 错误 ${e.cause?.code ?? e.message}` }
  clearTimeout(timer)
  const s = (Date.now() - t0) / 1000
  return { status, text, speed: `${(bytes / 1e6).toFixed(1)}MB/${s.toFixed(1)}s=${(bytes / 1e6 / s).toFixed(2)}MB/s` }
}

// ubuntu-base：先读目录找到当前 24.04.x 文件名
for (const base of ['https://mirrors.tuna.tsinghua.edu.cn/ubuntu-cdimage', 'https://mirrors.cloud.tencent.com/ubuntu-cdimage', 'https://repo.huaweicloud.com/ubuntu-cdimage', 'https://mirrors.ustc.edu.cn/ubuntu-cdimage']) {
  const dir = `${base}/ubuntu-base/releases/24.04/release/`
  const l = await timed(dir, 8000)
  const f = [...l.text.matchAll(/href="(ubuntu-base-24\.04(?:\.\d+)?-base-amd64\.tar\.gz)"/g)].map(x => x[1]).at(-1)
  if (!f) { out.push(`${base} ubuntu-base：目录 ${l.status}，没找到文件`); continue }
  const d = await timed(dir + f, 12000)
  out.push(`${base} ${f}：${d.status} ${d.speed}`)
}
// WSL 专用 rootfs（含 WSL 默认配置）
for (const base of ['https://mirrors.tuna.tsinghua.edu.cn/ubuntu-cloud-images', 'https://mirrors.ustc.edu.cn/ubuntu-cloud-images']) {
  const dir = `${base}/wsl/noble/current/`
  const l = await timed(dir, 8000)
  const f = [...l.text.matchAll(/href="([^"]*amd64[^"]*\.(?:tar\.gz|wsl))"/g)].map(x => x[1])
  out.push(`${base}/wsl/noble/current/：${l.status} 文件 ${f.join(', ') || '无'}`)
  if (f[0]) { const d = await timed(dir + f[0], 12000); out.push(`  ${f[0]}：${d.status} ${d.speed}`) }
}
writeFileSync(new URL('./probe-docker-dl4.txt', import.meta.url), out.join('\n'))
