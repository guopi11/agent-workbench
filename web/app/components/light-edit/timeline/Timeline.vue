<script setup lang="ts">
/**
 * 时间线（lightedit-frontend.md §1.7、§2.2）：工具栏 + 刻度尺 + 轨道（特效 / 视频 / BGM / 人声 / 多行文字 / 图片）。
 * 交互：点选 / Ctrl 多选 / 框选、拖动排序（视频）、左右拉裁剪、分割模式、播放头拖动、悬停线、Ctrl+滚轮缩放、
 * 接缝转场按钮、右键菜单、从素材面板拖入（落在接缝插入）。
 */
import { NButton, NDropdown, NSlider, NTooltip } from 'naive-ui'
import type { BgmClip, ImageClip, MosaicClip, TextClip, VideoSegment } from '#shared/lightedit'
import { LIGHTEDIT_LIMITS } from '#shared/lightedit'
import { useEditor } from '~/composables/light-edit/useEditorStore'
import type { TrackKind } from '~/composables/light-edit/useEditorStore'
import type { PlaybackEngine } from '~/composables/light-edit/usePlaybackEngine'
import { pctToSec, secToPct } from '~/utils/light-edit/editor-model'
import { AUDIO_EPS, getAudioClipVisibleWidth } from '~/utils/light-edit/audio-layout'
import { TEXT_ROW_HEIGHT, findNearestFreeTextRow, textRowCount, compactTextRows } from '~/utils/light-edit/text-rows'
import { clampTextAnimation } from '~/utils/light-edit/text-animation'
import { buildRulerTicks, clampZoom, formatTimeFrames, formatTimeMs, sliderFromZoom, zoomFromSlider } from '~/utils/light-edit/timeline-ruler'
import { dbFromPercent, formatDb } from '~/utils/light-edit/volume-db'

const props = defineProps<{ engine: PlaybackEngine }>()
const emit = defineEmits<{
  dropMaterial: [index: number]
  separate: [segId: number]
  openTransition: [rightSegId: number]
}>()
const store = useEditor()
const c = computed(() => store.content.value)
const T = computed(() => store.total.value)
const pps = computed(() => store.ui.pxPerSec)
const LABEL_W = 72

const scroller = ref<HTMLElement | null>(null)
const viewW = ref(800)
const scrollLeft = ref(0)
const contentPx = computed(() => Math.max(viewW.value - LABEL_W, T.value * pps.value + 160))
const xOf = (sec: number) => sec * pps.value
const pctX = (p: number) => xOf(pctToSec(p, T.value))
let ro: ResizeObserver | null = null
onMounted(() => {
  ro = new ResizeObserver(() => { viewW.value = scroller.value?.clientWidth ?? 800 })
  if (scroller.value) ro.observe(scroller.value)
})
onBeforeUnmount(() => ro?.disconnect())
function onScroll() { scrollLeft.value = scroller.value?.scrollLeft ?? 0 }
const ticks = computed(() => buildRulerTicks(pps.value, T.value, scrollLeft.value, scrollLeft.value + viewW.value))

/** 指针 → 时间线秒数 */
function timeAt(clientX: number) {
  const el = scroller.value
  if (!el) return 0
  const rect = el.getBoundingClientRect()
  const x = clientX - rect.left - LABEL_W + el.scrollLeft
  return Math.max(0, Math.min(T.value, x / pps.value))
}

// ---------------------------------------------------------------- 缩放
const zoomSlider = computed({ get: () => sliderFromZoom(pps.value), set: v => setZoom(zoomFromSlider(v)) })
function setZoom(next: number) {
  const el = scroller.value
  const prev = pps.value
  const z = clampZoom(next)
  if (!el) { store.ui.pxPerSec = z; return }
  // 锚点：播放头在可见区则以播放头为中心，否则以可见区左边缘
  const phX = store.playhead.value * prev
  const visible = phX >= el.scrollLeft && phX <= el.scrollLeft + el.clientWidth - LABEL_W
  const anchorSec = visible ? store.playhead.value : el.scrollLeft / prev
  const anchorOffset = visible ? phX - el.scrollLeft : 0
  store.ui.pxPerSec = z
  nextTick(() => { el.scrollLeft = Math.max(0, anchorSec * z - anchorOffset) })
}
function onWheel(e: WheelEvent) {
  if (!e.ctrlKey && !e.metaKey) return
  e.preventDefault()
  setZoom(pps.value * (e.deltaY < 0 ? 1.1 : 1 / 1.1))
}

// 播放跟随：播放头越过可见区右边缘时翻一屏
watch(() => store.playhead.value, t => {
  const el = scroller.value
  if (!el || !store.playing.value) return
  const x = t * pps.value
  const w = el.clientWidth - LABEL_W
  if (x > el.scrollLeft + w - 20 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 40)
})

