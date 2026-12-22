/**
 * 轻加工编辑器状态（lightedit-frontend.md §9.3 建议的 store）：时间线内容、选中、剪贴板、视图、撤销 / 重做。
 *
 * 设计：
 * - 时间线内容（TimelineContent）只通过 action 修改，组件不直接写；
 * - 撤销 / 重做统一用「修改前快照」：每个 action 在改之前记一份内容快照（上限 50 步），
 *   连续调参数（同一 mergeKey、1 秒内）合并成一步；拖动 / 裁剪这类手势在松手时才记一步。
 *   原版只有撤销且很多操作不进栈（§2.11），这里全部编辑操作都进栈，并加了重做；
 * - 视频轨布局变化统一走 setSegments：按 segment-anchor 规则重定位覆盖层（原版用 flush:'sync' 的 watch），
 *   撤销 / 恢复草稿直接整体写入，不再二次换算。
 */
import { computed, inject, provide, reactive, ref, shallowRef } from 'vue'
import type { InjectionKey } from 'vue'
import { LIGHTEDIT_LIMITS, TEXT_BASE_HEIGHT } from '#shared/lightedit'
import type { BgmClip, ImageClip, MosaicClip, OutputResolution, ProjectVideoItem, TextClip, TransitionClip, TransitionType, VideoSegment } from '#shared/lightedit'
import { buildSegmentLayout, getLayoutTotal, remapAudioSpanByDuration, remapSpanBySegments } from '~/utils/light-edit/segment-anchor'
import type { RemapSpanOptions, SegmentLayoutItem } from '~/utils/light-edit/segment-anchor'
import { fitSpanToNewDuration, percentSpanToSeconds, secondsSpanToPercent } from '~/utils/light-edit/combo-switch'
import {
  allocateAudioClipStart, getAudioClipMaxEnd, getAudioClipVisibleWidth, insertSeparatedBgm, placeNewBgm, rippleAfterRemovals, settleAudioClipStart
} from '~/utils/light-edit/audio-layout'
import { compactTextRows, findFreeTextRow, normalizeTextRows } from '~/utils/light-edit/text-rows'
import { splitTextAnimation, clampTextAnimation } from '~/utils/light-edit/text-animation'
import {
  buildBoundaries, clampTransitionDuration, clone, createTextClip, emptyContent, locateSegment, newClipId, newSegmentId, pctToSec, secToPct,
  segmentOffsets, withUniqueSegmentIds
} from '~/utils/light-edit/editor-model'
import type { TimelineContent } from '~/utils/light-edit/editor-model'

export type TrackKind = 'video' | 'bgm' | 'vocals' | 'text' | 'image' | 'mosaic'
export type EditorTab = 'material' | 'text' | 'bgm' | 'effect' | 'transition' | 'template'

interface UndoEntry { label: string; before: string; mergeKey?: string; at: number }

export interface Selection {
  video: number[]
  bgm: string[]
  vocals: string[]
  text: string[]
  image: string | null
  mosaic: string | null
  boundary: number | null
}
const emptySelection = (): Selection => ({ video: [], bgm: [], vocals: [], text: [], image: null, mosaic: null, boundary: null })

export interface Clipboard { type: TrackKind; items: any[] }

export type Notify = (type: 'success' | 'info' | 'warning' | 'error', text: string, duration?: number) => void

const UNDO_LIMIT = LIGHTEDIT_LIMITS.undoLimit
const MERGE_MS = 1000
const SPLIT_MIN = LIGHTEDIT_LIMITS.splitMinGap
const CLIP_MIN = LIGHTEDIT_LIMITS.clipMinDuration

