/**
 * 浏览器端探测视频时长 / 宽高（原版 refineSegmentDurations：<video preload=metadata>，单个 5 秒超时，结果按 URL 缓存）。
 */
export interface ProbeResult { duration: number; width: number; height: number }
const cache = new Map<string, Promise<ProbeResult | null>>()

export function probeVideo(url: string, timeoutMs = 5000): Promise<ProbeResult | null> {
  if (!url) return Promise.resolve(null)
  let p = cache.get(url)
  if (!p) {
    p = new Promise(resolve => {
      const v = document.createElement('video')
      v.preload = 'metadata'
      v.muted = true
      const done = (r: ProbeResult | null) => {
        clearTimeout(timer)
        v.removeAttribute('src')
        v.load()
        resolve(r)
      }
      const timer = setTimeout(() => done(null), timeoutMs)
      v.onloadedmetadata = () => done(Number.isFinite(v.duration) && v.duration > 0 ? { duration: v.duration, width: v.videoWidth, height: v.videoHeight } : null)
      v.onerror = () => done(null)
      v.src = url
    })
    cache.set(url, p)
    void p.then(r => { if (!r) cache.delete(url) })
  }
  return p
}
