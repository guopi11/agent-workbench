/**
 * 轻加工预览播放引擎（lightedit-frontend.md §2.8、§9.2：主播放器状态机重写成独立模块）。
 *
 * 结构：两个 <video> 双缓冲（A / B），当前片段在 active 槽里播，下一段在另一槽预加载并 seek 好；
 * 段末直接交换两槽（不在主播放器上 load，画面不断）。rAF 循环按 active 视频的 currentTime 推算全局时间。
 * 转场（TRANSITION_TIMELINE = 非交叠、以切点为中心）：切点前 d/2 起右段在另一槽开始播（静音到切点），
 * 左段越过 endTime 继续播到切点后 d/2，期间 WebGL 画布按 progress 混合两路画面；切点处时钟切到右段。
 *
 * 原版注释记录的竞态坑在这里按设计规避（每条都是验收用例，见 s2-report.md）：
 *  1. load() 补发的 pause / 文件尾 ended 不是用户暂停 → 播放意图只存在 store.playing，元素事件不改意图；
 *  2. loadedmetadata 回调过期 → 每次装载带槽位代次号，过期回调直接丢弃；
 *  3. 换源加载期间用户按了暂停 → 加载完成后先看意图再 play()；
 *  4. endTime 比文件实际时长略大 → 段末判断用 video.ended || currentTime ≥ endTime − 0.05；
 *  5. 播到末尾再点播放 → 从头播；全局时间钳到总时长；
 *  6. 段末下一段还没就绪 → 停在最后一帧等（最多 15 秒，角标「正在加载下一段…」），超时硬切；
 *  7. 等待期间视频轨被改 → 放弃等待，按新时间线重新定位；
 *  8. 播放键以「意图 + 元素真实状态」自愈：意图是播但元素停着（且已就绪）就补一次 play()。
 */
import { onBeforeUnmount, reactive, ref, watch } from 'vue'
import type { Ref } from 'vue'
import type { BgmClip, VideoSegment } from '#shared/lightedit'
import type { EditorStore } from './useEditorStore'
import { getLinearFadeGain, toElementVolume } from '~/utils/light-edit/volume-db'
import { createPreviewAudioBoost, getPreviewBoostFactor } from '~/utils/light-edit/preview-audio-boost'
import { VolcTransitionRenderer } from '~/utils/light-edit/volc-transition-renderer'
import { getAudioClipVisibleWidth } from '~/utils/light-edit/audio-layout'
import { locateSegment, pctToSec } from '~/utils/light-edit/editor-model'

const END_EPS = 0.05
const HOLD_MAX_MS = 15000
const LOAD_TIMEOUT_MS = 8000
const AUDIO_DRIFT = 0.3

interface Slot { segId: number | null; url: string; ready: boolean; token: number; seekTo: number }

export interface MaterialPreview { key: string; urls: string[]; index: number; start: number; end: number }

