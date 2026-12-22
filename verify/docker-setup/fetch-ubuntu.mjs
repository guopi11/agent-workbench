// 下载 Ubuntu Base 24.04.5（约 30MB 的最小根文件系统，用来 wsl --import），
// 并用两个不同镜像上的 SHA256SUMS 交叉校验。结果写到 fetch-ubuntu.log
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'

const FILE = 'ubuntu-base-24.04.5-base-amd64.tar.gz'
const PATH = '/ubuntu-cdimage/ubuntu-base/releases/24.04.5/release/'
const MIRRORS = ['https://mirrors.tuna.tsinghua.edu.cn', 'https://repo.huaweicloud.com']
const UA = { 'User-Agent': 'Debian APT-HTTP/1.3 (2.7.14)' }
const log = []
const done = code => { writeFileSync(new URL('./fetch-ubuntu.log', import.meta.url), log.join('\n')); process.exit(code) }

async function get(url) {
  const r = await fetch(url, { headers: UA })
  if (!r.ok) throw new Error(`${url} HTTP ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

try {
  const sums = []
  for (const m of MIRRORS) {
    const text = (await get(m + PATH + 'SHA256SUMS')).toString()
    const line = text.split('\n').find(l => l.trim().endsWith(FILE))
    if (!line) throw new Error(`${m} 的 SHA256SUMS 里没有 ${FILE}`)
    sums.push(line.split(/\s+/)[0])
    log.push(`${m} SHA256SUMS: ${sums.at(-1)}`)
  }
  if (sums[0] !== sums[1]) { log.push('两个镜像的校验值不一致，停止'); done(1) }

  let data = null
  for (const m of MIRRORS) {
    try {
      const t0 = Date.now()
      data = await get(m + PATH + FILE)
      log.push(`从 ${m} 下载 ${(data.length / 1e6).toFixed(1)}MB，${((Date.now() - t0) / 1000).toFixed(1)}s`)
      break
    } catch (e) { log.push(`${m} 下载失败：${e.message}`) }
  }
  if (!data) done(1)
  const actual = createHash('sha256').update(data).digest('hex')
  log.push(`实际 sha256: ${actual}`)
  if (actual !== sums[0]) { log.push('SHA256_MISMATCH'); done(1) }
  writeFileSync(new URL(`./${FILE}`, import.meta.url), data)
  log.push('OK')
  done(0)
} catch (e) {
  log.push(`ERROR ${e.message}`)
  done(1)
}
