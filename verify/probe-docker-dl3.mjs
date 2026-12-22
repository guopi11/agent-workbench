// 第三轮：① 通过 Docker Hub 镜像加速拿 ubuntu:24.04 的根文件系统层；② 各 Ubuntu apt 镜像下载 docker.io 包的速度。
// 结果写到 probe-docker-dl3.txt
import { writeFileSync } from 'node:fs'

const out = []
async function timed(url, ms, headers = {}) {
  const t0 = Date.now()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  let bytes = 0, status = '', text = ''
  try {
    const r = await fetch(url, { signal: ctrl.signal, redirect: 'follow', headers: { 'User-Agent': 'Debian APT-HTTP/1.3 (2.7.14)', ...headers } })
    status = `HTTP ${r.status}`
    for await (const c of r.body) { bytes += c.length; if (text.length < 400000) text += Buffer.from(c).toString('latin1') }
  } catch (e) { status += e.name === 'AbortError' ? ' 到时停止' : ` 错误 ${e.cause?.code ?? e.message}` }
  clearTimeout(timer)
  const s = (Date.now() - t0) / 1000
  return { status, bytes, s, text, speed: `${(bytes / 1e6).toFixed(1)}MB/${s.toFixed(1)}s=${(bytes / 1e6 / s).toFixed(2)}MB/s` }
}

// ① registry：manifest list → amd64 manifest → 层
for (const reg of ['https://docker.m.daocloud.io', 'https://docker.1ms.run', 'https://docker.xuanyuan.me']) {
  try {
    const accept = 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.manifest.v1+json'
    let r = await timed(`${reg}/v2/library/ubuntu/manifests/24.04`, 10000, { Accept: accept })
    let j = JSON.parse(r.text)
    if (j.manifests) {
      const m = j.manifests.find(x => x.platform?.architecture === 'amd64' && x.platform?.os === 'linux')
      r = await timed(`${reg}/v2/library/ubuntu/manifests/${m.digest}`, 10000, { Accept: accept })
      j = JSON.parse(r.text)
    }
    const layer = j.layers[0]
    const b = await timed(`${reg}/v2/library/ubuntu/blobs/${layer.digest}`, 15000)
    out.push(`${reg} ubuntu:24.04 层 ${layer.digest.slice(0, 19)} ${(layer.size / 1e6).toFixed(1)}MB：${b.status} ${b.speed}`)
  } catch (e) {
    out.push(`${reg} 失败：${e.message}`)
  }
}

// ② apt 镜像：在 noble universe 的 docker.io 目录里找包再测速
for (const base of ['https://mirrors.aliyun.com/ubuntu', 'https://mirrors.ustc.edu.cn/ubuntu', 'https://mirrors.tuna.tsinghua.edu.cn/ubuntu', 'https://repo.huaweicloud.com/ubuntu', 'https://mirrors.cloud.tencent.com/ubuntu', 'http://archive.ubuntu.com/ubuntu']) {
  const dir = `${base}/pool/universe/d/docker.io-app/`
  const l = await timed(dir, 8000)
  const debs = [...l.text.matchAll(/href="(docker\.io_[^"]+_amd64\.deb)"/g)].map(x => x[1])
  if (!debs.length) { out.push(`${base}：目录 ${l.status}，没找到 docker.io 包`); continue }
  const f = await timed(dir + debs.at(-1), 12000)
  out.push(`${base}：${debs.at(-1)} ${f.status} ${f.speed}`)
}
writeFileSync(new URL('./probe-docker-dl3.txt', import.meta.url), out.join('\n'))
