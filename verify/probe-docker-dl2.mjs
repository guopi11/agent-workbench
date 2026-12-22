// 第二轮测速：Ubuntu WSL 镜像、Docker CE 软件包、NVIDIA 容器工具包、Docker Hub 镜像加速。结果写到 probe-docker-dl2.txt
import { writeFileSync } from 'node:fs'

const files = [
  ['Ubuntu 24.04 WSL rootfs（USTC）', 'https://mirrors.ustc.edu.cn/ubuntu-cloud-images/wsl/noble/current/ubuntu-noble-wsl-amd64-wsl.rootfs.tar.gz'],
  ['Ubuntu 24.04 WSL rootfs（清华）', 'https://mirrors.tuna.tsinghua.edu.cn/ubuntu-cloud-images/wsl/noble/current/ubuntu-noble-wsl-amd64-wsl.rootfs.tar.gz'],
  ['Ubuntu 24.04 WSL rootfs（官方）', 'https://cloud-images.ubuntu.com/wsl/noble/current/ubuntu-noble-wsl-amd64-wsl.rootfs.tar.gz'],
  ['Ubuntu 24.04 .wsl（官方 releases）', 'https://releases.ubuntu.com/noble/ubuntu-24.04.3-wsl-amd64.wsl'],
  ['Ubuntu 22.04 appx（微软 aka.ms）', 'https://aka.ms/wslubuntu2204'],
  ['Docker CE deb（阿里云 https）', 'https://mirrors.aliyun.com/docker-ce/linux/ubuntu/dists/noble/pool/stable/amd64/'],
  ['Docker CE deb（清华）', 'https://mirrors.tuna.tsinghua.edu.cn/docker-ce/linux/ubuntu/dists/noble/pool/stable/amd64/'],
  ['NVIDIA 容器工具包（USTC 镜像）', 'https://mirrors.ustc.edu.cn/libnvidia-container/stable/deb/amd64/'],
  ['NVIDIA 容器工具包（官方）', 'https://nvidia.github.io/libnvidia-container/stable/deb/amd64/Packages'],
]
// Docker Hub 镜像加速：请求 registry v2 接口，401/200 说明可用
const registries = ['https://registry-1.docker.io', 'https://docker.m.daocloud.io', 'https://docker.1ms.run', 'https://docker.xuanyuan.me', 'https://dockerproxy.net', 'https://hub.rat.dev']

async function grab(url, ms, maxBytes = Infinity) {
  const t0 = Date.now()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  let bytes = 0, info = '', body = ''
  try {
    const r = await fetch(url, { signal: ctrl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } })
    const len = r.headers.get('content-length')
    info = `HTTP ${r.status} ${len ? (Number(len) / 1e6).toFixed(0) + 'MB' : ''} → ${r.url.slice(0, 80)}`
    for await (const c of r.body) {
      bytes += c.length
      if (body.length < 20000) body += Buffer.from(c).toString('latin1')
      if (bytes > maxBytes) break
    }
  } catch (e) {
    info += e.name === 'AbortError' ? ' （到时停止）' : ` 错误：${e.cause?.code ?? e.message}`
  }
  clearTimeout(timer)
  const s = (Date.now() - t0) / 1000
  return { info, bytes, s, body }
}

const out = []
for (const [name, url] of files) {
  const r = await grab(url, 10000)
  let extra = ''
  if (url.endsWith('/')) {
    // 目录页：找一个大的 deb 再测速
    const m = [...r.body.matchAll(/href="([^"]+\.deb)"/g)].map(x => x[1]).find(f => /containerd|docker-ce_|nvidia-container-toolkit-base/.test(f))
    if (m) {
      const f = await grab(new URL(m, url).href, 10000)
      extra = `\n  测速文件 ${m}：${f.info}，${(f.bytes / 1e6).toFixed(1)}MB / ${f.s.toFixed(1)}s = ${(f.bytes / 1e6 / f.s).toFixed(2)} MB/s`
    } else extra = '\n  目录里没找到 deb'
  }
  out.push(`${name}\n  ${r.info}\n  ${(r.bytes / 1e6).toFixed(1)}MB / ${r.s.toFixed(1)}s = ${(r.bytes / 1e6 / r.s).toFixed(2)} MB/s${extra}`)
}
out.push('\nDocker Hub 镜像加速（/v2/ 返回 200 或 401 即可用）')
for (const reg of registries) {
  const r = await grab(`${reg}/v2/`, 6000, 1000)
  out.push(`  ${reg}  ${r.info} ${r.s.toFixed(1)}s`)
}
writeFileSync(new URL('./probe-docker-dl2.txt', import.meta.url), out.join('\n'))