export function createEditorStore(opts: { projectId: number; shortPlayCode?: string; shortPlayName?: string; notify: Notify }) {
  const notify = opts.notify
  const content = ref<TimelineContent>(emptyContent())
  const outputResolution = ref<OutputResolution>(1080)
  const importedVideos = ref<ProjectVideoItem[]>([])
  const importedVideoSeq = ref(0)
  const episodeFrom = ref(1)
  const episodeTo = ref(1)
  const selection = reactive<Selection>(emptySelection())
  const clipboard = shallowRef<Clipboard | null>(null)
  /** 素材面板正在拖的素材（HTML5 拖放只带类型标记，数据放这里） */
  const dragSource = shallowRef<null | { type: 'project' | 'placed' | 'episodes'; item?: unknown }>(null)
  const ui = reactive({
    editorTab: 'material' as EditorTab,
    paramTextTab: 'basic' as 'basic' | 'flower' | 'anim',
    splitMode: false,
    pxPerSec: LIGHTEDIT_LIMITS.timelineZoom.default as number,
    safeLine: true,
    muteVideo: false,
    muteBgm: false,
    muteVocals: false,
    snapEnabled: true
  })
  /** 播放头（秒）与播放意图（由播放引擎写） */
  const playhead = ref(0)
  const playing = ref(false)
  const recognizingSegIds = ref<number[]>([])
  const separatingSegId = ref<number | null>(null)
  /** 视频片段实测宽高（url → 宽高），烘焙与画面比例用 */
  const videoMeta = reactive<Record<string, { w: number; h: number; duration: number }>>({})

  const undoStack = shallowRef<UndoEntry[]>([])
  const redoStack = shallowRef<UndoEntry[]>([])

  const segments = computed(() => content.value.videoSegments)
  const total = computed(() => segments.value.reduce((a, s) => a + s.duration, 0))
  const offsets = computed(() => segmentOffsets(segments.value))
  const boundaries = computed(() => buildBoundaries(segments.value, content.value.transitionClips))

  // ---------------------------------------------------------------- 撤销 / 重做

  const snapshot = () => JSON.stringify(content.value)
  function pushUndo(label: string, before: string, mergeKey?: string) {
    const list = undoStack.value
    const last = list[list.length - 1]
    const now = Date.now()
    if (mergeKey && last?.mergeKey === mergeKey && now - last.at < MERGE_MS) {
      undoStack.value = [...list.slice(0, -1), { ...last, at: now }]
    } else {
      const next = [...list, { label, before, mergeKey, at: now }]
      undoStack.value = next.length > UNDO_LIMIT ? next.slice(next.length - UNDO_LIMIT) : next
    }
    redoStack.value = []
  }
  /** 带撤销记录地改时间线；mutator 返回 false 表示没改（不记录） */
  function commit(label: string, mutator: () => void | boolean, mergeKey?: string) {
    const before = snapshot()
    const r = mutator()
    if (r === false) return false
    if (snapshot() === before) return false
    pushUndo(label, before, mergeKey)
    return true
  }
  /** 手势（拖动 / 裁剪 / 画面内拖动）：开始时记快照，过程中实时改，松手 end() 记一步 */
  function beginGesture(label: string) {
    const before = snapshot()
    return {
      end() { if (snapshot() !== before) pushUndo(label, before) },
      cancel() { content.value = JSON.parse(before) }
    }
  }
  function restore(json: string) {
    content.value = JSON.parse(json)
    pruneSelection()
  }
  function undo() {
    const list = undoStack.value
    const last = list[list.length - 1]
    if (!last) return false
    redoStack.value = [...redoStack.value, { label: last.label, before: snapshot(), at: Date.now() }]
    undoStack.value = list.slice(0, -1)
    restore(last.before)
    notify('info', `已撤销：${last.label}`)
    return true
  }
  function redo() {
    const list = redoStack.value
    const last = list[list.length - 1]
    if (!last) return false
    undoStack.value = [...undoStack.value, { label: last.label, before: snapshot(), at: Date.now() }]
    redoStack.value = list.slice(0, -1)
    restore(last.before)
    notify('info', `已重做：${last.label}`)
    return true
  }
  function clearHistory() {
    undoStack.value = []
    redoStack.value = []
  }

  // ---------------------------------------------------------------- 选中

  function clearSelection() {
    Object.assign(selection, emptySelection())
  }
  function pruneSelection() {
    const c = content.value
    const vids = new Set(c.videoSegments.map(s => s.id))
    selection.video = selection.video.filter(id => vids.has(id))
    const has = (list: { id: string }[]) => new Set(list.map(x => x.id))
    const b = has(c.bgmClips); selection.bgm = selection.bgm.filter(id => b.has(id))
    const v = has(c.vocalsClips); selection.vocals = selection.vocals.filter(id => v.has(id))
    const t = has(c.textClips); selection.text = selection.text.filter(id => t.has(id))
    if (selection.image && !has(c.imageClips).has(selection.image)) selection.image = null
    if (selection.mosaic && !has(c.mosaicClips).has(selection.mosaic)) selection.mosaic = null
    if (selection.boundary !== null && !boundaries.value.some(x => x.id === selection.boundary)) selection.boundary = null
  }
  /** 单击 / Ctrl 点击选中；Ctrl 只在视频 / BGM / 文字之间混选（原版 2562-2603、14596-14788） */
  function select(kind: TrackKind, id: string | number, additive = false) {
    const multi = additive && (kind === 'video' || kind === 'bgm' || kind === 'text')
    if (!multi) {
      clearSelection()
    } else {
      selection.image = null
      selection.mosaic = null
      selection.vocals = []
      selection.boundary = null
    }
    const toggle = <T>(list: T[], v: T) => (multi ? (list.includes(v) ? list.filter(x => x !== v) : [...list, v]) : [v])
    if (kind === 'video') selection.video = toggle(selection.video, id as number)
    else if (kind === 'bgm') selection.bgm = toggle(selection.bgm, id as string)
    else if (kind === 'vocals') selection.vocals = [id as string]
    else if (kind === 'text') selection.text = toggle(selection.text, id as string)
    else if (kind === 'image') selection.image = id as string
    else if (kind === 'mosaic') selection.mosaic = id as string
  }
  function selectBoundary(id: number) {
    clearSelection()
    selection.boundary = id
  }
  const hasSelection = computed(() => selection.video.length + selection.bgm.length + selection.vocals.length + selection.text.length > 0 || !!selection.image || !!selection.mosaic)

  // ---------------------------------------------------------------- 视频轨布局变化 → 覆盖层重定位

  /** 按视频轨从 prev 到 next 的变化重定位按百分比存时间的片段（segment-anchor 规则，§2.2 末尾） */
  function remapPercentClips<T extends { startPercent: number; widthPercent: number }>(list: T[], prev: SegmentLayoutItem[], next: SegmentLayoutItem[], getOptions: (clip: T) => RemapSpanOptions): T[] {
    const prevTotal = getLayoutTotal(prev)
    const nextTotal = getLayoutTotal(next)
    return list.flatMap(clip => {
      const span = percentSpanToSeconds(clip.startPercent, clip.widthPercent, prevTotal)
      const mapped = remapSpanBySegments(span, prev, next, getOptions(clip))
      return mapped ? [{ ...clip, ...secondsSpanToPercent(mapped, nextTotal) }] : []
    })
  }
  function remapOverlays(c: TimelineContent, prev: SegmentLayoutItem[], next: SegmentLayoutItem[]) {
    const prevTotal = getLayoutTotal(prev)
    const nextTotal = getLayoutTotal(next)
    if (prevTotal <= 0 || nextTotal <= 0) return
    // 识别字幕跟着自己的视频走（视频删了字幕一起删）；手动文字、图片、模糊铺到结尾的继续铺到结尾
    c.textClips = compactTextRows(remapPercentClips(c.textClips, prev, next, clip => ({ dropIfLost: Boolean(clip.subtitle), extendToEnd: !clip.subtitle })))
    c.imageClips = remapPercentClips(c.imageClips, prev, next, () => ({ dropIfLost: false, extendToEnd: true }))
    c.mosaicClips = remapPercentClips(c.mosaicClips, prev, next, () => ({ dropIfLost: false, extendToEnd: true }))
    // 人声由某段视频分离出来，跟着那段视频走
    c.vocalsClips = remapPercentClips(c.vocalsClips, prev, next, () => ({ dropIfLost: false, extendToEnd: false }))
    // BGM 按绝对秒数保留，成片变长且原来铺到结尾时延长到新结尾（不超过曲尾）
    c.bgmClips = c.bgmClips.map(clip => {
      const span = percentSpanToSeconds(clip.startPercent, clip.widthPercent, prevTotal)
      const mapped = remapAudioSpanByDuration(span, prevTotal, nextTotal, getAudioClipMaxEnd(clip, span.start))
      return { ...clip, ...secondsSpanToPercent(mapped, nextTotal) }
    })
  }
  /** 写入新视频轨（插入、删除、裁剪、移动、分割都走这里） */
  function setSegments(next: VideoSegment[]) {
    const c = content.value
    const prev = buildSegmentLayout(c.videoSegments)
    const layout = buildSegmentLayout(next)
    const nc: TimelineContent = { ...c, videoSegments: next }
    remapOverlays(nc, prev, layout)
    content.value = nc
    pruneSelection()
  }

  /**
   * 换整条视频轨（AI制作重新导入，combo-switch 规则 §4.5）：按秒处理，新成片更短截掉、之后的删除；
   * 更长时原来铺到结尾的延长；识别字幕直接删、转场清空。
   */
  function replaceVideoTrack(next: VideoSegment[]) {
    const c = content.value
    const before = total.value
    const after = next.reduce((a, s) => a + s.duration, 0)
    const fit = <T extends { startPercent: number; widthPercent: number }>(list: T[], maxEnd?: (clip: T, startSec: number) => number) =>
      list.flatMap(clip => {
        const span = percentSpanToSeconds(clip.startPercent, clip.widthPercent, before)
        const r = fitSpanToNewDuration(span, { before, after, maxEnd: maxEnd?.(clip, span.start) })
        return r ? [{ ...clip, ...secondsSpanToPercent(r, after) }] : []
      })
    content.value = {
      videoSegments: next,
      textClips: compactTextRows(fit(c.textClips.filter(t => !t.subtitle))),
      imageClips: fit(c.imageClips),
      mosaicClips: fit(c.mosaicClips),
      bgmClips: fit(c.bgmClips, (clip, s) => getAudioClipMaxEnd(clip, s)),
      vocalsClips: fit(c.vocalsClips, (clip, s) => getAudioClipMaxEnd(clip, s)),
      transitionClips: []
    }
    pruneSelection()
  }

  // ---------------------------------------------------------------- 素材进入时间线

  function projectItemToSegment(item: ProjectVideoItem, taken: Set<number>): VideoSegment {
    const id = newSegmentId(taken)
    taken.add(id)
    const d = item.duration && item.duration > 0 ? item.duration : 5
    return { id, label: item.name, videoUrl: item.videoUrl, startTime: 0, endTime: d, duration: d, maxDuration: d, episodeNum: 0, volume: 100, sourceType: 'project', projectNodeId: item.nodeId, width: item.width, height: item.height }
  }

  /** AI制作「导出到轻加工」：时间线为空直接铺；否则替换整条视频轨（文字等按换组合规则保留），可撤销；素材面板只列本批 */
  function importProjectVideos(items: ProjectVideoItem[], seq: number) {
    if (seq <= importedVideoSeq.value) return false
    importedVideoSeq.value = seq
    importedVideos.value = items
    if (!items.length) return false
    const taken = new Set<number>()
    const next = items.map(it => projectItemToSegment(it, taken))
    commit('导入 AI 视频', () => {
      if (!segments.value.length) content.value = { ...content.value, videoSegments: next }
      else replaceVideoTrack(next)
    })
    ui.editorTab = 'material'
    return true
  }

  /** 按播放头所在位置找接缝插入点（原版 1171-1222：前半段插前，后半段插后） */
  function insertIndexAt(time: number) {
    const loc = locateSegment(segments.value, time)
    if (!loc) return segments.value.length
    return loc.local < segments.value[loc.index]!.duration / 2 ? loc.index : loc.index + 1
  }

  function insertSegments(items: Omit<VideoSegment, 'id'>[], index: number, label = '插入素材') {
    const taken = new Set(segments.value.map(s => s.id))
    const segs = items.map(it => {
      const id = newSegmentId(taken)
      taken.add(id)
      return { ...it, id } as VideoSegment
    })
    commit(label, () => {
      const list = [...segments.value]
      list.splice(Math.max(0, Math.min(index, list.length)), 0, ...segs)
      setSegments(list)
    })
    selection.video = segs.map(s => s.id)
    return segs
  }

  /** 时长校准（原版 refineSegmentDurations）：maxDuration 与实测差 >0.5s 时更新；endTime 在实测 ±0.5s 内换成精确值 */
  function refineDuration(url: string, real: number, meta?: { w: number; h: number }) {
    if (meta) videoMeta[url] = { w: meta.w, h: meta.h, duration: real }
    if (!(real > 0)) return
    let changed = false
    const next = segments.value.map(seg => {
      if (seg.videoUrl !== url) return seg
      let s = seg
      if (Math.abs(seg.maxDuration - real) > 0.5 || seg.maxDuration <= 0) { s = { ...s, maxDuration: Math.round(real * 100) / 100 }; changed = true }
      if (Math.abs(seg.endTime - real) <= 0.5 && seg.endTime !== Math.round(real * 100) / 100) {
        const endTime = Math.round(real * 100) / 100
        s = { ...s, endTime, duration: Math.round((endTime - s.startTime) * 1000) / 1000, maxDuration: endTime }
        changed = true
      }
      if (meta && (s.width !== meta.w || s.height !== meta.h)) { s = { ...s, width: meta.w, height: meta.h }; changed = true }
      return s
    })
    if (changed) setSegments(next) // 校准不进撤销栈（不是用户编辑）
  }

  // ---------------------------------------------------------------- 视频轨编辑

  function moveSegments(ids: number[], targetIndex: number) {
    const list = segments.value
    const moving = list.filter(s => ids.includes(s.id))
    const rest = list.filter(s => !ids.includes(s.id))
    const before = list.slice(0, targetIndex).filter(s => !ids.includes(s.id)).length
    const next = [...rest]
    next.splice(before, 0, ...moving)
    if (next.every((s, i) => s.id === list[i]!.id)) return false
    return commit('移动片段', () => setSegments(next))
  }

  /** 裁剪（手势中实时调用，最短 0.5s、不超出源） */
  function trimSegment(id: number, side: 'start' | 'end', value: number) {
    const next = segments.value.map(seg => {
      if (seg.id !== id) return seg
      if (side === 'start') {
        const startTime = Math.max(0, Math.min(value, seg.endTime - CLIP_MIN))
        return { ...seg, startTime: round3(startTime), duration: round3(seg.endTime - startTime) }
      }
      const limit = seg.maxDuration > 0 ? seg.maxDuration : seg.endTime
      const endTime = Math.min(limit, Math.max(value, seg.startTime + CLIP_MIN))
      return { ...seg, endTime: round3(endTime), duration: round3(endTime - seg.startTime) }
    })
    setSegments(next)
  }

  function setSegmentProps(ids: number[], patch: (seg: VideoSegment) => Partial<VideoSegment>, label: string, mergeKey?: string) {
    return commit(label, () => {
      content.value = { ...content.value, videoSegments: segments.value.map(s => (ids.includes(s.id) ? { ...s, ...patch(s) } : s)) }
    }, mergeKey)
  }

  // ---------------------------------------------------------------- 分割

  function splitTooClose() {
    notify('warning', '切点离片段开头或结尾不到 0.1 秒，未分割')
  }
  const allowed = (local: number, dur: number) => local >= SPLIT_MIN - 1e-6 && dur - local >= SPLIT_MIN - 1e-6

  /** 在时间线 time 处切开 track 上的片段；成功返回 true */
  function splitAt(track: TrackKind, id: string | number, time: number): boolean {
    const T = total.value
    if (track === 'video') {
      const index = segments.value.findIndex(s => s.id === id)
      if (index < 0) return false
      const seg = segments.value[index]!
      const local = time - offsets.value[index]!
      if (!allowed(local, seg.duration)) { splitTooClose(); return false }
      const cut = seg.startTime + local
      const left: VideoSegment = { ...seg, endTime: round3(cut), duration: round3(local), fadeInSec: Math.min(seg.fadeInSec ?? 0, local), fadeOutSec: 0 }
      const right: VideoSegment = { ...seg, id: newSegmentId(segments.value.map(s => s.id)), startTime: round3(cut), duration: round3(seg.duration - local), fadeInSec: 0, fadeOutSec: Math.min(seg.fadeOutSec ?? 0, seg.duration - local) }
      commit('分割视频', () => {
        const list = [...segments.value]
        list.splice(index, 1, left, right)
        setSegments(list)
      })
    } else if (track === 'bgm' || track === 'vocals') {
      const key = track === 'bgm' ? 'bgmClips' : 'vocalsClips'
      const clip = content.value[key].find(c => c.id === id)
      if (!clip || T <= 0) return false
      const startSec = pctToSec(clip.startPercent, T)
      const fullSec = pctToSec(clip.widthPercent, T)
      const visibleSec = pctToSec(getAudioClipVisibleWidth(clip), T)
      const local = time - startSec
      if (!allowed(local, visibleSec)) { splitTooClose(); return false }
      const leftPct = secToPct(local, T)
      const wf = clip.waveform
      const cutIdx = wf?.length && fullSec > 0 ? Math.round((wf.length * local) / fullSec) : 0
      const left: BgmClip = { ...clip, widthPercent: leftPct, fadeInSec: Math.min(clip.fadeInSec ?? 0, local), fadeOutSec: 0, waveform: wf ? wf.slice(0, cutIdx) : wf }
      const right: BgmClip = { ...clip, id: newClipId(`${track}-split`), startPercent: clip.startPercent + leftPct, widthPercent: clip.widthPercent - leftPct, sourceOffset: Math.max(0, clip.sourceOffset ?? 0) + local, fadeInSec: 0, fadeOutSec: Math.min(clip.fadeOutSec ?? 0, visibleSec - local), waveform: wf ? wf.slice(cutIdx) : wf }
      commit(track === 'bgm' ? '分割 BGM' : '分割人声', () => {
        content.value = { ...content.value, [key]: content.value[key].flatMap(c => (c.id === id ? [left, right] : [c])) }
      })
    } else {
      const key = track === 'text' ? 'textClips' : track === 'image' ? 'imageClips' : 'mosaicClips'
      const list = content.value[key] as Array<TextClip | ImageClip | MosaicClip>
      const clip = list.find(c => c.id === id)
      if (!clip || T <= 0) return false
      const startSec = pctToSec(clip.startPercent, T)
      const durSec = pctToSec(clip.widthPercent, T)
      const local = time - startSec
      if (!allowed(local, durSec)) { splitTooClose(); return false }
      const leftPct = secToPct(local, T)
      const left = { ...clone(clip), widthPercent: leftPct }
      const right = { ...clone(clip), id: newClipId(`${track}-split`), startPercent: clip.startPercent + leftPct, widthPercent: clip.widthPercent - leftPct }
      if (track === 'text') {
        // 左段保留入场、右段保留出场，时长按各自新时长限制
        const anim = splitTextAnimation((clip as TextClip).animation, local, durSec - local)
        ;(left as TextClip).animation = anim.left
        ;(right as TextClip).animation = anim.right
      }
      commit('分割', () => {
        content.value = { ...content.value, [key]: list.flatMap(c => (c.id === id ? [left, right] : [c])) }
      })
    }
    notify('success', '已分割，按 Ctrl+Z 可撤销')
    return true
  }

  /** 立即分割（V）：有单选的文字 / 图片 / 模糊 / BGM / 人声切它；否则切播放头下的视频片段 */
  function splitAtPlayhead() {
    const t = playhead.value
    const T = total.value
    const pick = (): [TrackKind, string] | null => {
      if (selection.text.length === 1) return ['text', selection.text[0]!]
      if (selection.image) return ['image', selection.image]
      if (selection.mosaic) return ['mosaic', selection.mosaic]
      if (selection.bgm.length === 1) return ['bgm', selection.bgm[0]!]
      if (selection.vocals.length === 1) return ['vocals', selection.vocals[0]!]
      return null
    }
    const p = pick()
    if (p) {
      const [track, id] = p
      const key = track === 'text' ? 'textClips' : track === 'image' ? 'imageClips' : track === 'mosaic' ? 'mosaicClips' : track === 'bgm' ? 'bgmClips' : 'vocalsClips'
      const clip = (content.value[key] as Array<{ id: string; startPercent: number; widthPercent: number }>).find(c => c.id === id)
      if (!clip) return false
      const s = pctToSec(clip.startPercent, T)
      const e = pctToSec(clip.startPercent + clip.widthPercent, T)
      if (t < s || t > e) { notify('warning', '播放头不在选中的片段上，请先把播放头移到要分割的位置'); return false }
      return splitAt(track, id, t)
    }
    const loc = locateSegment(segments.value, t)
    if (!loc) return false
    return splitAt('video', segments.value[loc.index]!.id, t)
  }

  // ---------------------------------------------------------------- 删除 / 复制 / 剪切 / 粘贴

  function deleteSelected(): boolean {
    if (selection.video.length) {
      const ids = selection.video
      let next = segments.value.filter(s => !ids.includes(s.id))
      if (!next.length) {
        // 至少保留 1 个视频片段：全选删除时保留首段
        next = [segments.value[0]!]
        notify('warning', '至少保留 1 个视频片段')
        if (segments.value.length === 1) return false
      }
      const otherBgm = selection.bgm
      const otherText = selection.text
      commit('删除片段', () => {
        setSegments(next)
        if (otherBgm.length || otherText.length) removeClips(otherBgm, otherText)
      })
      clearSelection()
      return true
    }
    const bgm = selection.bgm, text = selection.text, vocals = selection.vocals, image = selection.image, mosaic = selection.mosaic
    if (!bgm.length && !text.length && !vocals.length && !image && !mosaic) return false
    commit('删除', () => {
      removeClips(bgm, text)
      const c = content.value
      content.value = {
        ...c,
        vocalsClips: c.vocalsClips.filter(x => !vocals.includes(x.id)),
        imageClips: c.imageClips.filter(x => x.id !== image),
        mosaicClips: c.mosaicClips.filter(x => x.id !== mosaic)
      }
    })
    clearSelection()
    return true
  }
  function removeClips(bgmIds: string[], textIds: string[]) {
    const c = content.value
    const removed = c.bgmClips.filter(b => bgmIds.includes(b.id))
    content.value = {
      ...c,
      // 删除 BGM 后右侧片段整块左移补位；人声不补位
      bgmClips: rippleAfterRemovals(c.bgmClips.filter(b => !bgmIds.includes(b.id)), removed),
      textClips: compactTextRows(c.textClips.filter(t => !textIds.includes(t.id)))
    }
  }

  function selectedClipboard(): Clipboard | null {
    const c = content.value
    if (selection.video.length) return { type: 'video', items: clone(c.videoSegments.filter(s => selection.video.includes(s.id))) }
    if (selection.text.length) return { type: 'text', items: clone(c.textClips.filter(s => selection.text.includes(s.id))) }
    if (selection.image) return { type: 'image', items: clone(c.imageClips.filter(s => s.id === selection.image)) }
    if (selection.mosaic) return { type: 'mosaic', items: clone(c.mosaicClips.filter(s => s.id === selection.mosaic)) }
    if (selection.bgm.length) return { type: 'bgm', items: clone(c.bgmClips.filter(s => selection.bgm.includes(s.id))) }
    if (selection.vocals.length) return { type: 'vocals', items: clone(c.vocalsClips.filter(s => selection.vocals.includes(s.id))) }
    return null
  }
  function copySelected() {
    const cb = selectedClipboard()
    if (!cb) return false
    clipboard.value = cb
    notify('success', '已复制')
    return true
  }
  function cutSelected() {
    const cb = selectedClipboard()
    if (!cb) return false
    if (cb.type === 'video' && cb.items.length >= segments.value.length) { notify('warning', '不能剪切全部视频'); return false }
    clipboard.value = cb
    deleteSelected()
    return true
  }
  /** 粘贴：视频插到最后选中视频之后，否则播放头所在片段之后；覆盖层粘到播放头 */
  function paste() {
    const cb = clipboard.value
    if (!cb) return false
    const T = total.value
    const t = playhead.value
    if (cb.type === 'video') {
      let index: number
      const lastSel = [...selection.video].map(id => segments.value.findIndex(s => s.id === id)).filter(i => i >= 0).sort((a, b) => b - a)[0]
      if (lastSel !== undefined) index = lastSel + 1
      else {
        const loc = locateSegment(segments.value, t)
        index = loc ? loc.index + 1 : segments.value.length
      }
      const segs = withUniqueSegmentIds(clone(cb.items as VideoSegment[]).map(s => ({ ...s, id: -1 })), segments.value.map(s => s.id))
      commit('粘贴视频', () => {
        const list = [...segments.value]
        list.splice(index, 0, ...segs)
        setSegments(list)
      })
      selection.video = segs.map(s => s.id)
      return true
    }
    if (T <= 0) return false
    if (cb.type === 'bgm' || cb.type === 'vocals') {
      const key = cb.type === 'bgm' ? 'bgmClips' : 'vocalsClips'
      const ok = commit('粘贴音频', () => {
        let list = [...content.value[key]]
        for (const item of cb.items as BgmClip[]) {
          const w = getAudioClipVisibleWidth(item) || item.widthPercent
          const start = allocateAudioClipStart(list, w, secToPct(t, T))
          if (start === null) { notify('warning', `${cb.type === 'bgm' ? 'BGM' : '人声'} 轨道已排满，无法粘贴`); return false }
          list = [...list, { ...clone(item), id: newClipId(cb.type), startPercent: start }]
        }
        content.value = { ...content.value, [key]: list }
      })
      return ok
    }
    const key = cb.type === 'text' ? 'textClips' : cb.type === 'image' ? 'imageClips' : 'mosaicClips'
    const minStart = Math.min(...(cb.items as Array<{ startPercent: number }>).map(i => i.startPercent))
    const ids: string[] = []
    commit('粘贴', () => {
      let list = [...(content.value[key] as any[])]
      for (const item of cb.items as Array<TextClip | ImageClip | MosaicClip>) {
        const startPercent = Math.max(0, Math.min(100 - item.widthPercent, secToPct(t, T) + item.startPercent - minStart))
        const copy: any = { ...clone(item), id: newClipId(`${cb.type}-copy`), startPercent }
        if (cb.type === 'text') copy.row = findFreeTextRow(list, startPercent, item.widthPercent)
        ids.push(copy.id)
        list = [...list, copy]
      }
      content.value = { ...content.value, [key]: list }
    })
    if (cb.type === 'text') { clearSelection(); selection.text = ids } else if (ids[0]) select(cb.type, ids[0])
    return true
  }
  /** 右键「复制」：立即生成副本，插到所在片段之后（多选整批插到最后一个选中片段之后） */
  function duplicateSelected() {
    const before = clipboard.value
    if (!copySelectedSilently()) return false
    const r = paste()
    clipboard.value = before
    return r
  }
  function copySelectedSilently() {
    const cb = selectedClipboard()
    if (!cb) return false
    clipboard.value = cb
    return true
  }
  function selectAllVideo() {
    clearSelection()
    selection.video = segments.value.map(s => s.id)
  }

  // ---------------------------------------------------------------- 转场

  function setTransition(rightSegId: number, type: TransitionType | null, duration?: number) {
    const b = boundaries.value.find(x => x.id === rightSegId)
    if (!b) return false
    return commit(type ? '设置转场' : '删除转场', () => {
      const list = content.value.transitionClips.filter(t => t.rightSegId !== rightSegId)
      if (type) {
        const prev = content.value.transitionClips.find(t => t.rightSegId === rightSegId)
        list.push({ rightSegId, type, duration: clampTransitionDuration(duration ?? prev?.duration ?? LIGHTEDIT_LIMITS.transition.default, b.maxDuration) })
      }
      content.value = { ...content.value, transitionClips: list }
    }, type && duration !== undefined ? `transition-dur-${rightSegId}` : undefined)
  }

  // ---------------------------------------------------------------- 文字

  function addText(content0: string, style: Partial<TextClip> = {}) {
    if (total.value <= 0) return null
    const clip = createTextClip(content0, 0, style)
    clip.row = findFreeTextRow(content.value.textClips, 0, 100)
    commit('添加文字', () => { content.value = { ...content.value, textClips: [...content.value.textClips, clip] } })
    clearSelection()
    selection.text = [clip.id]
    notify('success', '文字已添加到时间线')
    return clip
  }
  /** 改文字（样式只同步「这次真正改动的字段」到其他选中文字；内容只改主选） */
  function updateTexts(ids: string[], patch: Partial<TextClip>, label = '修改文字', mergeKey?: string) {
    const primary = ids[0]
    return commit(label, () => {
      content.value = {
        ...content.value,
        textClips: content.value.textClips.map(t => {
          if (!ids.includes(t.id)) return t
          const p = { ...patch }
          if (t.id !== primary) delete p.content
          return { ...t, ...p }
        })
      }
    }, mergeKey)
  }
  function updateClip<K extends 'imageClips' | 'mosaicClips' | 'bgmClips' | 'vocalsClips' | 'textClips'>(key: K, id: string, patch: Partial<TimelineContent[K][number]>, label: string, mergeKey?: string) {
    return commit(label, () => {
      content.value = { ...content.value, [key]: (content.value[key] as any[]).map(c => (c.id === id ? { ...c, ...patch } : c)) }
    }, mergeKey)
  }
  /** 手势中直接改（不记撤销，由手势 end 记） */
  function patchLive<K extends 'imageClips' | 'mosaicClips' | 'bgmClips' | 'vocalsClips' | 'textClips'>(key: K, id: string, patch: Partial<TimelineContent[K][number]>) {
    content.value = { ...content.value, [key]: (content.value[key] as any[]).map(c => (c.id === id ? { ...c, ...patch } : c)) }
  }
  function setTextClips(list: TextClip[], label: string) {
    return commit(label, () => { content.value = { ...content.value, textClips: list } })
  }

  // ---------------------------------------------------------------- 图片 / 模糊

  function addImage(url: string, name: string) {
    const list = content.value.imageClips
    const T = total.value
    let startPercent = 0
    let widthPercent = 100
    if (list.length && T > 0) {
      // 图片轨已有：接在末尾 3 秒
      const end = list.reduce((m, c) => Math.max(m, c.startPercent + c.widthPercent), 0)
      startPercent = Math.min(end, 100 - secToPct(Math.min(3, T), T))
      widthPercent = secToPct(Math.min(3, T), T)
    }
    const clip: ImageClip = { id: newClipId('image'), imageUrl: url, name, startPercent, widthPercent, sizePercent: LIGHTEDIT_LIMITS.image.defaultSize, xPos: 50, yPos: 50, opacity: 100 }
    commit('添加图片', () => {
      let next = [...list, clip]
      // 吸附：图片轨按起点排序首尾相接
      if (ui.snapEnabled) next = snapImageTrack(next)
      content.value = { ...content.value, imageClips: next }
    })
    select('image', clip.id)
    return clip
  }
  function snapImageTrack(list: ImageClip[]) {
    const sorted = [...list].sort((a, b) => a.startPercent - b.startPercent)
    let cursor = 0
    return sorted.map((c, i) => {
      const s = i === 0 ? c.startPercent : Math.max(cursor, Math.min(c.startPercent, cursor))
      cursor = s + c.widthPercent
      return { ...c, startPercent: s }
    })
  }
  function addMosaic() {
    const T = total.value
    if (T <= 0) return null
    const t = Math.min(playhead.value, T)
    const dur = Math.min(LIGHTEDIT_LIMITS.mosaic.defaultDurationSec, T - t) || Math.min(LIGHTEDIT_LIMITS.mosaic.defaultDurationSec, T)
    const startSec = T - t >= 0.1 ? t : Math.max(0, T - dur)
    const clip: MosaicClip = { id: newClipId('mosaic'), startPercent: secToPct(startSec, T), widthPercent: secToPct(dur, T), x: 40, y: 40, width: 20, height: 20, blurStrength: LIGHTEDIT_LIMITS.mosaic.defaultStrength }
    commit('添加模糊', () => { content.value = { ...content.value, mosaicClips: [...content.value.mosaicClips, clip] } })
    select('mosaic', clip.id)
    notify('success', '模糊区域已添加，可在预览中拖拽调整')
    return clip
  }

  // ---------------------------------------------------------------- BGM / 人声

  function addBgm(item: { id: number; name: string; url: string; duration: number }) {
    const T = total.value
    const place = placeNewBgm(content.value.bgmClips, item.duration, T)
    if (!place) { notify('warning', 'BGM 轨道已排满，无法添加'); return null }
    const clip: BgmClip = { id: newClipId(`bgm-${item.id}`), name: item.name, audioUrl: item.url, ...place, maxDuration: item.duration, volume: 100, bgmRecordId: item.id }
    commit('添加 BGM', () => { content.value = { ...content.value, bgmClips: [...content.value.bgmClips, clip] } })
    select('bgm', clip.id)
    notify('success', `已添加 BGM：${item.name}`)
    return clip
  }
  /** 音频整体拖动松手：不重叠 / 交换 / 退回 */
  function settleAudio(track: 'bgm' | 'vocals', id: string, fallbackStart: number) {
    const key = track === 'bgm' ? 'bgmClips' : 'vocalsClips'
    const r = settleAudioClipStart(content.value[key], id, fallbackStart)
    content.value = { ...content.value, [key]: r.list }
    if (r.rejected) notify('warning', '该位置放不下，已退回原处')
  }
  /** 人声分离完成：原片段静音；人声轨一段（音量 100）、BGM 轨一段（音量 80，重叠的已有 BGM 顺移） */
  function applySeparation(segId: number, r: { vocalsUrl: string; bgmUrl: string; vocalsWaveform: number[] | null; bgmWaveform: number[] | null }) {
    const index = segments.value.findIndex(s => s.id === segId)
    if (index < 0) return false
    const seg = segments.value[index]!
    const T = total.value
    const startPercent = secToPct(offsets.value[index]!, T)
    const widthPercent = secToPct(seg.duration, T)
    const tag = seg.episodeNum > 0 ? `EP${String(seg.episodeNum).padStart(2, '0')}` : seg.label
    const vocals: BgmClip = { id: newClipId('vocals'), name: `人声 ${tag}`, audioUrl: r.vocalsUrl, startPercent, widthPercent, maxDuration: seg.duration, volume: LIGHTEDIT_LIMITS.volumePercent.vocalsDefault, waveform: r.vocalsWaveform ?? undefined }
    const bgm: BgmClip = { id: newClipId('bgm-sep'), name: `BGM ${tag}`, audioUrl: r.bgmUrl, startPercent, widthPercent, maxDuration: seg.duration, volume: LIGHTEDIT_LIMITS.volumePercent.separatedBgmDefault, waveform: r.bgmWaveform ?? undefined }
    return commit('人声分离', () => {
      const c = content.value
      content.value = {
        ...c,
        videoSegments: c.videoSegments.map(s => (s.id === segId ? { ...s, volume: 0, muted: true } : s)),
        vocalsClips: [...c.vocalsClips, vocals].sort((a, b) => a.startPercent - b.startPercent),
        bgmClips: insertSeparatedBgm(c.bgmClips, bgm)
      }
    })
  }

  // ---------------------------------------------------------------- 整体载入（草稿 / 退回重做）

  function loadContent(c: TimelineContent, opts2: { outputResolution?: OutputResolution; importedVideos?: ProjectVideoItem[]; importedVideoSeq?: number; episodeFrom?: number; episodeTo?: number } = {}) {
    const segs = withUniqueSegmentIds(c.videoSegments)
    const textClips = compactTextRows(normalizeTextRows(c.textClips.map(t => ({ ...t, animation: clampTextAnimation(t.animation, pctToSec(t.widthPercent, segs.reduce((a, s) => a + s.duration, 0))) }))))
    content.value = { ...clone(c), videoSegments: segs, textClips }
    if (opts2.outputResolution) outputResolution.value = opts2.outputResolution
    if (opts2.importedVideos) importedVideos.value = opts2.importedVideos
    if (opts2.importedVideoSeq !== undefined) importedVideoSeq.value = Math.max(importedVideoSeq.value, opts2.importedVideoSeq)
    if (opts2.episodeFrom) episodeFrom.value = opts2.episodeFrom
    if (opts2.episodeTo) episodeTo.value = opts2.episodeTo
    clearSelection()
    clearHistory()
  }

  /** 文字框高按字号至少容纳一行（原版 ResizeObserver 贴合内容；这里由画面层回写实测高度） */
  function fitTextBoxHeight(id: string, hPercent: number) {
    const t = content.value.textClips.find(c => c.id === id)
    if (!t) return
    const min = Math.max(5, (t.fontSize / TEXT_BASE_HEIGHT) * 100)
    // 只撑大不缩小：内容变多时框跟着长高，手动拉高的框保留
    const h = Math.min(100, Math.max(t.region.h, min, hPercent))
    if (h - t.region.h > 0.2) patchLive('textClips', id, { region: { ...t.region, h } })
  }

  return {
    projectId: opts.projectId,
    shortPlayCode: opts.shortPlayCode,
    shortPlayName: opts.shortPlayName,
    notify,
    content, outputResolution, importedVideos, importedVideoSeq, episodeFrom, episodeTo,
    selection, clipboard, dragSource, ui, playhead, playing, recognizingSegIds, separatingSegId, videoMeta,
    undoStack, redoStack,
    segments, total, offsets, boundaries, hasSelection,
    commit, beginGesture, undo, redo, clearHistory,
    select, selectBoundary, clearSelection, pruneSelection, selectAllVideo,
    setSegments, replaceVideoTrack, importProjectVideos, insertSegments, insertIndexAt, refineDuration,
    moveSegments, trimSegment, setSegmentProps,
    splitAt, splitAtPlayhead,
    deleteSelected, copySelected, cutSelected, paste, duplicateSelected,
    setTransition,
    addText, updateTexts, updateClip, patchLive, setTextClips, fitTextBoxHeight,
    addImage, addMosaic, snapImageTrack,
    addBgm, settleAudio, applySeparation,
    loadContent
  }
}

function round3(v: number) {
  return Math.round(v * 1000) / 1000
}

export type EditorStore = ReturnType<typeof createEditorStore>
const KEY: InjectionKey<EditorStore> = Symbol('light-edit-store')
export function provideEditor(store: EditorStore) {
  provide(KEY, store)
}
export function useEditor(): EditorStore {
  const s = inject(KEY)
  if (!s) throw new Error('useEditor() 必须在 LightEditor 内使用')
  return s
}