// ---------------------------------------------------------------- 悬停线 / 分割线
const hoverSec = ref<number | null>(null)
let splitSeekTimer = 0
function onMove(e: PointerEvent) {
  hoverSec.value = timeAt(e.clientX)
  if (store.ui.splitMode && !store.playing.value && performance.now() - splitSeekTimer > 100) {
    // 分割模式逐帧预览分割线所在帧（按 30fps 去重）
    splitSeekTimer = performance.now()
    const t = Math.round(hoverSec.value * 30) / 30
    void props.engine.seek(t)
  }
}
function onLeave() { hoverSec.value = null }

// ---------------------------------------------------------------- 点空白定位 / 框选
const marquee = ref<null | { x0: number; y0: number; x1: number; y1: number }>(null)
function onLanePointerDown(e: PointerEvent) {
  if (e.button !== 0) return
  const target = e.target as HTMLElement
  if (target.closest('.clip, .seam, .ph-handle')) return
  const el = scroller.value!
  const rect = el.getBoundingClientRect()
  const sx = e.clientX
  const sy = e.clientY
  const additive = e.ctrlKey || e.metaKey
  let started = false
  const move = (ev: PointerEvent) => {
    if (!started && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return
    started = true
    marquee.value = { x0: sx - rect.left + el.scrollLeft, y0: sy - rect.top + el.scrollTop, x1: ev.clientX - rect.left + el.scrollLeft, y1: ev.clientY - rect.top + el.scrollTop }
  }
  const up = (ev: PointerEvent) => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    if (started && marquee.value) {
      applyMarquee(additive)
      marquee.value = null
      return
    }
    // 点击定位：暂停时只定位，播放中从新位置继续；同时清空选中
    store.clearSelection()
    void props.engine.seek(timeAt(ev.clientX))
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}
/** 框选只认视频 / BGM / 文字；Ctrl 取并集，否则替换 */
function applyMarquee(additive: boolean) {
  const m = marquee.value!
  const el = scroller.value!
  const box = { l: Math.min(m.x0, m.x1), r: Math.max(m.x0, m.x1), t: Math.min(m.y0, m.y1), b: Math.max(m.y0, m.y1) }
  const base = el.getBoundingClientRect()
  const hit = (node: Element) => {
    const r = node.getBoundingClientRect()
    const l = r.left - base.left + el.scrollLeft
    const t = r.top - base.top + el.scrollTop
    return l < box.r && l + r.width > box.l && t < box.b && t + r.height > box.t
  }
  const pick = (sel: string) => [...el.querySelectorAll(sel)].filter(hit).map(n => (n as HTMLElement).dataset.id!)
  const video = pick('.clip.video').map(Number)
  const bgm = pick('.clip.bgm')
  const text = pick('.clip.text')
  if (!additive) store.clearSelection()
  store.selection.video = [...new Set([...(additive ? store.selection.video : []), ...video])]
  store.selection.bgm = [...new Set([...(additive ? store.selection.bgm : []), ...bgm])]
  store.selection.text = [...new Set([...(additive ? store.selection.text : []), ...text])]
}

// ---------------------------------------------------------------- 播放头拖动
function onPlayheadDown(e: PointerEvent) {
  e.stopPropagation()
  const wasPlaying = store.playing.value
  props.engine.pause()
  const move = (ev: PointerEvent) => { store.playhead.value = timeAt(ev.clientX) }
  const up = (ev: PointerEvent) => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    void props.engine.seek(timeAt(ev.clientX)).then(() => { if (wasPlaying) props.engine.play() })
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

// ---------------------------------------------------------------- 片段交互
function selected(kind: TrackKind, id: string | number) {
  const s = store.selection
  return kind === 'video' ? s.video.includes(id as number) : kind === 'bgm' ? s.bgm.includes(id as string) : kind === 'vocals' ? s.vocals.includes(id as string) : kind === 'text' ? s.text.includes(id as string) : kind === 'image' ? s.image === id : s.mosaic === id
}

/** 视频片段拖动排序（阈值 5px，按片段中点决定目标位置；多选整批移动） */
const videoDrag = ref<null | { ids: number[]; dx: number; target: number }>(null)
function onVideoDown(seg: VideoSegment, e: PointerEvent) {
  if (e.button !== 0) return
  e.stopPropagation()
  if (store.ui.splitMode) {
    store.splitAt('video', seg.id, timeAt(e.clientX))
    return
  }
  const additive = e.ctrlKey || e.metaKey
  const sx = e.clientX
  let started = false
  const ids = selected('video', seg.id) && store.selection.video.length > 1 ? [...store.selection.video] : [seg.id]
  const move = (ev: PointerEvent) => {
    if (!started && Math.abs(ev.clientX - sx) < 5) return
    started = true
    const dx = ev.clientX - sx
    const list = store.segments.value
    const idx = list.findIndex(s => s.id === seg.id)
    const center = (store.offsets.value[idx] ?? 0) * pps.value + (seg.duration * pps.value) / 2 + dx
    // 目标位置：中点越过哪个未选片段的中点
    let target = 0
    list.forEach((s, i) => {
      const mid = ((store.offsets.value[i] ?? 0) + s.duration / 2) * pps.value
      if (!ids.includes(s.id) && center > mid) target = i + 1
    })
    videoDrag.value = { ids, dx, target }
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    const d = videoDrag.value
    videoDrag.value = null
    if (!started) {
      store.select('video', seg.id, additive)
      return
    }
    if (d) {
      // 拖完回到正在播放的片段的同一位置
      const playingSeg = store.segments.value.find((s, i) => store.playhead.value >= (store.offsets.value[i] ?? 0) && store.playhead.value < (store.offsets.value[i] ?? 0) + s.duration)
      const local = playingSeg ? store.playhead.value - (store.offsets.value[store.segments.value.indexOf(playingSeg)] ?? 0) : 0
      if (store.moveSegments(d.ids, d.target) && playingSeg) {
        const ni = store.segments.value.findIndex(s => s.id === playingSeg.id)
        if (ni >= 0) store.playhead.value = (store.offsets.value[ni] ?? 0) + local
      }
    }
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}
function videoStyle(seg: VideoSegment, i: number) {
  const d = videoDrag.value
  const left = xOf(store.offsets.value[i] ?? 0)
  return { left: `${left}px`, width: `${Math.max(4, xOf(seg.duration) - 2)}px`, transform: d?.ids.includes(seg.id) ? `translateX(${d.dx}px)` : undefined, zIndex: d?.ids.includes(seg.id) ? 5 : undefined }
}
/** 插入指示线（拖动排序 / 拖入素材） */
const insertX = computed(() => {
  const target = videoDrag.value?.target ?? dropIndex.value
  if (target === null || target === undefined) return null
  const list = store.segments.value
  return target >= list.length ? xOf(T.value) : xOf(store.offsets.value[target] ?? 0)
})

/** 视频裁剪：像素换秒时冻结拖动开始时的总时长 */
function onVideoTrim(seg: VideoSegment, side: 'start' | 'end', e: PointerEvent) {
  e.stopPropagation()
  const g = store.beginGesture('裁剪片段')
  const sx = e.clientX
  const p0 = pps.value
  const base = side === 'start' ? seg.startTime : seg.endTime
  const move = (ev: PointerEvent) => store.trimSegment(seg.id, side, base + (ev.clientX - sx) / p0)
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    g.end()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

/** 百分比片段（文字 / 图片 / 模糊 / BGM / 人声）的拖动与拉伸 */
type PctKey = 'textClips' | 'imageClips' | 'mosaicClips' | 'bgmClips' | 'vocalsClips'
const keyOf: Record<Exclude<TrackKind, 'video'>, PctKey> = { text: 'textClips', image: 'imageClips', mosaic: 'mosaicClips', bgm: 'bgmClips', vocals: 'vocalsClips' }
function onPctDown(kind: Exclude<TrackKind, 'video'>, clip: TextClip | ImageClip | MosaicClip | BgmClip, mode: 'move' | 'l' | 'r', e: PointerEvent) {
  if (e.button !== 0) return
  e.stopPropagation()
  if (store.ui.splitMode && mode === 'move') {
    store.splitAt(kind, clip.id, timeAt(e.clientX))
    return
  }
  const additive = e.ctrlKey || e.metaKey
  const key = keyOf[kind]
  const sx = e.clientX
  const sy = e.clientY
  const total0 = T.value
  const p0 = pps.value
  const orig = JSON.parse(JSON.stringify(clip)) as any
  let started = false
  let g: ReturnType<typeof store.beginGesture> | null = null
  const isAudio = kind === 'bgm' || kind === 'vocals'
  const minW = isAudio ? 2 : LIGHTEDIT_LIMITS.textClipMinWidthPercent
  const move = (ev: PointerEvent) => {
    if (!started && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return
    if (!started) { started = true; g = store.beginGesture(mode === 'move' ? '移动片段' : '调整片段时长') }
    const dPct = secToPct((ev.clientX - sx) / p0, total0)
    const list = store.content.value[key] as any[]
    if (mode === 'move') {
      let start = Math.max(0, orig.startPercent + dPct)
      start = isAudio ? Math.min(start, Math.max(0, 100 - orig.widthPercent)) : Math.min(start, 100 - Math.min(orig.widthPercent, 100))
      const patch: any = { startPercent: start }
      if (kind === 'text') {
        const rowDelta = Math.round((ev.clientY - sy) / TEXT_ROW_HEIGHT)
        const maxRow = textRowCount(list)
        patch.row = findNearestFreeTextRow(list, Math.max(0, (orig.row ?? 0) + rowDelta), start, orig.widthPercent, orig.id, maxRow)
      }
      store.patchLive(key, clip.id, patch)
    } else if (mode === 'l') {
      const others = list.filter(x => x.id !== clip.id)
      let start = Math.max(0, Math.min(orig.startPercent + orig.widthPercent - minW, orig.startPercent + dPct))
      if (isAudio) {
        // 不能拉过相邻片段；左拉不能早于素材开头（sourceOffset ≥ 0）
        const prevEnd = others.filter(o => o.startPercent + o.widthPercent <= orig.startPercent + AUDIO_EPS).reduce((m, o) => Math.max(m, o.startPercent + o.widthPercent), 0)
        const minBySource = orig.startPercent - secToPct(orig.sourceOffset ?? 0, total0)
        start = Math.max(start, prevEnd, minBySource)
        const shift = pctToSec(start - orig.startPercent, total0)
        store.patchLive(key, clip.id, { startPercent: start, widthPercent: orig.startPercent + orig.widthPercent - start, sourceOffset: Math.max(0, (orig.sourceOffset ?? 0) + shift) } as any)
      } else {
        store.patchLive(key, clip.id, { startPercent: start, widthPercent: orig.startPercent + orig.widthPercent - start } as any)
      }
    } else {
      let width = Math.max(minW, orig.widthPercent + dPct)
      if (isAudio) {
        const others = list.filter(x => x.id !== clip.id)
        const nextStart = others.filter(o => o.startPercent >= orig.startPercent + orig.widthPercent - AUDIO_EPS).reduce((m, o) => Math.min(m, o.startPercent), Number.POSITIVE_INFINITY)
        const maxBySource = secToPct(Math.max(0, orig.maxDuration - (orig.sourceOffset ?? 0)), total0)
        width = Math.min(width, maxBySource, Number.isFinite(nextStart) ? nextStart - orig.startPercent : Number.POSITIVE_INFINITY)
      } else width = Math.min(width, 100 - orig.startPercent)
      store.patchLive(key, clip.id, { widthPercent: width } as any)
    }
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    if (!started) {
      store.select(kind, clip.id, additive)
      return
    }
    if (isAudio && mode === 'move') store.settleAudio(kind as 'bgm' | 'vocals', clip.id, orig.startPercent)
    if (kind === 'text') {
      const cur = store.content.value.textClips.find(t => t.id === clip.id)
      const next = store.content.value.textClips.map(t => (t.id === clip.id && cur ? { ...t, animation: clampTextAnimation(t.animation, pctToSec(t.widthPercent, T.value)) } : t))
      store.content.value = { ...store.content.value, textClips: compactTextRows(next) }
    }
    if (kind === 'image' && mode === 'move' && store.ui.snapEnabled) store.content.value = { ...store.content.value, imageClips: store.snapImageTrack(store.content.value.imageClips) }
    g?.end()
    store.select(kind, clip.id, false)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}
function pctStyle(cl: { startPercent: number; widthPercent: number }, audio = false) {
  const w = audio ? getAudioClipVisibleWidth(cl) : Math.min(cl.widthPercent, 100 - cl.startPercent)
  return { left: `${pctX(cl.startPercent)}px`, width: `${Math.max(14, pctX(w) - 1)}px` }
}
function fadeStyle(sec: number | undefined, side: 'l' | 'r') {
  if (!sec) return null
  return { width: `${xOf(sec)}px`, [side === 'l' ? 'left' : 'right']: '0' }
}
function wavePath(wf: number[] | undefined, widthPx: number, vol: number) {
  if (!wf?.length || widthPx <= 0) return ''
  const n = Math.min(wf.length, Math.max(2, Math.floor(widthPx / 2)))
  const step = wf.length / n
  const k = Math.min(1.6, vol / 100)
  let d = ''
  for (let i = 0; i < n; i += 1) {
    const v = Math.min(1, (wf[Math.floor(i * step)] ?? 0) * 1.6 * k)
    const x = (i / n) * 100
    d += `M${x.toFixed(2)} ${(50 - v * 45).toFixed(1)}V${(50 + v * 45).toFixed(1)}`
  }
  return d
}

// ---------------------------------------------------------------- 接缝 / 转场
function seamClick(rightSegId: number, disabled: boolean) {
  if (disabled) {
    store.notify('warning', '两侧片段需各不少于 0.2 秒才能添加转场')
    return
  }
  store.selectBoundary(rightSegId)
  emit('openTransition', rightSegId)
}

// ---------------------------------------------------------------- 右键菜单
const menu = reactive({ show: false, x: 0, y: 0, kind: 'video' as TrackKind, id: '' as string | number })
const menuOptions = computed(() => {
  const opts: any[] = [{ label: '复制', key: 'dup' }, { label: '剪切', key: 'cut' }]
  if (store.clipboard.value) opts.push({ label: '粘贴', key: 'paste' })
  opts.push({ label: '删除', key: 'del' })
  if (menu.kind === 'video') {
    const seg = store.segments.value.find(s => s.id === menu.id)
    const busy = store.separatingSegId.value !== null
    const done = Boolean(seg?.muted) && store.content.value.vocalsClips.length > 0
    opts.push({ label: busy && store.separatingSegId.value === menu.id ? '分离中...' : done ? '已分离' : '人声BGM分离', key: 'sep', disabled: done || busy })
  }
  return opts
})
function onContext(kind: TrackKind, id: string | number, e: MouseEvent) {
  e.preventDefault()
  if (!selected(kind, id)) store.select(kind, id)
  Object.assign(menu, { show: true, x: e.clientX, y: e.clientY, kind, id })
}
function onMenu(key: string) {
  menu.show = false
  if (key === 'dup') store.duplicateSelected()
  else if (key === 'cut') store.cutSelected()
  else if (key === 'paste') store.paste()
  else if (key === 'del') store.deleteSelected()
  else if (key === 'sep') emit('separate', menu.id as number)
}

// ---------------------------------------------------------------- 素材拖入
const dropIndex = ref<number | null>(null)
function dropIndexAt(e: DragEvent) {
  const el = scroller.value!
  const rect = el.getBoundingClientRect()
  const x = e.clientX - rect.left - LABEL_W + el.scrollLeft
  if (x <= 16) return 0 // 最左 16px 是「插到最前」热区
  return store.insertIndexAt(x / pps.value)
}
function onDragOver(e: DragEvent) {
  if (!e.dataTransfer?.types.includes('application/x-lightedit')) return
  e.preventDefault()
  e.dataTransfer.dropEffect = 'copy'
  dropIndex.value = dropIndexAt(e)
}
function onDrop(e: DragEvent) {
  if (!e.dataTransfer?.types.includes('application/x-lightedit')) return
  e.preventDefault()
  const idx = dropIndexAt(e)
  dropIndex.value = null
  emit('dropMaterial', idx)
}

const textRows = computed(() => textRowCount(c.value.textClips) + (store.recognizingSegIds.value.length ? 1 : 0))
const recognizingSpans = computed(() => store.recognizingSegIds.value.map(id => {
  const i = store.segments.value.findIndex(s => s.id === id)
  return i < 0 ? null : { id, left: xOf(store.offsets.value[i] ?? 0), width: xOf(store.segments.value[i]!.duration) }
}).filter(Boolean) as Array<{ id: number; left: number; width: number }>)
const dbLabel = (p: number) => formatDb(dbFromPercent(p))
</script>

<template>
  <div class="timeline" data-testid="timeline">
    <div class="toolbar">
      <b>时间线</b>
      <NTooltip><template #trigger><NButton size="tiny" :disabled="!store.undoStack.value.length" data-testid="btn-undo" @click="store.undo()">↶ 撤销</NButton></template>Ctrl+Z</NTooltip>
      <NTooltip><template #trigger><NButton size="tiny" :disabled="!store.redoStack.value.length" data-testid="btn-redo" @click="store.redo()">↷ 重做</NButton></template>Ctrl+Shift+Z / Ctrl+Y</NTooltip>
      <NButton size="tiny" :type="store.ui.splitMode ? 'warning' : 'default'" data-testid="btn-split-mode" @click="store.ui.splitMode = !store.ui.splitMode">分割模式 (B)</NButton>
      <NButton size="tiny" data-testid="btn-split" @click="store.splitAtPlayhead()">✂ 分割 (V)</NButton>
      <NButton size="tiny" :type="store.ui.snapEnabled ? 'primary' : 'default'" secondary @click="store.ui.snapEnabled = !store.ui.snapEnabled">吸附</NButton>
      <div style="flex: 1" />
      <NButton size="tiny" quaternary @click="setZoom(pps / 1.25)">－</NButton>
      <NSlider v-model:value="zoomSlider" :min="0" :max="1000" :tooltip="false" style="width: 120px" />
      <NButton size="tiny" quaternary @click="setZoom(pps * 1.25)">＋</NButton>
      <span class="muted">{{ pps.toFixed(0) }}px/s</span>
    </div>
    <div ref="scroller" class="body" @scroll="onScroll" @wheel="onWheel" @dragover="onDragOver" @dragleave="dropIndex = null" @drop="onDrop">
      <div class="inner" :style="{ width: `${contentPx + LABEL_W}px` }" @pointermove="onMove" @pointerleave="onLeave">
        <!-- 刻度尺 -->
        <div class="row ruler-row">
          <div class="label corner" />
          <div class="lane ruler" @pointerdown="onLanePointerDown">
            <template v-for="tk in ticks" :key="tk.sec">
              <i :class="['tick', { major: tk.major }]" :style="{ left: `${tk.x}px` }" />
              <span v-if="tk.label" class="tick-label" :style="{ left: `${tk.x + 3}px` }">{{ tk.label }}</span>
            </template>
          </div>
        </div>
        <!-- 特效（模糊） -->
        <div class="row" style="height: 30px">
          <div class="label">特效</div>
          <div class="lane" @pointerdown="onLanePointerDown">
            <div v-for="(m, i) in c.mosaicClips" :key="m.id" :data-id="m.id" :class="['clip', 'mosaic', { sel: selected('mosaic', m.id) }]" data-testid="tl-mosaic-clip" :style="pctStyle(m)" @pointerdown="onPctDown('mosaic', m, 'move', $event)" @contextmenu="onContext('mosaic', m.id, $event)">
              <i class="edge l" @pointerdown="onPctDown('mosaic', m, 'l', $event)" /><span>模糊{{ i + 1 }}</span><i class="edge r" @pointerdown="onPctDown('mosaic', m, 'r', $event)" />
            </div>
          </div>
        </div>
        <!-- 视频 -->
        <div class="row" style="height: 56px">
          <div class="label">视频 <button class="mute" :title="store.ui.muteVideo ? '取消静音' : '静音'" @click="store.ui.muteVideo = !store.ui.muteVideo">{{ store.ui.muteVideo ? '🔇' : '🔊' }}</button></div>
          <div class="lane video-lane" @pointerdown="onLanePointerDown">
            <div
              v-for="(seg, i) in store.segments.value" :key="seg.id" :data-id="seg.id" :class="['clip', 'video', { sel: selected('video', seg.id), muted: seg.muted }]" data-testid="tl-video-clip"
              :style="videoStyle(seg, i)" @pointerdown="onVideoDown(seg, $event)" @contextmenu="onContext('video', seg.id, $event)"
            >
              <i class="edge l" data-testid="trim-l" @pointerdown="onVideoTrim(seg, 'start', $event)" />
              <span v-if="fadeStyle(seg.fadeInSec, 'l')" class="fade l" :style="fadeStyle(seg.fadeInSec, 'l')!" />
              <span v-if="fadeStyle(seg.fadeOutSec, 'r')" class="fade r" :style="fadeStyle(seg.fadeOutSec, 'r')!" />
              <span class="name">{{ selected('video', seg.id) ? '✓ ' : '' }}{{ seg.label }}</span>
              <span class="meta">{{ seg.duration.toFixed(1) }}s<template v-if="seg.volume !== 100"> · {{ dbLabel(seg.volume) }}</template></span>
              <span v-if="store.separatingSegId.value === seg.id" class="busy">分离中…</span>
              <i class="edge r" data-testid="trim-r" @pointerdown="onVideoTrim(seg, 'end', $event)" />
            </div>
            <!-- 接缝上的转场按钮 -->
            <button
              v-for="b in store.boundaries.value" :key="`seam-${b.id}`" :class="['seam', { on: b.transition, sel: store.selection.boundary === b.id, disabled: b.maxDuration < 0.2 }]" data-testid="tl-seam"
              :style="{ left: `${xOf(b.time) - 9}px` }" :title="b.transition ? '转场' : '添加转场'" @pointerdown.stop @click.stop="seamClick(b.id, b.maxDuration < 0.2)"
            >{{ b.transition ? '⟨⟩' : '+' }}</button>
            <i v-if="insertX !== null" class="insert" :style="{ left: `${insertX}px` }" />
          </div>
        </div>
        <!-- BGM -->
        <div class="row" style="height: 40px">
          <div class="label">BGM <button class="mute" @click="store.ui.muteBgm = !store.ui.muteBgm">{{ store.ui.muteBgm ? '🔇' : '🔊' }}</button></div>
          <div class="lane" @pointerdown="onLanePointerDown">
            <div v-for="b in c.bgmClips" :key="b.id" :data-id="b.id" :class="['clip', 'bgm', { sel: selected('bgm', b.id) }]" data-testid="tl-bgm-clip" :style="pctStyle(b, true)" @pointerdown="onPctDown('bgm', b, 'move', $event)" @contextmenu="onContext('bgm', b.id, $event)">
              <svg v-if="b.waveform?.length" class="wave" viewBox="0 0 100 100" preserveAspectRatio="none"><path :d="wavePath(b.waveform, pctX(getAudioClipVisibleWidth(b)), b.volume)" /></svg>
              <span v-if="fadeStyle(b.fadeInSec, 'l')" class="fade l" :style="fadeStyle(b.fadeInSec, 'l')!" />
              <span v-if="fadeStyle(b.fadeOutSec, 'r')" class="fade r" :style="fadeStyle(b.fadeOutSec, 'r')!" />
              <i class="edge l" @pointerdown="onPctDown('bgm', b, 'l', $event)" /><span class="name">{{ b.name }} · {{ dbLabel(b.volume) }}</span><i class="edge r" @pointerdown="onPctDown('bgm', b, 'r', $event)" />
            </div>
          </div>
        </div>
        <!-- 人声（有片段才显示） -->
        <div v-if="c.vocalsClips.length" class="row" style="height: 40px">
          <div class="label">人声 <button class="mute" @click="store.ui.muteVocals = !store.ui.muteVocals">{{ store.ui.muteVocals ? '🔇' : '🔊' }}</button></div>
          <div class="lane" @pointerdown="onLanePointerDown">
            <div v-for="v in c.vocalsClips" :key="v.id" :data-id="v.id" :class="['clip', 'vocals', { sel: selected('vocals', v.id) }]" data-testid="tl-vocals-clip" :style="pctStyle(v, true)" @pointerdown="onPctDown('vocals', v, 'move', $event)" @contextmenu="onContext('vocals', v.id, $event)">
              <svg v-if="v.waveform?.length" class="wave" viewBox="0 0 100 100" preserveAspectRatio="none" data-testid="vocals-wave"><path :d="wavePath(v.waveform, pctX(getAudioClipVisibleWidth(v)), v.volume)" /></svg>
              <i class="edge l" @pointerdown="onPctDown('vocals', v, 'l', $event)" /><span class="name">{{ v.name }}</span><i class="edge r" @pointerdown="onPctDown('vocals', v, 'r', $event)" />
            </div>
          </div>
        </div>
        <!-- 文字（多行） -->
        <div class="row" :style="{ height: `${textRows * TEXT_ROW_HEIGHT + 12}px` }">
          <div class="label">文字</div>
          <div class="lane" @pointerdown="onLanePointerDown">
            <div
              v-for="t in c.textClips" :key="t.id" :data-id="t.id" :class="['clip', 'text', { sel: selected('text', t.id), sub: t.subtitle }]" data-testid="tl-text-clip"
              :style="{ ...pctStyle(t), top: `${6 + (t.row ?? 0) * TEXT_ROW_HEIGHT}px`, height: '28px' }" @pointerdown="onPctDown('text', t, 'move', $event)" @contextmenu="onContext('text', t.id, $event)"
            >
              <i class="edge l" @pointerdown="onPctDown('text', t, 'l', $event)" /><span class="name">{{ t.flowerText ? '✿ ' : '' }}{{ t.content }}</span><i class="edge r" @pointerdown="onPctDown('text', t, 'r', $event)" />
            </div>
            <div v-for="r in recognizingSpans" :key="`rec-${r.id}`" class="recognizing" :style="{ left: `${r.left}px`, width: `${r.width}px`, top: `${6 + textRowCount(c.textClips) * TEXT_ROW_HEIGHT}px` }">字幕识别中…</div>
          </div>
        </div>
        <!-- 图片 -->
        <div class="row" style="height: 34px">
          <div class="label">图片</div>
          <div class="lane" @pointerdown="onLanePointerDown">
            <div v-for="img in c.imageClips" :key="img.id" :data-id="img.id" :class="['clip', 'image', { sel: selected('image', img.id) }]" data-testid="tl-image-clip" :style="pctStyle(img)" @pointerdown="onPctDown('image', img, 'move', $event)" @contextmenu="onContext('image', img.id, $event)">
              <i class="edge l" @pointerdown="onPctDown('image', img, 'l', $event)" /><span class="name">{{ img.name }}</span><i class="edge r" @pointerdown="onPctDown('image', img, 'r', $event)" />
            </div>
          </div>
        </div>
        <!-- 播放头 / 悬停线 / 分割线 / 框选 -->
        <div class="playhead" :style="{ left: `${LABEL_W + xOf(store.playhead.value)}px` }"><i class="ph-handle" @pointerdown="onPlayheadDown" /></div>
        <div v-if="hoverSec !== null && !store.ui.splitMode" class="hover-line" :style="{ left: `${LABEL_W + xOf(hoverSec)}px` }"><span>{{ formatTimeMs(hoverSec) }}</span></div>
        <div v-if="hoverSec !== null && store.ui.splitMode" class="split-line" :style="{ left: `${LABEL_W + xOf(hoverSec)}px` }"><span>{{ formatTimeFrames(hoverSec) }}</span></div>
        <div v-if="marquee" class="marquee" :style="{ left: `${Math.min(marquee.x0, marquee.x1)}px`, top: `${Math.min(marquee.y0, marquee.y1)}px`, width: `${Math.abs(marquee.x1 - marquee.x0)}px`, height: `${Math.abs(marquee.y1 - marquee.y0)}px` }" />
      </div>
    </div>
    <NDropdown trigger="manual" placement="bottom-start" :show="menu.show" :x="menu.x" :y="menu.y" :options="menuOptions" @select="onMenu" @clickoutside="menu.show = false" />
  </div>
</template>

<style scoped>
.timeline { display: flex; flex-direction: column; height: 100%; min-height: 0; background: #fff; }
.toolbar { display: flex; align-items: center; gap: 6px; padding: 4px 8px; border-bottom: 1px solid #f0f0f0; font-size: 13px; flex-wrap: wrap; }
.body { flex: 1; min-height: 0; overflow: auto; position: relative; }
.inner { position: relative; min-height: 100%; }
.row { display: flex; position: relative; border-bottom: 1px solid #f2f3f5; }
.label { position: sticky; left: 0; z-index: 20; flex: none; width: 72px; background: #fafbfc; border-right: 1px solid #eee; font-size: 12px; color: #4e5969; display: flex; align-items: center; justify-content: center; gap: 2px; }
.label.corner { z-index: 21; }
.mute { border: none; background: none; cursor: pointer; font-size: 11px; padding: 0; }
.lane { position: relative; flex: 1; }
.ruler-row { height: 24px; position: sticky; top: 0; z-index: 25; background: #fff; }
.ruler { cursor: pointer; }
.tick { position: absolute; bottom: 0; width: 1px; height: 5px; background: #c9cdd4; }
.tick.major { height: 10px; background: #86909c; }
.tick-label { position: absolute; top: 1px; font-size: 10px; color: #86909c; white-space: nowrap; pointer-events: none; }
.clip { position: absolute; top: 4px; bottom: 4px; border-radius: 4px; overflow: hidden; cursor: grab; display: flex; align-items: center; font-size: 11px; color: #fff; padding: 0 8px; box-sizing: border-box; user-select: none; white-space: nowrap; touch-action: none; }
.clip .name { overflow: hidden; text-overflow: ellipsis; position: relative; z-index: 1; }
.clip .meta { margin-left: auto; opacity: .85; padding-left: 4px; position: relative; z-index: 1; }
.clip.sel { box-shadow: 0 0 0 2px #ffb400 inset; }
.clip.video { background: linear-gradient(#3b6fd8, #2f5bb7); flex-direction: column; align-items: flex-start; justify-content: center; }
.clip.video .meta { margin-left: 0; padding-left: 0; }
.clip.video.muted { background: linear-gradient(#5f6f8f, #4c5a77); }
.clip.bgm { background: #0fa968; }
.clip.vocals { background: #9b59d0; }
.clip.text { background: #f7ba1e; color: #3d2c00; top: auto; bottom: auto; }
.clip.text.sub { background: #ffd666; }
.clip.image { background: #e8685b; }
.clip.mosaic { background: #7a8899; }
.edge { position: absolute; top: 0; bottom: 0; width: 6px; cursor: ew-resize; z-index: 3; background: rgba(255, 255, 255, .25); }
.edge.l { left: 0; }
.edge.r { right: 0; }
.fade { position: absolute; top: 0; bottom: 0; background: rgba(255, 255, 255, .28); pointer-events: none; }
.fade.l { clip-path: polygon(0 100%, 100% 0, 0 0); }
.fade.r { clip-path: polygon(0 0, 100% 100%, 100% 0); }
.wave { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.wave path { stroke: rgba(255, 255, 255, .55); stroke-width: .6; vector-effect: non-scaling-stroke; }
.busy { position: absolute; right: 6px; top: 2px; font-size: 10px; background: rgba(0, 0, 0, .35); padding: 0 4px; border-radius: 3px; }
.seam { position: absolute; top: 18px; width: 18px; height: 18px; border-radius: 50%; border: 1px solid #fff; background: #1d2129; color: #fff; font-size: 11px; line-height: 15px; padding: 0; z-index: 6; cursor: pointer; }
.seam.on { background: #722ed1; }
.seam.sel { box-shadow: 0 0 0 2px #ffb400; }
.seam.disabled { opacity: .4; cursor: not-allowed; }
.insert { position: absolute; top: 0; bottom: 0; width: 2px; background: #ff7d00; z-index: 8; }
.recognizing { position: absolute; height: 28px; border-radius: 4px; background: repeating-linear-gradient(45deg, #e8f3ff, #e8f3ff 6px, #d6e8ff 6px, #d6e8ff 12px); color: #3370ff; font-size: 11px; display: flex; align-items: center; padding: 0 8px; box-sizing: border-box; }
.playhead { position: absolute; top: 0; bottom: 0; width: 1px; background: #f53f3f; z-index: 30; pointer-events: none; }
.ph-handle { position: absolute; top: 0; left: -6px; width: 13px; height: 14px; background: #f53f3f; clip-path: polygon(0 0, 100% 0, 100% 60%, 50% 100%, 0 60%); pointer-events: auto; cursor: ew-resize; }
.hover-line { position: absolute; top: 0; bottom: 0; width: 1px; background: #fadb14; z-index: 29; pointer-events: none; }
.split-line { position: absolute; top: 0; bottom: 0; width: 1px; background: #ff7d00; z-index: 29; pointer-events: none; }
.hover-line span, .split-line span { position: absolute; top: 0; left: 3px; font-size: 10px; background: rgba(0, 0, 0, .65); color: #fff; padding: 0 3px; border-radius: 2px; white-space: nowrap; }
.marquee { position: absolute; border: 1px solid #3370ff; background: rgba(51, 112, 255, .12); z-index: 40; pointer-events: none; }
.muted { color: #86909c; font-size: 12px; }
</style>
