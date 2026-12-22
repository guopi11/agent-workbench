/**
 * 媒体地址解析：本站 /media/... → 本地文件；外部 http(s) → 原样交给 FFmpeg / 下载。显式 import，种子脚本可用。
 */
import { existsSync } from 'node:fs'
import { createWriteStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { probe, type ProbeResult } from '../utils/ffmpeg'
import { resolveMediaPath } from '../utils/media'
import { isAllowedExternalUrl, sleep } from './util'

export type MediaSourceRef =
  | { kind: 'local'; url: string; path: string }
  | { kind: 'remote'; url: string; path: string }

/** 解析地址；本地文件不存在、外部地址不合法时返回 null */
export function resolveSource(url: string | null | undefined): MediaSourceRef | null {
  if (!url || typeof url !== 'string') return null
  const u = url.trim()
  const local = resolveMediaPath(u)
  if (local) return existsSync(local) ? { kind: 'local', url: u, path: local } : null
  if (u.startsWith('/media/')) return null
  if (isAllowedExternalUrl(u)) return { kind: 'remote', url: u, path: u }
  return null
}

/** 地址格式是否可接受（不检查文件是否存在）：/media/... 或 http(s) */
export function isAcceptableUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false
  return url.startsWith('/media/') || /^https?:\/\//i.test(url)
}

/** 远程输入参数：超时与断线重连（仅 http 协议生效） */
export function remoteInputArgs(src: MediaSourceRef): string[] {
  if (src.kind !== 'remote') return []
  return ['-rw_timeout', '20000000', '-reconnect', '1', '-reconnect_on_network_error', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5']
}

const probeCache = new Map<string, { at: number; p: Promise<ProbeResult> }>()

/** ffprobe（本地文件按路径 + 10 分钟进程内缓存；远程地址重试 2 次） */
export function probeSource(src: MediaSourceRef): Promise<ProbeResult> {
  const key = src.path
  const hit = probeCache.get(key)
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.p
  const p = (async () => {
    let last: unknown
    for (let i = 0; i < (src.kind === 'remote' ? 3 : 1); i++) {
      try { return await probe(src.path, src.kind === 'remote' ? 20_000 : 30_000) } catch (e) { last = e; if (src.kind === 'remote') await sleep(1000 * (i + 1)) }
    }
    throw last
  })()
  probeCache.set(key, { at: Date.now(), p })
  p.catch(() => probeCache.delete(key))
  if (probeCache.size > 500) probeCache.delete(probeCache.keys().next().value!)
  return p
}

/** 下载远程文件到本地（图片、BGM 用）：30 秒超时，重试 3 次，maxBytes 上限 */
export async function downloadTo(url: string, dest: string, maxBytes = 200 * 1024 * 1024): Promise<void> {
  let last: unknown
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: 'follow' })
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
      const len = Number(res.headers.get('content-length') || 0)
      if (len > maxBytes) throw new Error('文件过大')
      let size = 0
      await pipeline(Readable.fromWeb(res.body as never), async function* (src: AsyncIterable<Buffer>) {
        for await (const c of src) { size += c.length; if (size > maxBytes) throw new Error('文件过大'); yield c }
      }, createWriteStream(dest))
      return
    } catch (e) {
      last = e
      await rm(dest, { force: true }).catch(() => {})
      await sleep(1000 * 2 ** i)
    }
  }
  throw new Error(`下载失败：${url}（${(last as Error)?.message ?? last}）`)
}
