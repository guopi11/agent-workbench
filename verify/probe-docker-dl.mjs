// 测各下载源的真实下载速度：每个源最多下 12 秒，记录字节数、速度和错误原因，写到 probe-docker-dl.txt
import { writeFileSync } from 'node:fs'

const sources = [
  ['Docker Desktop 安装包（官方 CDN）', 'https://desktop.docker.com/win/main/amd64/Docker%20Desktop%20Installer.exe'],
  ['Docker Desktop 安装包（docker.com 跳转）', 'https://desktop.docker.com/win/stable/Docker%20Desktop%20Installer.exe'],
  ['WSL 3.0.5 msi（GitHub Release）', 'https://github.com/microsoft/WSL/releases/download/3.0.5/wsl.3.0.5.0.x64.msi'],
  ['WSL2 旧版内核包（微软 Azure Blob）', 'https://wslstorestorage.blob.core.windows.net/wslblob/wsl_update_x64.msi'],
  ['Ubuntu 24.04 WSL rootfs（清华镜像）', 'https://mirrors.tuna.tsinghua.edu.cn/ubuntu-cloud-images/wsl/noble/current/ubuntu-noble-wsl-amd64-wsl.rootfs.tar.gz'],
  ['阿里云镜像大文件', 'https://mirrors.aliyun.com/ubuntu-releases/24.04/ubuntu-24.04.3-live-server-amd64.iso'],
]
const out = []
for (const [name, url] of sources) {
  const t0 = Date.now()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 12000)
  let bytes = 0
  let info = ''
  try {
    const r = await fetch(url, { signal: ctrl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } })
    info = `HTTP ${r.status} 总长 ${r.headers.get('content-length') ? (Number(r.headers.get('content-length')) / 1e6).toFixed(0) + 'MB' : '?'} 最终地址 ${r.url.slice(0, 90)}`
    for await (const c of r.body) { bytes += c.length }
    info += ' （已下完）'
  } catch (e) {
    info += ` ${e.name === 'AbortError' ? '（12 秒到时停止）' : `错误：${e.message} ${e.cause?.code ?? ''} ${e.cause?.message ?? ''}`}`
  }
  clearTimeout(timer)
  const s = (Date.now() - t0) / 1000
  out.push(`${name}\n  ${info}\n  ${(bytes / 1e6).toFixed(1)}MB / ${s.toFixed(1)}s = ${(bytes / 1e6 / s).toFixed(2)} MB/s`)
}
writeFileSync(new URL('./probe-docker-dl.txt', import.meta.url), out.join('\n'))
