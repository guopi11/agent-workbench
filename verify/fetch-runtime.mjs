// 下载并解压本机运行所需的免安装组件到 agent/.runtime（不写注册表、不需要管理员权限，删除该目录即可还原）
// 用法：node fetch-runtime.mjs   进度写入 .runtime/fetch.log
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync, appendFileSync, writeFileSync, renameSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createGunzip } from 'node:zlib'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const root = new URL('../.runtime/', import.meta.url)
mkdirSync(root, { recursive: true })
const logFile = new URL('fetch.log', root)
appendFileSync(logFile, '')
const log = s => appendFileSync(logFile, `[${new Date().toISOString().slice(11, 19)}] ${s}\n`)

// raw: true 表示不是压缩包，下载完直接放到 dir/file
const items = [
  { name: 'qwen-gguf', url: 'https://modelscope.cn/models/unsloth/Qwen3.5-9B-GGUF/resolve/master/Qwen3.5-9B-Q4_K_M.gguf', dir: 'gguf', raw: true, file: 'Qwen3.5-9B-Q4_K_M.gguf' },
  { name: 'redis', url: 'https://github.com/tporadowski/redis/releases/download/v5.0.14.1/Redis-x64-5.0.14.1.zip', dir: 'redis' },
  { name: 'postgres', url: 'https://get.enterprisedb.com/postgresql/postgresql-17.7-1-windows-x64-binaries.zip', dir: 'postgres' },
  { name: 'ollama', url: 'https://github.com/ollama/ollama/releases/download/v0.40.25/ollama-windows-amd64.zip', dir: 'ollama' },
  // FFmpeg（轻加工渲染、媒体合成、ffprobe）：gyan.dev essentials 构建，约 120MB，含 libfreetype/xfade/gblur/loudnorm 等滤镜。
  // 解压后在 ffmpeg/ffmpeg-<版本>-essentials_build/bin/ 下，路径写入 ffmpeg/paths.json，供 web/.env 的 FFMPEG_PATH / FFPROBE_PATH 使用
  { name: 'ffmpeg', url: 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip', dir: 'ffmpeg' },
  // 备选源（gyan.dev 访问不了时）：npmmirror 上 ffmpeg-static 的 gzip 单文件，下载后解压为 ffmpeg-static/ffmpeg.exe、ffprobe.exe
  { name: 'ffmpeg-static', url: 'https://cdn.npmmirror.com/binaries/ffmpeg-static/b6.1.1/ffmpeg-win32-x64.gz', dir: 'ffmpeg-static', gz: true, file: 'ffmpeg.exe', optional: true },
  { name: 'ffprobe-static', url: 'https://cdn.npmmirror.com/binaries/ffmpeg-static/b6.1.1/ffprobe-win32-x64.gz', dir: 'ffmpeg-static', gz: true, file: 'ffprobe.exe', optional: true }
]

async function download(item) {
  const dest = new URL(`${item.dir}/`, root)
  mkdirSync(dest, { recursive: true })
  const zip = item.raw ? new URL(`${item.file}.part`, dest) : item.gz ? new URL(`${item.name}.gz`, root) : new URL(`${item.name}.zip`, root)
  if (existsSync(new URL(item.raw || item.gz ? item.file : '.done', dest))) { log(`${item.name} 已存在，跳过`); return }
  const MAX = 60
  for (let attempt = 1; attempt <= MAX; attempt++) {
    try {
      const have = existsSync(zip) ? statSync(zip).size : 0
      // 看门狗：20 秒没有收到数据就中止，下一轮用 Range 续传
      const ctrl = new AbortController()
      let idle = setTimeout(() => ctrl.abort(new Error('20 秒无数据')), 20000)
      const kick = () => { clearTimeout(idle); idle = setTimeout(() => ctrl.abort(new Error('20 秒无数据')), 20000) }
      const res = await fetch(item.url, { headers: have ? { Range: `bytes=${have}-` } : {}, redirect: 'follow', signal: ctrl.signal })
      if (res.status === 416) break // 已下载完整
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const resumed = res.status === 206
      const total = Number(res.headers.get('content-length') ?? 0) + (resumed ? have : 0)
      let got = resumed ? have : 0
      let lastPct = -1
      const body = Readable.fromWeb(res.body)
      body.on('data', c => {
        kick()
        got += c.length
        const pct = total ? Math.floor((got / total) * 100) : 0
        if (pct >= lastPct + 5) { lastPct = pct; log(`${item.name} ${pct}% ${(got / 1e6).toFixed(0)}MB/${(total / 1e6).toFixed(0)}MB`) }
      })
      try {
        await pipeline(body, createWriteStream(zip, { flags: resumed ? 'a' : 'w' }))
      } finally {
        clearTimeout(idle)
      }
      break
    } catch (e) {
      log(`${item.name} 第 ${attempt} 次下载失败：${e.message}`)
      if (attempt === MAX) throw e
      await new Promise(r => setTimeout(r, 5000))
    }
  }
  if (item.raw) {
    renameSync(zip, new URL(item.file, dest))
    log(`${item.name} 完成`)
    return
  }
  if (item.gz) {
    // gzip 单文件：解压到 dir/file
    log(`${item.name} 解压中…`)
    await pipeline(createReadStream(zip), createGunzip(), createWriteStream(new URL(`${item.file}.tmp`, dest)))
    renameSync(new URL(`${item.file}.tmp`, dest), new URL(item.file, dest))
    log(`${item.name} 完成`)
    return
  }
  log(`${item.name} 解压中…`)
  execFileSync('tar', ['-xf', zip.pathname.slice(1).replace(/\//g, '\\'), '-C', dest.pathname.slice(1).replace(/\//g, '\\')], { stdio: 'ignore' })
  if (item.name === 'ffmpeg') writeFfmpegPaths(dest)
  writeFileSync(new URL('.done', dest), '')
  log(`${item.name} 完成`)
}

/** gyan 的压缩包里带版本号目录（ffmpeg-7.1.1-essentials_build/bin），找到 bin 并把绝对路径写入 paths.json */
function writeFfmpegPaths(dest) {
  const base = fileURLToPath(dest)
  const sub = readdirSync(base, { withFileTypes: true }).find(e => e.isDirectory() && existsSync(join(base, e.name, 'bin', 'ffmpeg.exe')))
  if (!sub) throw new Error('解压后没有找到 bin/ffmpeg.exe')
  const bin = join(base, sub.name, 'bin')
  const paths = { FFMPEG_PATH: join(bin, 'ffmpeg.exe'), FFPROBE_PATH: join(bin, 'ffprobe.exe') }
  writeFileSync(new URL('paths.json', dest), JSON.stringify(paths, null, 2))
  log(`ffmpeg 路径：${paths.FFMPEG_PATH}`)
}

// 可指定只下载部分组件：node fetch-runtime.mjs redis
const only = process.argv.slice(2)
// 不指定时只下载运行环境（不含模型权重、不含备选源）
const picked = only.length ? items.filter(i => only.includes(i.name)) : items.filter(i => !i.raw && !i.optional)
const results = await Promise.allSettled(picked.map(download))
items.splice(0, items.length, ...picked)
results.forEach((r, i) => log(`${items[i].name}: ${r.status}${r.status === 'rejected' ? ' ' + r.reason?.message : ''}`))
log('ALL_FINISHED')