export function createPlaybackEngine(store: EditorStore, els: { a: Ref<HTMLVideoElement | null>; b: Ref<HTMLVideoElement | null>; canvas: Ref<HTMLCanvasElement | null>; preview: Ref<HTMLVideoElement | null> }) {
  const slots: [Slot, Slot] = [
    { segId: null, url: '', ready: false, token: 0, seekTo: 0 },
    { segId: null, url: '', ready: false, token: 0, seekTo: 0 }
  ]
  const view = reactive({
    active: 0 as 0 | 1,
    /** 当前片段下标 */
    index: 0,
    loading: false,
    holding: false,
    transition: null as null | { type: string; progress: number; name: string },
    /** WebGL 不可用时退化为 CSS 交叉淡化 */
    cssFade: null as null | number,
    aspect: 9 / 16,
    fullscreen: false
  })
  const materialPreview = ref<MaterialPreview | null>(null)
  const previewState = reactive({ playing: false, time: 0, duration: 0 })
  let raf = 0
  let holdSince = 0
  /** 转场中：左段在 from 槽继续播，右段已是 active */
  let transitionFrom: { slot: 0 | 1; rightIndex: number; cut: number; d: number } | null = null
  /** 右段预加载在 to 槽、等到 startAt 再开始播（右段入点小于 d/2 时补帧） */
  let pendingRight: { slot: 0 | 1; index: number; startAt: number } | null = null
  let renderer: VolcTransitionRenderer | null = null
  const boost = createPreviewAudioBoost()
  const audios = new Map<string, HTMLAudioElement>()

  const el = (slot: 0 | 1) => (slot === 0 ? els.a.value : els.b.value)
  const other = (slot: 0 | 1): 0 | 1 => (slot === 0 ? 1 : 0)
  const segs = () => store.segments.value
  const urlOf = (seg: VideoSegment) => seg.previewUrl || seg.videoUrl

  // ---------------------------------------------------------------- 装载

  /** 把片段装进槽并 seek 到 time；返回是否就绪（过期 / 超时返回 false） */
  function loadInto(slot: 0 | 1, seg: VideoSegment, time: number): Promise<boolean> {
    const v = el(slot)
    const s = slots[slot]
    if (!v) return Promise.resolve(false)
    s.token += 1
    const token = s.token
    s.segId = seg.id
    s.seekTo = time
    const url = urlOf(seg)
    return new Promise(resolve => {
      let done = false
      const finish = (ok: boolean) => {
        if (done) return
        done = true
        clearTimeout(timer)
        v.removeEventListener('loadedmetadata', onMeta)
        v.removeEventListener('seeked', onSeeked)
        v.removeEventListener('error', onError)
        if (token !== s.token) return resolve(false) // 已被更新的装载取代
        s.ready = ok
        resolve(ok)
      }
      const onSeeked = () => { if (token === s.token && v.readyState >= 2) finish(true); else if (token === s.token) v.addEventListener('canplay', () => finish(token === s.token), { once: true }) }
      const onMeta = () => {
        if (token !== s.token) return finish(false)
        if (Number.isFinite(v.duration) && v.duration > 0) {
          store.refineDuration(seg.videoUrl, v.duration, v.videoWidth ? { w: v.videoWidth, h: v.videoHeight } : undefined)
          if (slot === view.active && v.videoWidth) view.aspect = v.videoWidth / v.videoHeight
        }
        seekEl(v, time)
      }
      const onError = () => finish(false)
      const timer = setTimeout(() => finish(v.readyState >= 2), LOAD_TIMEOUT_MS)
      s.ready = false
      v.addEventListener('seeked', onSeeked)
      v.addEventListener('error', onError)
      if (!isSameUrl(s.url, url) || v.readyState === 0) {
        s.url = url
        v.addEventListener('loadedmetadata', onMeta)
        v.src = url
        v.load()
      } else {
        onMeta()
      }
    })
  }
  function seekEl(v: HTMLVideoElement, time: number) {
    const target = Math.max(0, Number.isFinite(v.duration) ? Math.min(time, v.duration - 0.01) : time)
    if (Math.abs(v.currentTime - target) < 0.001 && v.readyState >= 2) v.dispatchEvent(new Event('seeked'))
    else v.currentTime = target
  }
  function isSameUrl(a: string, b: string) {
    if (!a || !b) return false
    try { return new URL(a, location.href).href === new URL(b, location.href).href } catch { return a === b }
  }

  function transitionAt(rightIndex: number) {
    const right = segs()[rightIndex]
    if (!right) return null
    const b = store.boundaries.value.find(x => x.id === right.id)
    return b?.transition ?? null
  }

  /** 让另一槽预加载 index 段（有转场时 seek 到入点前 d/2） */
  function preloadNext(fromIndex: number) {
    const next = segs()[fromIndex + 1]
    const slot = other(view.active)
    if (!next) return
    if (transitionFrom) return // 转场中另一槽还在放左段
    const t = transitionAt(fromIndex + 1)
    const at = t ? Math.max(0, next.startTime - t.duration / 2) : next.startTime
    const s = slots[slot]
    if (s.segId === next.id && Math.abs(s.seekTo - at) < 0.01 && (s.ready || s.token)) {
      if (s.ready) return
    }
    el(slot)?.pause()
    void loadInto(slot, next, at)
  }

  // ---------------------------------------------------------------- 定位 / 播放

  let seekToken = 0
  /** 跳到时间线 t 秒；播放中继续播、暂停时保持暂停 */
  async function seek(t: number) {
    const list = segs()
    const T = store.total.value
    stopTransition()
    pendingRight = null
    view.holding = false
    const time = Math.max(0, Math.min(T, t))
    store.playhead.value = time
    const loc = locateSegment(list, time)
    if (!loc) return
    const seg = list[loc.index]!
    view.index = loc.index
    const my = ++seekToken
    const active = view.active
    const s = slots[active]
    const target = seg.startTime + loc.local
    // 另一槽已经预加载了这一段：直接交换
    const o = other(active)
    if (slots[o].segId === seg.id && slots[o].ready && Math.abs((el(o)?.currentTime ?? -1) - target) < 0.05) {
      swapTo(o)
    } else if (s.segId === seg.id && isSameUrl(s.url, urlOf(seg)) && el(active) && el(active)!.readyState >= 1) {
      view.loading = true
      s.token += 1
      const v = el(active)!
      await new Promise<void>(resolve => {
        const tk = s.token
        const done = () => { v.removeEventListener('seeked', done); resolve() }
        v.addEventListener('seeked', done)
        setTimeout(done, 1500)
        seekEl(v, target)
        if (tk !== s.token) resolve()
      })
      s.ready = true
    } else {
      view.loading = true
      el(active)?.pause()
      await loadInto(active, seg, target)
    }
    if (my !== seekToken) return
    view.loading = false
    applyVideoAudio()
    syncAudio(true)
    if (store.playing.value) startElement(el(view.active))
    preloadNext(view.index)
  }

  function swapTo(slot: 0 | 1) {
    const prev = view.active
    view.active = slot
    const v = el(slot)
    if (v?.videoWidth) view.aspect = v.videoWidth / v.videoHeight
    if (prev !== slot) el(prev)?.pause()
  }

  function startElement(v: HTMLVideoElement | null) {
    if (!v) return
    boost.resume()
    v.play().catch((e: unknown) => {
      // 换源打断（AbortError）不是失败；自动播放策略拦截时静音重试一次
      if (e instanceof DOMException && e.name === 'NotAllowedError') {
        v.muted = true
        v.play().catch(() => {})
      }
    })
  }

  function play() {
    if (materialPreview.value) closeMaterialPreview()
    const T = store.total.value
    if (T <= 0) return
    // 播到末尾再点播放：从头开始
    if (store.playhead.value >= T - END_EPS) {
      store.playing.value = true
      void seek(0)
      startLoop()
      return
    }
    store.playing.value = true
    startLoop()
    const v = el(view.active)
    const seg = segs()[view.index]
    if (!seg || slots[view.active].segId !== seg.id) {
      void seek(store.playhead.value)
      return
    }
    if (!view.loading && !view.holding) startElement(v)
    syncAudio(true)
  }
  function pause() {
    store.playing.value = false
    el(0)?.pause()
    el(1)?.pause()
    pauseAllAudio()
    view.holding = false
    stopTransition()
    pendingRight = null
    stopLoop()
  }
  function toggle() {
    if (materialPreview.value) return toggleMaterialPreview()
    if (store.playing.value) pause()
    else play()
  }

  function startLoop() {
    if (!raf) raf = requestAnimationFrame(tick)
  }
  function stopLoop() {
    if (raf) cancelAnimationFrame(raf)
    raf = 0
  }

  // ---------------------------------------------------------------- 每帧

  function tick() {
    raf = 0
    if (!store.playing.value) return
    raf = requestAnimationFrame(tick)
    const list = segs()
    const T = store.total.value
    if (!list.length || T <= 0) return pause()
    if (view.index >= list.length) view.index = list.length - 1
    const seg = list[view.index]!
    const offset = store.offsets.value[view.index] ?? 0
    const v = el(view.active)
    if (!v || view.loading) return
    // 视频轨被改（删段 / 插段）：槽里的片段已不是当前下标的片段 → 按当前时间重新定位
    if (slots[view.active].segId !== seg.id && !transitionFrom) {
      void seek(store.playhead.value)
      return
    }
    if (view.holding) return tickHold(seg)

    // 自愈：意图是播、元素就绪却停着
    if (v.paused && v.readyState >= 2 && !v.ended && v.currentTime < seg.endTime - END_EPS) startElement(v)

    const local = Math.max(0, v.currentTime - seg.startTime)
    const now = Math.min(T, offset + Math.min(local, seg.duration + (transitionFrom ? 10 : 0)))
    store.playhead.value = now
    applyVideoAudio()
    syncAudio(false)
    if (updateTransition(now)) return

    const cut = offset + seg.duration
    const finished = v.ended || v.currentTime >= seg.endTime - END_EPS
    if (!finished && now < cut - 0.001) return
    // 到段末
    if (view.index >= list.length - 1) {
      store.playhead.value = T
      pause()
      return
    }
    const next = list[view.index + 1]!
    const o = other(view.active)
    if (slots[o].segId === next.id && slots[o].ready) {
      advanceTo(view.index + 1, o)
    } else {
      // 下一段还没就绪：停在最后一帧等
      v.pause()
      view.holding = true
      holdSince = performance.now()
      preloadNext(view.index)
    }
  }

  function advanceTo(index: number, slot: 0 | 1) {
    view.index = index
    swapTo(slot)
    const v = el(slot)
    const seg = segs()[index]
    if (v && seg && Math.abs(v.currentTime - seg.startTime) > 0.1 && !transitionFrom) seekEl(v, seg.startTime)
    if (store.playing.value) startElement(v)
    preloadNext(index)
  }

  function tickHold(seg: VideoSegment) {
    const next = segs()[view.index + 1]
    if (!next) { view.holding = false; return }
    const o = other(view.active)
    if (slots[o].segId === next.id && slots[o].ready) {
      view.holding = false
      advanceTo(view.index + 1, o)
      return
    }
    if (slots[o].segId !== next.id) preloadNext(view.index)
    if (performance.now() - holdSince > HOLD_MAX_MS) {
      // 等太久：退回硬切
      view.holding = false
      void seek((store.offsets.value[view.index] ?? 0) + seg.duration + 0.001)
    }
  }

  // ---------------------------------------------------------------- 转场

  function ensureRenderer() {
    const c = els.canvas.value
    if (!c) return null
    if (!renderer) renderer = new VolcTransitionRenderer(c)
    return renderer.available ? renderer : null
  }
  function stopTransition() {
    if (transitionFrom) {
      el(transitionFrom.slot)?.pause()
      transitionFrom = null
    }
    view.transition = null
    view.cssFade = null
  }

  /** 内联转场：返回 true 表示本帧由转场接管（不走段末逻辑） */
  function updateTransition(now: number): boolean {
    const list = segs()
    // 后半段：左段在 from 槽继续播，active 已是右段
    if (transitionFrom) {
      const { slot, cut, d } = transitionFrom
      const p = (now - (cut - d / 2)) / d
      if (p >= 1 || now < cut - 0.001) {
        stopTransition()
        preloadNext(view.index)
        return false
      }
      drawTransition(el(slot), el(view.active), p)
      return false
    }
    const nextIndex = view.index + 1
    const t = transitionAt(nextIndex)
    if (!t) return false
    const seg = list[view.index]!
    const next = list[nextIndex]!
    const cut = (store.offsets.value[view.index] ?? 0) + seg.duration
    const d = t.duration
    const windowStart = cut - d / 2
    if (now < windowStart) return false
    const o = other(view.active)
    const toEl = el(o)
    const ready = slots[o].segId === next.id && slots[o].ready
    if (!ready) return false // 素材未就绪不等待，照常硬切
    // 右段入点小于 d/2：先停在首帧（补帧），到 cut - startTime 时开始播
    const startAt = cut - Math.min(d / 2, next.startTime)
    if (toEl && toEl.paused && now >= startAt) {
      toEl.muted = true
      startElement(toEl)
    }
    const p = (now - windowStart) / d
    drawTransition(el(view.active), toEl, p)
    if (now >= cut - 0.001) {
      // 切点：时钟切到右段，左段继续当 from 播完后半段
      transitionFrom = { slot: view.active, rightIndex: nextIndex, cut, d }
      const leftEl = el(view.active)
      if (leftEl) leftEl.muted = true
      view.index = nextIndex
      view.active = o
      if (toEl) {
        // 对齐：右段此刻应在入点
        if (Math.abs(toEl.currentTime - next.startTime) > 0.15) seekEl(toEl, next.startTime)
        if (toEl.paused) startElement(toEl)
      }
      applyVideoAudio()
    }
    return true
  }

  function drawTransition(from: HTMLVideoElement | null, to: HTMLVideoElement | null, progress: number) {
    const right = segs()[transitionFrom ? view.index : view.index + 1]
    const b = right ? store.boundaries.value.find(x => x.id === right.id) : null
    const type = b?.transition?.type
    if (!from || !to || !type) return
    const r = ensureRenderer()
    const ok = r ? r.render({ from, to, type, progress }) : false
    view.transition = { type, progress, name: type }
    view.cssFade = ok ? null : progress
  }

  /** 专门预览：从切点前 d/2 + 1 秒播到切点后 d/2 + 1 秒，之后接着往下播 */
  function previewTransition(rightSegId: number) {
    const b = store.boundaries.value.find(x => x.id === rightSegId)
    if (!b) return
    const d = b.transition?.duration ?? 0.5
    const start = Math.max(0, b.time - d / 2 - 1)
    store.playing.value = true
    void seek(start).then(() => startLoop())
  }

  // ---------------------------------------------------------------- 音频

  function previewVolume(percent: number, gain = 1) {
    return toElementVolume(Math.min(100, percent), gain)
  }

  /** 视频原声：片段音量 × 淡入淡出；放大部分走 Web Audio（同源 /media 地址都可读） */
  function applyVideoAudio() {
    const list = segs()
    const seg = list[view.index]
    const v = el(view.active)
    if (!seg || !v) return
    const local = Math.max(0, v.currentTime - seg.startTime)
    const gain = getLinearFadeGain({ fadeInSec: seg.fadeInSec ?? 0, fadeOutSec: seg.fadeOutSec ?? 0, durationSec: seg.duration, progressSec: local })
    v.muted = Boolean(seg.muted) || store.ui.muteVideo || seg.volume <= 0
    v.volume = previewVolume(seg.volume, gain)
    const factor = getPreviewBoostFactor(seg.volume)
    if (factor > 1 && boost.supported && !boost.isRouted(v)) boost.route(v)
    boost.setBoost(v, factor)
    const o = el(other(view.active))
    if (o && !transitionFrom) o.muted = true
  }

  function getAudio(clip: BgmClip) {
    let a = audios.get(clip.id)
    if (a && a.dataset.src !== clip.audioUrl) {
      a.pause()
      audios.delete(clip.id)
      a = undefined
    }
    if (!a) {
      a = new Audio()
      a.preload = 'auto'
      a.dataset.src = clip.audioUrl
      a.src = clip.audioUrl
      audios.set(clip.id, a)
    }
    return a
  }

  /** BGM / 人声按播放头同步（偏差 > 0.3 秒才 seek）；淡入淡出按实际导出时长算 */
  function syncAudio(force: boolean) {
    const T = store.total.value
    const t = store.playhead.value
    const c = store.content.value
    const alive = new Set<string>()
    const handle = (clip: BgmClip, muted: boolean) => {
      alive.add(clip.id)
      const s = pctToSec(clip.startPercent, T)
      const visible = pctToSec(getAudioClipVisibleWidth(clip), T)
      const a = getAudio(clip)
      const inRange = t >= s && t < s + visible
      if (!inRange || !store.playing.value || view.loading || view.holding) {
        if (!a.paused) a.pause()
        if (inRange && force) a.currentTime = (clip.sourceOffset ?? 0) + (t - s)
        return
      }
      const want = (clip.sourceOffset ?? 0) + (t - s)
      const gain = getLinearFadeGain({ fadeInSec: clip.fadeInSec ?? 0, fadeOutSec: clip.fadeOutSec ?? 0, durationSec: visible, progressSec: t - s })
      a.muted = muted
      a.volume = previewVolume(clip.volume, gain)
      const factor = getPreviewBoostFactor(clip.volume)
      if (factor > 1 && boost.supported && !boost.isRouted(a)) boost.route(a)
      boost.setBoost(a, factor)
      if (force || Math.abs(a.currentTime - want) > AUDIO_DRIFT) {
        try { a.currentTime = want } catch { /* 元数据未就绪 */ }
      }
      if (a.paused) a.play().catch(() => {})
    }
    c.bgmClips.forEach(clip => handle(clip, store.ui.muteBgm))
    c.vocalsClips.forEach(clip => handle(clip, store.ui.muteVocals))
    for (const [id, a] of audios) {
      if (!alive.has(id)) {
        a.pause()
        audios.delete(id)
      }
    }
  }
  function pauseAllAudio() {
    audios.forEach(a => a.pause())
  }

  // ---------------------------------------------------------------- 素材预览浮层（不影响时间线）

  function openMaterialPreview(p: MaterialPreview) {
    pause()
    materialPreview.value = p
    previewState.playing = false
    requestAnimationFrame(() => loadPreviewItem(true))
  }
  function loadPreviewItem(autoplay: boolean) {
    const p = materialPreview.value
    const v = els.preview.value
    if (!p || !v) return
    const url = p.urls[p.index]
    if (!url) return
    v.src = url
    v.onloadedmetadata = () => {
      v.currentTime = p.index === 0 ? p.start : 0
      previewState.duration = v.duration
      if (autoplay) v.play().then(() => { previewState.playing = true }).catch(() => {})
    }
    v.ontimeupdate = () => {
      previewState.time = v.currentTime
      // 播到区间终点停住；正片按集连播
      const end = p.end > 0 && p.index === p.urls.length - 1 ? p.end : 0
      if (end > 0 && v.currentTime >= end) {
        v.pause()
        previewState.playing = false
      }
    }
    v.onended = () => {
      if (p.index < p.urls.length - 1) {
        p.index += 1
        loadPreviewItem(true)
      } else previewState.playing = false
    }
  }
  function toggleMaterialPreview() {
    const v = els.preview.value
    if (!v) return
    if (v.paused) v.play().then(() => { previewState.playing = true }).catch(() => {})
    else { v.pause(); previewState.playing = false }
  }
  function closeMaterialPreview() {
    const v = els.preview.value
    v?.pause()
    materialPreview.value = null
    previewState.playing = false
  }

  // ---------------------------------------------------------------- 视频轨变化 / 静音

  // 视频轨被改：当前播放的片段可能换位置或被删 → 暂停时重新定位画面；播放中由 tick 自己发现
  watch(() => store.segments.value.map(s => `${s.id}:${s.startTime}:${s.endTime}:${s.videoUrl}`).join('|'), () => {
    if (!store.segments.value.length) return
    if (store.playing.value) return
    void seek(Math.min(store.playhead.value, store.total.value))
  })
  watch(() => [store.ui.muteVideo, store.ui.muteBgm, store.ui.muteVocals], () => { applyVideoAudio(); syncAudio(false) })

  function stepFrame(dir: 1 | -1) {
    const T = store.total.value
    const step = Math.min(1, Math.max(1 / 30, T * 0.01))
    const frameZoom = store.ui.pxPerSec >= 60
    pause()
    void seek(store.playhead.value + dir * (frameZoom ? 2 / 30 : step))
  }

  function dispose() {
    stopLoop()
    el(0)?.pause()
    el(1)?.pause()
    audios.forEach(a => { a.pause(); a.removeAttribute('src') })
    audios.clear()
    renderer?.dispose()
    renderer = null
    boost.dispose()
  }
  onBeforeUnmount(dispose)

  return { view, materialPreview, previewState, seek, play, pause, toggle, previewTransition, openMaterialPreview, closeMaterialPreview, toggleMaterialPreview, stepFrame, dispose }
}

export type PlaybackEngine = ReturnType<typeof createPlaybackEngine>
